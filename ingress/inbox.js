import crypto from 'node:crypto';
import express from 'express';
import { UUID_RE, createFailureLock, createRateLimiter, logSecurityEvent, requireBearer, withTenant } from './lib/security.js';
import { INBOUND_TYPES, MAX_FILE_BYTES, cleanFileName, inspectUpload, serveFile } from './lib/inbox-files.js';
import { findNumber, readNumbers } from './lib/numbers.js';
import { registerInboxTools } from './inbox-tools.js';
import { registerExportRoutes } from './inbox-export.js';
import { registerCampaignRoutes } from './campaigns.js';
import { registerAutomationRoutes } from './automation.js';
import { registerFormRoutes } from './forms.js';
import { registerSalesRoutes } from './sales.js';
import { registerConnectRoutes } from './connect-whatsapp.js';
import {
  MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, clearSessionCookie, hashPassword, hashToken, newToken, readLanguage, readSessionToken,
  setLanguageCookie, setSessionCookie, verifyPassword
} from './lib/portal-auth.js';

const ROLES = ['owner', 'manager', 'agent'];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const FILTERS = ['all', 'needs_person', 'mine', 'unread'];
const MAX_TEXT = 4096; // WhatsApp's limit for a text message
const MAX_CAPTION = 1024;
const PAGE = 30;
const THREAD_PAGE = 50;
const INVITE_HOURS = 72;
const MEDIA_DAYS = 7; // Meta deletes a customer's file after that

// Someone has to act: the bot handed over, or the conversation is with staff and the customer wrote again.
const PAUSED = '(c.bot_paused AND (c.paused_until IS NULL OR c.paused_until > NOW()))';
const UNREAD = '(c.last_user_msg_at IS NOT NULL AND (c.staff_read_at IS NULL OR c.staff_read_at < c.last_user_msg_at))';
const NEEDS_PERSON = `(${PAUSED} AND (c.paused_reason IS DISTINCT FROM 'staff_takeover' OR ${UNREAD}))`;
// Whoever has the conversation is alerted; colleagues are not.
const mine = (param) => `(${PAUSED} AND c.paused_by_user_id = ${param}::uuid)`;
const needsMe = (param) => `(${NEEDS_PERSON} AND (c.paused_by_user_id IS NULL OR c.paused_by_user_id = ${param}::uuid))`;
// 24 hours after the customer's last message Meta only accepts templates. One minute of margin for the send itself.
const WINDOW_OPEN = `COALESCE(c.last_user_msg_at > NOW() - INTERVAL '23 hours 59 minutes', FALSE)`;

const CONVERSATION = `c.id, c.profile_name, c.wa_id, c.last_message_at, ${PAUSED} AS with_staff, ${NEEDS_PERSON} AS needs_person,
  ${UNREAD} AS unread, ${WINDOW_OPEN} AS can_reply, c.last_user_msg_at + INTERVAL '24 hours' AS window_ends_at,
  c.last_phone_number_id IS NOT NULL AS has_number, c.last_phone_number_id AS number_id, taker.display_name AS taken_over_by, CASE WHEN ${PAUSED} THEN c.paused_by_user_id END AS assigned_to,
  ARRAY(SELECT cl.label_id FROM wa_contact_labels cl WHERE cl.contact_id = c.id AND cl.tenant_id = c.tenant_id) AS label_ids,
  c.marketing_status, c.custom_fields AS fields,
  (SELECT jsonb_build_object('headline', a.headline, 'url', a.ad_url) FROM wa_ad_referrals a WHERE a.tenant_id = c.tenant_id AND a.contact_id = c.id
   ORDER BY a.created_at DESC LIMIT 1) AS ad`;
const TAKER_JOIN = 'LEFT JOIN portal_users taker ON taker.id = c.paused_by_user_id AND taker.tenant_id = c.tenant_id';
const SENDER = `COALESCE(m.sender_type, CASE m.role WHEN 'user' THEN 'customer' ELSE 'bot' END)`;

const cleanEmail = (v) => {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
};
const cleanName = (v) => {
  const name = typeof v === 'string' ? v.trim() : '';
  return name.length >= 1 && name.length <= 80 ? name : null;
};
const audit = (event, req, extra = {}) =>
  console.info(JSON.stringify({ audit: event, tenant_id: req.staff?.tenant_id, user_id: req.staff?.user_id, ip: req.ip, ...extra }));

/** Express 4 does not catch rejected promises: every async handler goes through here. */
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error('inbox request failed', { path: req.route?.path, error: err.message });
    if (!res.headersSent) res.status(500).json({ error: 'internal' });
  }
};

