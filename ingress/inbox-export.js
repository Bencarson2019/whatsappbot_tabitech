import { UUID_RE, createRateLimiter } from './lib/security.js';
import { findNumber, readNumbers } from './lib/numbers.js';
import { MAX_SHEET_ROWS, writeXlsx } from './lib/xlsx.js';

const TIME_ZONE = 'Africa/Douala';
const CONTACTS_PER_PAGE = 20;

const WORDS = {
  fr: {
    sheet: 'Conversations', columns: ['Client', 'Téléphone', 'Date (heure du Cameroun)', 'De', 'Membre de l’équipe', 'Type', 'Message', 'Envoi'], number: 'Votre numéro',
    from: { customer: 'Client', bot: 'Bot', staff: 'Équipe', campaign: 'Campagne' }, text: 'Texte', voice: 'Note vocale',
    types: { photo: 'Photo', video: 'Vidéo', document: 'Document', sticker: 'Sticker', location: 'Position', 'contact card': 'Contact', order: 'Commande', form: 'Formulaire', payment: 'Demande de paiement', catalogue: 'Catalogue', 'unsupported message': 'Message non pris en charge' },
    status: { sent: 'Envoyé', delivered: 'Reçu', read: 'Lu', failed: 'Échec', unknown: 'Non confirmé', sending: 'Non confirmé' }
  },
  en: {
    sheet: 'Conversations', columns: ['Customer', 'Phone', 'Date (Cameroon time)', 'From', 'Staff member', 'Type', 'Message', 'Delivery'], number: 'Your number',
    from: { customer: 'Customer', bot: 'Bot', staff: 'Staff', campaign: 'Campaign' }, text: 'Text', voice: 'Voice note',
    types: { photo: 'Photo', video: 'Video', document: 'Document', sticker: 'Sticker', location: 'Location', 'contact card': 'Contact card', order: 'Order', form: 'Form', payment: 'Payment request', catalogue: 'Catalogue', 'unsupported message': 'Unsupported message' },
    status: { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', unknown: 'Not confirmed', sending: 'Not confirmed' }
  }
};
const WIDTHS = [24, 18, 24, 12, 20, 18, 80, 14, 28];

/** One row of the sheet. "[photo] caption" is how the app stores what is not text; it becomes a type and a caption. */
export function exportRow(m, words) {
  const typed = ['text', 'button', 'audio', null].includes(m.type ?? null);
  const [, label, rest] = (!typed && /^\[([a-z ]+)\]\s*([\s\S]*)$/.exec(m.content)) || [];
  const known = Object.hasOwn(words.types, label ?? '');
  return [
    m.profile_name, m.wa_id ? `+${m.wa_id}` : null, m.at, words.from[m.sender], m.staff_name,
    known ? words.types[label] : m.type === 'audio' ? words.voice : words.text,
    m.transcription_failed ? null : known ? rest : m.content,
    m.sender === 'customer' ? null : words.status[m.delivery_status]
  ];
}

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).getTime() >= 0 && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/**
 * GET /export?contact=&from=&to= : the conversations of the inbox as an Excel file, for owners and managers. All of
 * them, or one. Notes and files are left out. A client with several numbers gets one more column: which one was used. Called by registerInboxRoutes with its own helpers; `sender` is its SQL
 * for who wrote a message.
 */
export function registerExportRoutes(router, { managers, handle, inTenant, audit }, { sender, maxRows = MAX_SHEET_ROWS - 1 }) {
  const limiter = createRateLimiter({ windowMs: 10 * 60_000, max: 10, name: 'inbox-export', keyFn: (req) => req.staff.user_id });
  const PERIOD = `($2::date IS NULL OR m.created_at >= $2::date::timestamp AT TIME ZONE '${TIME_ZONE}')
    AND ($3::date IS NULL OR m.created_at < ($3::date + 1)::timestamp AT TIME ZONE '${TIME_ZONE}')`;

  router.get('/export', ...managers, limiter, handle(async (req, res) => {
    const { contact = '', from = '', to = '' } = req.query;
    if ((contact && !UUID_RE.test(String(contact))) || [from, to].some((d) => d && !isDay(String(d))) || (from && to && from > to)) {
      return res.status(400).json({ error: 'bad_request' });
    }
    const tenantId = req.staff.tenant_id;
    const period = [from || null, to || null];
    const { ids, total, numbers } = await inTenant(req, async (client) => ({ numbers: await readNumbers(client, { all: true }), ...(await client.query(
      `SELECT COALESCE(array_agg(x.id ORDER BY x.last_message_at DESC, x.id), '{}') AS ids, COALESCE(sum(x.n), 0)::int AS total
       FROM (SELECT c.id, c.last_message_at, count(*) AS n FROM wa_contacts c JOIN wa_messages m ON m.contact_id = c.id AND m.tenant_id = c.tenant_id
             WHERE c.tenant_id = $1::uuid AND c.last_message_at IS NOT NULL AND ($4::uuid IS NULL OR c.id = $4::uuid) AND ${PERIOD}
             GROUP BY c.id) x`, [tenantId, ...period, contact || null]
    )).rows[0] }));
    if (!total) return res.status(404).json({ error: 'export_empty' });
    if (total > maxRows) return res.status(409).json({ error: 'export_too_big' });

    const words = WORDS[req.staff.language] ?? WORDS.fr;
    const several = numbers.length > 1;
    const columns = several ? [...words.columns, words.number] : words.columns;
    const numberUsed = (id) => { const n = findNumber(numbers, id); return n && [n.label, n.display_phone_number].filter(Boolean).join(' · '); };
    // One short transaction per page: a slow download never holds a database connection.
    async function* pages() {
      for (let i = 0; i < ids.length; i += CONTACTS_PER_PAGE) {
        const { rows } = await inTenant(req, (client) => client.query(
          `SELECT c.profile_name, c.wa_id, to_char(m.created_at AT TIME ZONE '${TIME_ZONE}', 'YYYY-MM-DD HH24:MI') AS at, ${sender} AS sender,
                  u.display_name AS staff_name, m.message_type AS type, m.content, m.delivery_status, m.phone_number_id,
                  COALESCE((m.metadata->>'transcription_failed')::boolean, FALSE) AS transcription_failed
           FROM wa_messages m JOIN wa_contacts c ON c.id = m.contact_id AND c.tenant_id = m.tenant_id
           LEFT JOIN portal_users u ON u.id = m.sent_by_user_id AND u.tenant_id = m.tenant_id
           WHERE m.tenant_id = $1::uuid AND m.contact_id = ANY ($4::uuid[]) AND ${PERIOD}
           ORDER BY array_position($4::uuid[], m.contact_id), m.id`, [tenantId, ...period, ids.slice(i, i + CONTACTS_PER_PAGE)]
        ));
        yield rows.map((m) => (several ? [...exportRow(m, words), numberUsed(m.phone_number_id)] : exportRow(m, words)));
      }
    }
    // Written before the file goes out: customer data leaving the app is always on record.
    audit('conversations_exported', req, { contact_id: contact || null, from: period[0], to: period[1], messages: total });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="conversations.xlsx"');
    try {
      await writeXlsx(res, { sheet: words.sheet, columns: columns.map((title, i) => ({ title, width: WIDTHS[i] })), pages: pages() });
    } catch (err) {
      // Half a file must not look like a whole one: cut the connection so the browser reports a failure.
      console.error('export stopped', { tenantId, error: err.message });
      res.destroy();
    }
    return undefined;
  }));
}
