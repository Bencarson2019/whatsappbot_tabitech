export const MAX_NUMBER_NAME = 40; // same limit as in db/24

/**
 * The WhatsApp numbers of the client set for this transaction, the main one first:
 * [{ phone_number_id, display_phone_number, label, is_main, is_active }]. all: also those that were switched off.
 */
export async function readNumbers(client, { all = false } = {}) {
  const { rows } = await client.query('SELECT * FROM current_tenant_numbers()');
  return all ? rows : rows.filter((n) => n.is_active);
}

/** True when the database refused a number because the client's plan includes no more (wa_check_number_limit, db/24). */
export const isNumberLimit = (err) => err?.constraint === 'wa_number_limit';

export const findNumber = (numbers, id) => numbers.find((n) => n.phone_number_id === id) ?? null;

/** For the AI of a client with several numbers: which one the customer wrote to, and what the others are for. */
export function describeNumbers(numbers, id) {
  const current = findNumber(numbers, id);
  if (numbers.length < 2 || !current?.label) return '';
  const others = numbers.filter((n) => n !== current && n.label).map((n) => `${JSON.stringify(n.label)} (${n.display_phone_number})`);
  return `The business has several WhatsApp numbers. The customer is writing to the one named ${JSON.stringify(current.label)}.` +
    (others.length ? ` The others are: ${others.join(', ')}. Mention one only if the customer clearly needs it.` : '');
}
