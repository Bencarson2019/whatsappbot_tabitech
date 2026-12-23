// Marketing consent: which words opt a customer in or out, and how a change is stored.

const STOP = new Set(['stop', 'stop offres', 'stop offers', 'stop promo', 'stop promos', 'stop pub', 'arret', 'arreter', 'desabonner', 'se desabonner', 'desabonnement', 'unsubscribe', 'opt out', 'optout']);
const START = new Set(['start', 'commencer', 'reprendre', 'abonner', "s'abonner", 's abonner', 'subscribe', 'opt in', 'optin']);

/** 'opted_out', 'opted_in' or null. The whole message must be the word, so "stop at the pharmacy" means nothing here. */
export function consentIntent(text) {
  const word = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/’/g, "'")
    .replace(/[.!\s]+/g, ' ').trim();
  if (STOP.has(word)) return 'opted_out';
  return START.has(word) ? 'opted_in' : null;
}

export const CONSENT_REPLY = {
  opted_out: "C'est noté : vous ne recevrez plus nos offres. Vous pouvez toujours nous écrire ici. Pour les recevoir à nouveau, envoyez START.\n\n"
    + 'Done: you will no longer receive our offers. You can still write to us here. To receive them again, send START.',
  opted_in: "C'est noté : vous recevrez à nouveau nos offres. Pour arrêter, envoyez STOP.\n\nDone: you will receive our offers again. To stop, send STOP."
};

/**
 * Stores a change of consent with its proof. Runs on a client already in tenant context. Returns false when nothing
 * changed. onlyFrom limits the change to contacts in that state.
 */
export async function setConsent(client, tenantId, contactId, status, { source, detail = null, userId = null, onlyFrom = null }) {
  const { rowCount } = await client.query(
    `WITH changed AS (
       UPDATE wa_contacts SET marketing_status = $3, marketing_updated_at = NOW()
       WHERE tenant_id = $1::uuid AND id = $2::uuid AND marketing_status <> $3 AND ($7::text IS NULL OR marketing_status = $7)
       RETURNING id, tenant_id
     )
     INSERT INTO wa_consent_events (tenant_id, contact_id, status, source, detail, user_id)
     SELECT tenant_id, id, $3, $4, $5, $6::uuid FROM changed`,
    [tenantId, contactId, status, source, detail, userId, onlyFrom]
  );
  return rowCount > 0;
}
