import { assertMetaUrl } from './wa-tokens.js';

/** Meta's refusal, with its own explanation. */
export class MetaError extends Error {
  constructor(status, err) {
    super(err?.error_user_msg || err?.error_data?.details || err?.message || `Meta returned ${status}`);
    this.name = 'MetaError';
    this.status = status;
  }
}

/** Calls to Meta's Graph API with the client's own token. `file` is sent as it is, `body` as JSON. */
export function createGraph({ getToken, graphVersion = 'v26.0', fetchImpl = fetch, timeoutMs = 20_000 }) {
  return async function graph(tenantId, path, { method = 'GET', body, file } = {}) {
    const res = await fetchImpl(assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${path}`), {
      method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${await getToken(tenantId)}`, ...(file ? { file_offset: '0' } : body ? { 'Content-Type': 'application/json' } : {}) },
      body: file ?? (body ? JSON.stringify(body) : undefined)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new MetaError(res.status, data?.error);
    return data;
  };
}

/** Wraps the inbox's `handle`: a problem at Meta is answered as such, in place of the generic 500. */
export const metaHandler = (handle) => (fn) => handle(async (req, res) => {
  try {
    return await fn(req, res);
  } catch (err) {
    if (!['MetaError', 'TokenError', 'TimeoutError'].includes(err.name) && !(err instanceof TypeError && err.cause)) throw err;
    console.error('meta request failed', { tenantId: req.staff.tenant_id, error: err.message });
    return res.status(502).json({ error: 'meta', detail: err.name === 'MetaError' ? String(err.message).slice(0, 400) : null });
  }
});
