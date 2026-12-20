// Loaded as an external script so the page works under CSP script-src 'self'.
// The admin token lives only in the form field: it is never stored, never sent in the body, and cleared after use.
const form = document.getElementById('onboard-form');
const statusEl = document.getElementById('status');
const out = document.getElementById('out');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const token = data.admin_token;
  delete data.admin_token;

  statusEl.textContent = 'Provisioning...';
  out.textContent = '';
  try {
    const res = await fetch('/api/admin/tenants/onboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(data)
    });
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 200) || `HTTP ${res.status}` }; }
    statusEl.textContent = res.ok ? 'Provisioned.' : `Failed (HTTP ${res.status}).`;
    out.textContent = JSON.stringify(body, null, 2);
  } catch (err) {
    statusEl.textContent = `Request failed: ${err.message}`;
  } finally {
    form.elements.admin_token.value = '';
  }
});
