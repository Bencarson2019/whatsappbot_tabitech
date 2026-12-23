// External script (CSP script-src 'self'). The admin token stays in the form field and is cleared after use.
const form = document.getElementById('payment-form');
const statusEl = document.getElementById('status');
const out = document.getElementById('out');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { admin_token: token, tenant_id: tenantId, plan_code, months, reference } = Object.fromEntries(new FormData(form));
  statusEl.textContent = 'Recording...';
  out.textContent = '';
  try {
    const res = await fetch(`/api/admin/tenants/${encodeURIComponent(tenantId.trim())}/manual-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ plan_code, months: Number(months), reference })
    });
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    statusEl.textContent = res.ok ? 'Recorded.' : body.reason === 'duplicate_event' ? 'This receipt was already recorded.' : `Failed (HTTP ${res.status}).`;
    out.textContent = JSON.stringify(body, null, 2);
  } catch (err) {
    statusEl.textContent = `Request failed: ${err.message}`;
  } finally {
    form.elements.admin_token.value = '';
  }
});