/** Adds a login, or returns null when the email is taken. Runs on a client already in tenant context. */
async function insertStaff(client, tenantId, { email, displayName, role }) {
  const token = newToken();
  const { rows: [user] } = await client.query(
    `INSERT INTO portal_users (tenant_id, email, display_name, role, invite_token_hash, invite_expires_at)
     VALUES ($1::uuid, $2, $3, $4, $5, NOW() + make_interval(hours => $6))
     ON CONFLICT DO NOTHING RETURNING id, email, display_name, role, is_active, invite_expires_at`,
    [tenantId, email, displayName, role, hashToken(token), INVITE_HOURS]
  );
  // The token sits after '#', which browsers never send to a server, so it stays out of logs.
  return user ? { user, invite_path: `/inbox#invite=${token}` } : null;
}

/**
 * Staff inbox API, used by public/inbox.html. The client (tenant) always comes from the session cookie, never from
 * the request, and every query runs under that tenant's RLS context.
 * sendWhatsAppFile and fetchWhatsAppFile (ingress/pipeline.js) send and open photos and documents.
 * campaigns, automation: options for registerCampaignRoutes and registerAutomationRoutes; without them those routes do not exist.
 * forms: options for registerFormRoutes (forms inside WhatsApp); without it those routes do not exist.
 * sales: options for registerSalesRoutes (catalogue, orders, payments); without it those routes do not exist.
 * connect: options for registerConnectRoutes (linking a WhatsApp number); without it those routes do not exist.
 * maxStoredBytes: files kept per client; past it, files still open but are no longer saved.
 * mailer (ingress/lib/mailer.js) sends password reset codes; without it "Forgot password" is off.
 */
