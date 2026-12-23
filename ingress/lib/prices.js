// What prepaid clients can buy: each plan by the month (BILLING_PLAN_MAP) and, when BILLING_YEARLY_PRICES is set, by
// the year. All amounts are settings; nothing here knows a price.

const PLAN_LETTERS = { starter: 's', growth: 'g', pro: 'p' };

/** Reverse of BILLING_PLAN_MAP for one currency: plan -> amount. {"XAF:15000":"starter"} gives starter -> 15000. */
export function planPrices(planMap, currency = 'XAF') {
  const out = {};
  for (const [key, plan] of Object.entries(planMap ?? {})) {
    const m = /^([A-Z]{3}):(\d+(?:\.\d+)?)$/.exec(key);
    if (m && m[1] === currency && !(plan in out)) out[plan] = Number(m[2]);
  }
  return out;
}

/** BILLING_YEARLY_PRICES = {"starter": <amount for 12 months>, ...}. Unset means no yearly plans. Bad values stop the start. */
export function parseYearlyPrices(raw, monthly = {}) {
  if (!raw) return {};
  let prices;
  try {
    prices = JSON.parse(raw);
  } catch {
    throw new Error('BILLING_YEARLY_PRICES must be valid JSON');
  }
  if (!prices || typeof prices !== 'object' || Array.isArray(prices)) throw new Error('BILLING_YEARLY_PRICES must be a JSON object');
  for (const [plan, amount] of Object.entries(prices)) {
    if (!Object.hasOwn(PLAN_LETTERS, plan)) throw new Error(`BILLING_YEARLY_PRICES: unknown plan ${plan}`);
    if (!Number.isInteger(amount) || amount <= 0) throw new Error(`BILLING_YEARLY_PRICES: ${plan} must be a whole amount`);
    // Catches a forgotten or extra zero, which would sell a year at the price of a month or overcharge.
    if (!(amount > monthly[plan] && amount <= monthly[plan] * 12)) {
      throw new Error(`BILLING_YEARLY_PRICES: ${plan} must be more than its monthly price and at most 12 times it`);
    }
  }
  return prices;
}

/** Two characters at the end of our payment reference: which plan and period the client chose on the pay page. */
export const offerCode = (plan, months) => (PLAN_LETTERS[plan] ? `${PLAN_LETTERS[plan]}${months === 12 ? 'y' : 'm'}` : '');

/**
 * What a payment bought, from the amount paid. When two offers cost the same (a year of one plan can equal a month of
 * another), the offer named in the reference decides; it can only pick among offers that cost exactly what was paid.
 * Returns { plan, months }, or { problem }.
 */
export function matchOffer(priceRef, reference, { planMap, yearlyPrices, currency }) {
  const offers = [];
  if (priceRef && Object.hasOwn(planMap, priceRef)) offers.push({ plan: planMap[priceRef], months: 1 });
  for (const [plan, amount] of Object.entries(yearlyPrices)) {
    if (priceRef === `${currency}:${amount}`) offers.push({ plan, months: 12 });
  }
  if (!offers.length) return { problem: 'unknown_amount' };
  if (offers.length === 1) return offers[0];
  const code = String(reference ?? '').slice(-2);
  return offers.find((o) => offerCode(o.plan, o.months) === code) ?? { problem: 'ambiguous_amount' };
}
