/** Fake pg pool: every query (pooled or via a checked-out client) goes to `handler(sql, params)` and is logged. */
export function fakePool(handler) {
  const log = [];
  const query = async (sql, params = []) => {
    log.push({ sql, params });
    return { rows: (await handler(sql, params)) ?? [] };
  };
  return { log, query, connect: async () => ({ query, release() {} }) };
}

/** Fake fetch routed by URL; each route returns a Response. Unrouted URLs throw, so nothing reaches the network. */
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });
    for (const [match, respond] of routes) {
      if (typeof match === 'string' ? href.startsWith(match) : match.test(href)) return respond(href, init);
    }
    throw new Error(`unexpected fetch to ${href}`);
  };
  fn.calls = calls;
  return fn;
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