export function registerInboxRoutes(app, runtimePool, {
  sendWhatsAppText, sendWhatsAppFile, fetchWhatsAppFile, mailer = null, maxStoredBytes = 1024 ** 3, campaigns = null, automation = null, connect = null, forms = null, sales = null
}) {
  const ipLimiter = createRateLimiter({ windowMs: 60_000, max: 1200, name: 'inbox-ip' });
  const loginIpLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 60, name: 'inbox-login-ip' });
  // Per login, not per IP: a client's staff often share one address, so one person's mistakes must not lock out the rest.
  const loginLock = createFailureLock();
  const userLimiter = createRateLimiter({ windowMs: 60_000, max: 240, name: 'inbox-user', keyFn: (req) => req.staff.user_id });
  const fileLimiter = createRateLimiter({ windowMs: 60_000, max: 60, name: 'inbox-file', keyFn: (req) => req.staff.user_id });
  const json = express.json({ limit: '32kb' });
  const router = express.Router();

  router.use(ipLimiter, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // CSRF: SameSite=Strict already keeps the cookie off cross-site requests; a custom header also cannot be sent
    // from another site without a CORS preflight, which this server never approves.
    if (req.method !== 'GET' && req.get('x-wa-inbox') !== '1') return res.status(403).json({ error: 'forbidden' });
    return next();
  });

  const session = async (req, res, next) => {
    const token = readSessionToken(req);
    if (!token) return res.status(401).json({ error: 'signed_out' });
    try {
      const { rows } = await runtimePool.query('SELECT * FROM portal_resolve_session($1)', [hashToken(token)]);
      if (!rows[0]) {
        clearSessionCookie(res);
        return res.status(401).json({ error: 'signed_out' });
      }
      req.staff = rows[0];
      return next();
    } catch (err) {
      console.error('inbox session lookup failed', err.message);
      return res.status(500).json({ error: 'internal' });
    }
  };
  const staff = [session, userLimiter];
  const managers = [...staff, (req, res, next) => (req.staff.role === 'agent' ? res.status(403).json({ error: 'forbidden' }) : next())];
  const owner = [...staff, (req, res, next) => (req.staff.role === 'owner' ? next() : res.status(403).json({ error: 'forbidden' }))];
  const idParam = (req, res, next) => (UUID_RE.test(req.params.id) ? next() : res.status(404).json({ error: 'not_found' }));
  const inTenant = (req, fn) => withTenant(runtimePool, req.staff.tenant_id, fn);

  async function startSession(res, userId) {
    const token = newToken();
    const { rows } = await runtimePool.query('SELECT portal_create_session($1::uuid, $2) AS expires_at', [userId, hashToken(token)]);
    if (!rows[0]?.expires_at) return false;
    setSessionCookie(res, token, rows[0].expires_at);
    return true;
  }

  // ---------------------------------------------------------------- sign in
  router.post('/login', loginIpLimiter, json, handle(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, MAX_PASSWORD_LENGTH) : '';
    if (email && loginLock.isLocked(email)) return res.status(429).json({ error: 'Too many requests' });
    // Counted before the password is checked, so many guesses sent at once cannot slip past the limit.
    const locksNow = email ? loginLock.fail(email) : false;
    const user = email ? (await runtimePool.query('SELECT * FROM portal_login_lookup($1)', [email])).rows[0] : null;
    if (!(await verifyPassword(password, user?.password_hash)) || !(await startSession(res, user.user_id))) {
      logSecurityEvent('staff_login_failed', req);
      if (locksNow) logSecurityEvent('staff_login_locked', req);
      return res.status(401).json({ error: 'bad_login' });
    }
    loginLock.clear(email);
    audit('inbox_login', req, { user_id: user.user_id });
    return res.json({ ok: true });
  }));

  router.post('/set-password', loginIpLimiter, json, handle(async (req, res) => {
    const { token, password } = req.body ?? {};
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ error: 'bad_password' });
    }
    const user = typeof token === 'string' && token.length <= 100
      ? (await runtimePool.query('SELECT user_id FROM portal_accept_invite($1, $2)', [hashToken(token), await hashPassword(password)])).rows[0]
      : null;
    if (!user || !(await startSession(res, user.user_id))) return res.status(400).json({ error: 'bad_invite' });
    audit('inbox_password_set', req, { user_id: user.user_id });
    return res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- forgot password
  router.get('/options', (req, res) => res.json({ password_reset: Boolean(mailer), language: readLanguage(req) }));

  const codeHash = (requestId, code) => hashToken(`${requestId}:${code}`);

  // Same answer for a known, unknown or rate-limited email, and the email goes out after the answer, so neither the
  // reply nor its timing tells a visitor who has a login.
  router.post('/forgot-password', loginIpLimiter, json, handle(async (req, res) => {
    if (!mailer) return res.status(503).json({ error: 'reset_off' });
    const email = cleanEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'bad_request' });
    const requestId = newToken();
    const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
    res.json({ ok: true, request_id: requestId });
    const user = (await runtimePool.query('SELECT * FROM portal_start_reset($1, $2, $3)',
      [email, hashToken(requestId), codeHash(requestId, code)])).rows[0];
    audit(user ? 'inbox_reset_requested' : 'inbox_reset_ignored', req, { user_id: user?.user_id });
    if (user) await mailer.sendResetCode(user.email, code, req.body?.lang);
  }));

  router.post('/reset-password', loginIpLimiter, json, handle(async (req, res) => {
    const { request_id: requestId, code, password, lang } = req.body ?? {};
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ error: 'bad_password' });
    }
    const digits = String(code ?? '').replace(/\s/g, '');
    const user = typeof requestId === 'string' && requestId.length <= 100 && /^\d{6}$/.test(digits)
      ? (await runtimePool.query('SELECT * FROM portal_finish_reset($1, $2, $3)',
        [hashToken(requestId), codeHash(requestId, digits), await hashPassword(password)])).rows[0]
      : null;
    if (!user || !(await startSession(res, user.user_id))) {
      logSecurityEvent('staff_reset_failed', req);
      return res.status(400).json({ error: 'bad_code' });
    }
    loginLock.clear(user.email); // the code proved who they are, and the guessed password no longer works
    audit('inbox_password_reset', req, { user_id: user.user_id });
    res.json({ ok: true });
    await mailer?.sendPasswordChanged(user.email, lang);
  }));

  router.post('/logout', handle(async (req, res) => {
    const token = readSessionToken(req);
    if (token) await runtimePool.query('SELECT portal_delete_session($1)', [hashToken(token)]);
    clearSessionCookie(res);
    res.json({ ok: true });
  }));

  router.get('/me', ...staff, handle(async (req, res) => {
    const { user_id: id, display_name, email, role, language, business_name } = req.staff;
    // Only the owner can connect a number, so only the owner is told that it is missing.
    const needsNumber = Boolean(connect) && role === 'owner' &&
      !(await inTenant(req, (client) => readNumbers(client))).length;
    if (language) setLanguageCookie(res, language);
    res.json({ id, display_name, email, role, language, business_name, needs_number: needsNumber });
  }));

  router.post('/me/language', ...staff, json, handle(async (req, res) => {
    const language = req.body?.language;
    if (language !== 'fr' && language !== 'en') return res.status(400).json({ error: 'bad_request' });
    await inTenant(req, (client) => client.query(
      'UPDATE portal_users SET language = $3 WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.staff.user_id, language]
    ));
    setLanguageCookie(res, language);
    return res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- conversations
  router.get('/conversations', ...staff, handle(async (req, res) => {
    const filter = FILTERS.includes(req.query.filter) ? req.query.filter : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const [, beforeAt, beforeId] = /^([0-9T:.Z-]{20,30})_([0-9a-f-]{36})$/.exec(String(req.query.before ?? '')) ?? [];
    if (req.query.before && (!beforeAt || Number.isNaN(Date.parse(beforeAt)) || !UUID_RE.test(beforeId))) {
      return res.status(400).json({ error: 'bad_request' });
    }
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const digits = q.replace(/[\s+()-]/g, '');
    const phoneLike = /^\d{3,}$/.test(digits) ? `%${digits}%` : null;
    const where = { all: 'TRUE', needs_person: needsMe('$7'), mine: mine('$7'), unread: UNREAD }[filter];
    const label = UUID_RE.test(String(req.query.label ?? '')) ? req.query.label : null;
    const number = typeof req.query.number === 'string' && req.query.number ? req.query.number.slice(0, 64) : null; // the one the customer last wrote to

    const data = await inTenant(req, async (client) => {
      // Milliseconds are what the cursor carries (JS dates), so rows are ordered and compared at that precision.
      const { rows } = await client.query(
        `SELECT ${CONVERSATION}, ${SENDER} AS last_sender, m.message_type AS last_type, left(m.content, 160) AS preview
         FROM wa_contacts c ${TAKER_JOIN}
         LEFT JOIN wa_messages m ON m.id = c.last_message_id AND m.tenant_id = c.tenant_id
         WHERE c.tenant_id = $1::uuid AND c.last_message_at IS NOT NULL AND ${where}
           AND $7::uuid IS NOT NULL -- always true; every parameter must appear in the query
           AND ($8::uuid IS NULL OR EXISTS (
             SELECT 1 FROM wa_contact_labels f WHERE f.contact_id = c.id AND f.tenant_id = c.tenant_id AND f.label_id = $8::uuid))
           AND ($9::text IS NULL OR c.last_phone_number_id = $9::text)
           AND ($2 = '' OR c.profile_name ILIKE $3 OR c.wa_id LIKE $4)
           AND ($5::timestamptz IS NULL OR (date_trunc('milliseconds', c.last_message_at), c.id) < ($5::timestamptz, $6::uuid))
         ORDER BY date_trunc('milliseconds', c.last_message_at) DESC, c.id DESC LIMIT ${PAGE + 1}`,
        [req.staff.tenant_id, q, like, phoneLike, beforeAt ?? null, beforeId ?? null, req.staff.user_id, label, number]
      );
      const counts = (await client.query(
        `SELECT count(*) FILTER (WHERE ${needsMe('$2')})::int AS needs_person, count(*) FILTER (WHERE ${UNREAD})::int AS unread,
                count(*) FILTER (WHERE ${mine('$2')})::int AS mine
         FROM wa_contacts c WHERE c.tenant_id = $1::uuid AND c.last_message_at IS NOT NULL`, [req.staff.tenant_id, req.staff.user_id]
      )).rows[0];
      return { rows, counts };
    });
    const conversations = data.rows.slice(0, PAGE);
    const last = conversations.at(-1);
    res.json({
      conversations, counts: data.counts,
      next: data.rows.length > PAGE ? `${last.last_message_at.toISOString()}_${last.id}` : null
    });
  }));

  router.get('/conversations/:id', ...staff, idParam, handle(async (req, res) => {
    const before = /^\d{1,18}$/.test(String(req.query.before ?? '')) ? req.query.before : null;
    const data = await inTenant(req, async (client) => {
      const conversation = (await client.query(
        `SELECT ${CONVERSATION} FROM wa_contacts c ${TAKER_JOIN} WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`,
        [req.staff.tenant_id, req.params.id]
      )).rows[0];
      if (!conversation) return null;
      const { rows } = await client.query(
        `SELECT m.id::text AS id, ${SENDER} AS sender, m.message_type AS type, m.content AS text, m.created_at, m.delivery_error, m.phone_number_id AS number_id,
                CASE WHEN m.delivery_status = 'sending' AND m.created_at < NOW() - INTERVAL '2 minutes' THEN 'unknown'
                     ELSE m.delivery_status END AS delivery_status,
                COALESCE((m.metadata->>'transcription_failed')::boolean, FALSE) AS transcription_failed,
                u.display_name AS staff_name,
                CASE WHEN f.message_id IS NOT NULL OR (m.metadata ? 'media_id' AND m.created_at > NOW() - INTERVAL '${MEDIA_DAYS} days') THEN 'ready'
                     WHEN m.metadata ? 'media_id' THEN 'expired' END AS file,
                split_part(COALESCE(f.mime_type, m.metadata->>'mime_type'), ';', 1) AS mime_type
         FROM wa_messages m LEFT JOIN portal_users u ON u.id = m.sent_by_user_id AND u.tenant_id = m.tenant_id
         LEFT JOIN wa_message_media f ON f.message_id = m.id AND f.tenant_id = m.tenant_id
         WHERE m.tenant_id = $1::uuid AND m.contact_id = $2::uuid AND ($3::bigint IS NULL OR m.id < $3::bigint)
         ORDER BY m.id DESC LIMIT ${THREAD_PAGE + 1}`,
        [req.staff.tenant_id, req.params.id, before]
      );
      const notes = (await client.query(
        `SELECT n.id, n.body, n.created_at, n.author_user_id AS author_id, u.display_name AS author
         FROM wa_contact_notes n LEFT JOIN portal_users u ON u.id = n.author_user_id AND u.tenant_id = n.tenant_id
         WHERE n.tenant_id = $1::uuid AND n.contact_id = $2::uuid ORDER BY n.created_at DESC, n.id LIMIT 50`, [req.staff.tenant_id, req.params.id]
      )).rows;
      return { conversation, notes, messages: rows.slice(0, THREAD_PAGE).reverse(), has_more: rows.length > THREAD_PAGE };
    });
    return data ? res.json(data) : res.status(404).json({ error: 'not_found' });
  }));

  /** One contact update + the refreshed conversation, or 404. `set` is a constant from this file, never user input. */
  const updateContact = (event, set, params = () => []) => handle(async (req, res) => {
    const conversation = await inTenant(req, async (client) => {
      const extra = params(req);
      const { rowCount } = await client.query(
        `UPDATE wa_contacts c SET ${set}, updated_at = NOW() WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`,
        [req.staff.tenant_id, req.params.id, ...extra]
      );
      if (!rowCount) return null;
      return (await client.query(
        `SELECT ${CONVERSATION} FROM wa_contacts c ${TAKER_JOIN} WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`,
        [req.staff.tenant_id, req.params.id]
      )).rows[0];
    });
    if (!conversation) return res.status(404).json({ error: 'not_found' });
    if (event) audit(event, req, { contact_id: req.params.id });
    return res.json({ conversation });
  });

  const TAKE_OVER = `bot_paused = TRUE, paused_until = NULL, paused_reason = 'staff_takeover', paused_by_user_id = $3::uuid, staff_read_at = NOW()`;
  router.post('/conversations/:id/takeover', ...staff, idParam, updateContact('conversation_taken_over', TAKE_OVER, (req) => [req.staff.user_id]));
  router.post('/conversations/:id/handback', ...staff, idParam, updateContact('conversation_handed_back',
    'bot_paused = FALSE, paused_until = NULL, paused_reason = NULL, paused_by_user_id = NULL, staff_read_at = NOW()'));
  router.post('/conversations/:id/read', ...staff, idParam, updateContact(null, 'staff_read_at = NOW()'));

  // Gives the conversation to a colleague, or (user_id null) back to whoever is free. The bot stays paused either way.
  router.post('/conversations/:id/assign', ...staff, idParam, json, handle(async (req, res) => {
    const userId = req.body?.user_id ?? null;
    if (userId !== null && !UUID_RE.test(String(userId))) return res.status(400).json({ error: 'bad_request' });
    const args = [req.staff.tenant_id, req.params.id];
    const conversation = await inTenant(req, async (client) => {
      if (userId && !(await client.query('SELECT 1 FROM portal_users WHERE tenant_id = $1::uuid AND id = $2::uuid AND is_active', [args[0], userId])).rows[0]) return null;
      // Unread again for someone else, so it shows up as theirs to handle.
      const { rowCount } = await client.query(
        `UPDATE wa_contacts c SET bot_paused = TRUE, paused_until = NULL, paused_by_user_id = $3::uuid, updated_at = NOW(),
                paused_reason = CASE WHEN $3::uuid IS NULL THEN 'staff_released' ELSE 'staff_takeover' END,
                staff_read_at = CASE WHEN $3::uuid = $4::uuid THEN NOW() END
         WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`, [...args, userId, req.staff.user_id]
      );
      if (!rowCount) return null;
      return (await client.query(`SELECT ${CONVERSATION} FROM wa_contacts c ${TAKER_JOIN} WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`, args)).rows[0];
    });
    if (!conversation) return res.status(404).json({ error: 'not_found' });
    audit('conversation_assigned', req, { contact_id: req.params.id, target_user_id: userId });
    return res.json({ conversation });
  }));

  const helpers = { staff, managers, owner, idParam, handle, inTenant, audit };
  registerInboxTools(router, helpers);
  registerExportRoutes(router, helpers, { sender: SENDER });
  if (campaigns) registerCampaignRoutes(router, helpers, campaigns);
  if (automation) registerAutomationRoutes(router, helpers, automation);
  if (connect) registerConnectRoutes(router, helpers, connect);

  // ---------------------------------------------------------------- staff reply
  /**
   * Stores the message as 'sending' before Meta is called, so a crash can never hide a message that may have gone out.
   * An answer from Meta settles it; no answer leaves 'unknown', which is shown to staff and never re-sent for them.
   * seenAssignee: who had the conversation on the sender's screen. If a colleague took it since, nothing is sent, so
   * two people never answer the same customer without knowing.
   */
  async function sendAsStaff(req, res, { clientRef, seenAssignee, content, type = 'text', file = null, send }) {
    const { tenant_id: tenantId, user_id: userId } = req.staff;
    const prepared = await inTenant(req, async (client) => {
      const contact = (await client.query(
        `SELECT c.wa_id, c.wa_user_id, c.last_phone_number_id, ${WINDOW_OPEN} AS can_reply, CASE WHEN ${PAUSED} THEN c.paused_by_user_id END AS assigned_to
         FROM wa_contacts c WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid FOR UPDATE`, [tenantId, req.params.id]
      )).rows[0];
      if (!contact) return { status: 404, error: 'not_found' };
      const sentBefore = (await client.query('SELECT 1 FROM wa_messages WHERE tenant_id = $1::uuid AND client_ref = $2::uuid', [tenantId, clientRef])).rows[0];
      if (sentBefore) return { duplicate: true };
      if (contact.assigned_to && contact.assigned_to !== userId && contact.assigned_to !== seenAssignee) return { status: 409, error: 'assigned_elsewhere' };
      if (!contact.can_reply) return { status: 409, error: 'window_closed' };
      if (!contact.last_phone_number_id) return { status: 409, error: 'no_number' };
      // WhatsApp's 24 hours only count on the number the customer wrote to, so another number cannot answer instead.
      if (!findNumber(await readNumbers(client), contact.last_phone_number_id)) return { status: 409, error: 'number_off' };
      const message = (await client.query(
        `INSERT INTO wa_messages (tenant_id, contact_id, role, content, sender_type, sent_by_user_id, client_ref, delivery_status, message_type, phone_number_id)
         VALUES ($1::uuid, $2::uuid, 'assistant', $3, 'staff', $4::uuid, $5::uuid, 'sending', $6, $7)
         ON CONFLICT (tenant_id, client_ref) WHERE client_ref IS NOT NULL DO NOTHING RETURNING id`,
        [tenantId, req.params.id, content, userId, clientRef, type, contact.last_phone_number_id]
      )).rows[0];
      if (!message) return { duplicate: true };
      if (file) await storeFile(client, tenantId, message.id, file);
      // Replying is taking over: the bot must not answer the same customer at the same time.
      await client.query(`UPDATE wa_contacts c SET ${TAKE_OVER}, updated_at = NOW() WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`,
        [tenantId, req.params.id, userId]);
      return { contact, id: message.id };
    });
    if (prepared.error) return res.status(prepared.status).json({ error: prepared.error });
    if (prepared.duplicate) return res.json({ ok: true, duplicate: true });

    let wamid = null;
    let status = 'sent';
    let error = null;
    try {
      const { contact } = prepared;
      wamid = await send(tenantId, contact.last_phone_number_id, { waId: contact.wa_id, userId: contact.wa_user_id });
    } catch (err) {
      // A 4xx is a clear refusal. A timeout or a 5xx may still have been delivered.
      const refused = err.notSent || (err.status >= 400 && err.status < 500) || err.name === 'TokenError';
      status = refused ? 'failed' : 'unknown';
      error = String(err.message).slice(0, 300);
      console.error('staff reply not confirmed', { tenantId, messageId: prepared.id, status, error });
    }
    await inTenant(req, (client) => client.query(
      `UPDATE wa_messages SET wa_message_id = $3, delivery_status = $4, delivery_error = $5, status_updated_at = NOW()
       WHERE tenant_id = $1::uuid AND id = $2`, [tenantId, prepared.id, wamid, status, error]
    ));
    audit('staff_reply', req, { contact_id: req.params.id, status, type });
    return res.json({ ok: status === 'sent', delivery_status: status });
  }

  router.post('/conversations/:id/messages', ...staff, idParam, json, handle(async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const clientRef = req.body?.client_ref;
    if (!text || text.length > MAX_TEXT || !UUID_RE.test(String(clientRef))) return res.status(400).json({ error: 'bad_request' });
    return sendAsStaff(req, res, {
      clientRef, seenAssignee: req.body?.seen_assignee, content: text, send: (tenantId, from, to) => sendWhatsAppText(tenantId, from, to, text)
    });
  }));

  if (forms) registerFormRoutes(router, { ...helpers, sendAsStaff }, forms);
  if (sales) registerSalesRoutes(router, { ...helpers, sendAsStaff }, sales);

  // ---------------------------------------------------------------- photos and documents
  /** Saves a file with its message unless the client's storage is full. */
  async function storeFile(client, tenantId, messageId, { buffer, mimeType, fileName }) {
    await client.query(
      `INSERT INTO wa_message_media (message_id, tenant_id, mime_type, file_name, data)
       SELECT $2, $1::uuid, $3, $4, $5
       WHERE (SELECT COALESCE(sum(size_bytes), 0) FROM wa_message_media WHERE tenant_id = $1::uuid) + $6 <= $7
       ON CONFLICT DO NOTHING`, [tenantId, messageId, mimeType, fileName || null, buffer, buffer.length, maxStoredBytes]
    );
  }

  /** Body of an upload: one line of JSON { file_name, caption, client_ref, seen_assignee }, then the file itself. */
  function readUpload(body) {
    const end = Buffer.isBuffer(body) ? body.subarray(0, 32_768).indexOf('\n') : -1;
    if (end < 0) return null;
    try {
      const meta = JSON.parse(body.toString('utf8', 0, end));
      return { ...meta, caption: String(meta.caption ?? '').trim(), buffer: body.subarray(end + 1) };
    } catch { return null; }
  }
  // Not in headers or the address: the web server writes those to its access log, and a caption is a customer's business.
  router.post('/conversations/:id/files', ...staff, fileLimiter, idParam, express.raw({ type: () => true, limit: MAX_FILE_BYTES + 32_768 }), handle(async (req, res) => {
    const upload = readUpload(req.body);
    if (!upload?.buffer.length || upload.caption.length > MAX_CAPTION || !UUID_RE.test(String(upload.client_ref))) return res.status(400).json({ error: 'bad_request' });
    const { buffer, caption } = upload;
    const fileName = cleanFileName(upload.file_name) || 'file';
    const { error, kind, mimeType } = inspectUpload(buffer, fileName);
    if (error) return res.status(error === 'file_too_large' ? 413 : 415).json({ error });
    const file = { kind, buffer, mimeType, fileName, caption };
    const content = [{ image: '[photo]', video: '[video]', document: '[document]' }[kind], kind === 'document' ? fileName : '', caption].filter(Boolean).join(' ');
    return sendAsStaff(req, res, {
      clientRef: upload.client_ref, seenAssignee: upload.seen_assignee, content, type: kind, file, send: (tenantId, from, to) => sendWhatsAppFile(tenantId, from, to, file)
    });
  }));

  router.get('/messages/:messageId/file', ...staff, fileLimiter, handle(async (req, res) => {
    const { messageId } = req.params;
    const tenantId = req.staff.tenant_id;
    if (!/^\d{1,18}$/.test(messageId)) return res.status(404).json({ error: 'not_found' });
    const row = await inTenant(req, async (client) => (await client.query(
      `SELECT f.data, f.mime_type, COALESCE(f.file_name, m.metadata->>'file_name') AS file_name, m.metadata->>'media_id' AS media_id
       FROM wa_messages m LEFT JOIN wa_message_media f ON f.message_id = m.id AND f.tenant_id = m.tenant_id
       WHERE m.tenant_id = $1::uuid AND m.id = $2`, [tenantId, messageId]
    )).rows[0]);
    if (!row || !(row.data || row.media_id)) return res.status(404).json({ error: 'not_found' });
    if (row.data) return serveFile(req, res, { data: row.data, mimeType: row.mime_type, fileName: row.file_name });

    let file;
    try {
      file = await fetchWhatsAppFile(tenantId, row.media_id, { maxBytes: MAX_FILE_BYTES, allowedTypes: INBOUND_TYPES });
    } catch (err) {
      console.error('customer file not opened', { tenantId, messageId, error: err.message });
      // A document opens in its own tab, so a person may read this answer.
      return res.status(502).type('text/plain').send("Le fichier n'a pas pu être ouvert. / The file could not be opened.");
    }
    // No database connection is held while Meta is slow. A failed save only means the next view asks Meta again.
    await inTenant(req, (client) => storeFile(client, tenantId, messageId, { ...file, fileName: row.file_name }))
      .catch((err) => console.error('customer file not saved', { tenantId, messageId, error: err.message }));
    return serveFile(req, res, { data: file.buffer, mimeType: file.mimeType, fileName: row.file_name });
  }));

  // ---------------------------------------------------------------- staff logins (owner, manager)
  // A manager handles agents only. Nobody can change their own role or switch themselves off, so an owner always remains.
  const mayManage = (actor, role) => actor.role === 'owner' || (actor.role === 'manager' && role === 'agent');

  router.get('/staff', ...managers, handle(async (req, res) => {
    const rows = await inTenant(req, async (client) => (await client.query(
      `SELECT id, email, display_name, role, is_active, last_login_at, invite_expires_at > NOW() AS invite_pending
       FROM portal_users WHERE tenant_id = $1::uuid ORDER BY is_active DESC, created_at`, [req.staff.tenant_id]
    )).rows);
    res.json({ staff: rows });
  }));

  router.post('/staff', ...managers, json, handle(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const displayName = cleanName(req.body?.display_name);
    const role = req.body?.role ?? 'agent';
    if (!email || !displayName || !ROLES.includes(role)) return res.status(400).json({ error: 'bad_request' });
    if (!mayManage(req.staff, role)) return res.status(403).json({ error: 'forbidden' });
    const created = await inTenant(req, (client) => insertStaff(client, req.staff.tenant_id, { email, displayName, role }));
    if (!created) return res.status(409).json({ error: 'email_taken' });
    audit('staff_added', req, { target_user_id: created.user.id, role });
    return res.status(201).json(created);
  }));

  /** Loads the target login, checks the caller may manage it, then runs fn. */
  const onStaff = (fn) => handle(async (req, res) => {
    const result = await inTenant(req, async (client) => {
      const target = (await client.query(
        'SELECT id, role FROM portal_users WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id]
      )).rows[0];
      if (!target) return { status: 404, error: 'not_found' };
      if (target.id === req.staff.user_id || !mayManage(req.staff, target.role)) return { status: 403, error: 'forbidden' };
      return fn(req, client);
    });
    return result.error ? res.status(result.status).json({ error: result.error }) : res.json(result);
  });

  router.patch('/staff/:id', ...managers, idParam, json, onStaff(async (req, client) => {
    const { role = null, is_active: isActive = null } = req.body ?? {};
    if ((role === null && isActive === null) || (role !== null && !ROLES.includes(role)) || (isActive !== null && typeof isActive !== 'boolean')) {
      return { status: 400, error: 'bad_request' };
    }
    if (role !== null && !mayManage(req.staff, role)) return { status: 403, error: 'forbidden' };
    await client.query(
      `UPDATE portal_users SET role = COALESCE($3, role), is_active = COALESCE($4, is_active),
              sessions_valid_from = CASE WHEN $4 = FALSE THEN clock_timestamp() ELSE sessions_valid_from END
       WHERE tenant_id = $1::uuid AND id = $2::uuid`, [req.staff.tenant_id, req.params.id, role, isActive]
    );
    // Conversations of someone who no longer has access go back to the team.
    if (isActive === false) {
      await client.query(
        `UPDATE wa_contacts SET paused_by_user_id = NULL, paused_reason = 'staff_released', updated_at = NOW()
         WHERE tenant_id = $1::uuid AND paused_by_user_id = $2::uuid AND bot_paused`, [req.staff.tenant_id, req.params.id]
      );
    }
    audit('staff_changed', req, { target_user_id: req.params.id, role, is_active: isActive });
    return { ok: true };
  }));

  // Also the "forgot password" path: the old password keeps working until the new link is used.
  router.post('/staff/:id/invite', ...managers, idParam, onStaff(async (req, client) => {
    const token = newToken();
    await client.query(
      `UPDATE portal_users SET invite_token_hash = $3, invite_expires_at = NOW() + make_interval(hours => $4)
       WHERE tenant_id = $1::uuid AND id = $2::uuid`, [req.staff.tenant_id, req.params.id, hashToken(token), INVITE_HOURS]
    );
    audit('staff_invited', req, { target_user_id: req.params.id });
    return { ok: true, invite_path: `/inbox#invite=${token}` };
  }));

  router.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  // Body-parser errors: answered without logging, because a SyntaxError message can quote the body (a password).
  router.use((err, _req, res, next) => (err?.status >= 400 && err.status < 500 ? res.status(err.status).json({ error: 'bad_request' }) : next(err)));
  app.use('/api/inbox', router);
}

