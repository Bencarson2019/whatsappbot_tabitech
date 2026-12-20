// Loaded as an external script so the page works under CSP script-src 'self'.
// The token stays in the input field only (never localStorage) and is cleared after each request.
const tid = document.getElementById('tid');
const tok = document.getElementById('tok');
const statusEl = document.getElementById('status');
const out = document.getElementById('out');

document.getElementById('load').addEventListener('click', async () => {
  statusEl.textContent = 'Loading...';
  out.textContent = '';
  try {
    const res = await fetch(`/api/portal/summary?tenant_id=${encodeURIComponent(tid.value.trim())}`, {
      headers: { Authorization: `Bearer ${tok.value}` }
    });
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 200) || `HTTP ${res.status}` }; }
    statusEl.textContent = res.ok ? '' : `Failed (HTTP ${res.status}).`;
    out.textContent = JSON.stringify(body, null, 2); // textContent only: contact names and errors are user-controlled
  } catch (err) {
    statusEl.textContent = `Request failed: ${err.message}`;
  } finally {
    tok.value = '';
  }
});