/**
 * Admin API (shared ADMIN_API_TOKEN): creates the first login of a client, or a fresh link for an existing one.
 *   POST /api/admin/tenants/:tenantId/portal-users  { email, display_name }  -> { user, invite_path }
 */
export function registerInboxAdminRoutes(app, runtimePool, { limiter }) {
  app.post('/api/admin/tenants/:tenantId/portal-users', limiter, requireBearer(() => process.env.ADMIN_API_TOKEN), express.json({ limit: '4kb' }),
    handle(async (req, res) => {
      const { tenantId } = req.params;
      const email = cleanEmail(req.body?.email);
      const displayName = cleanName(req.body?.display_name);
      if (!UUID_RE.test(tenantId) || !email || !displayName) return res.status(400).json({ error: 'Valid tenantId, email and display_name required' });
      const result = await withTenant(runtimePool, tenantId, async (client) => {
        if (!(await client.query('SELECT 1 FROM tenants WHERE id = $1::uuid', [tenantId])).rows[0]) return { status: 404, error: 'Tenant not found' };
        const created = await insertStaff(client, tenantId, { email, displayName, role: 'owner' });
        if (created) return created;
        const token = newToken();
        const { rows: [user] } = await client.query(
          `UPDATE portal_users SET invite_token_hash = $3, invite_expires_at = NOW() + make_interval(hours => $4)
           WHERE tenant_id = $1::uuid AND email = $2 AND is_active RETURNING id, email, display_name, role, is_active, invite_expires_at`,
          [tenantId, email, hashToken(token), INVITE_HOURS]
        );
        return user ? { user, invite_path: `/inbox#invite=${token}` } : { status: 409, error: 'This email is already used by another login' };
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      console.info(JSON.stringify({ audit: 'portal_owner_invited', tenant_id: tenantId, target_user_id: result.user.id, ip: req.ip }));
      return res.status(201).json(result);
    }));
}
