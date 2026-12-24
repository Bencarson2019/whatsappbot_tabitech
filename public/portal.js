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

// First inbox login of a client, or a fresh link when the owner lost theirs. The link works once, for 3 days.
document.getElementById('invite').addEventListener('click', async () => {
  statusEl.textContent = 'Creating...';
  out.textContent = '';
  try {
    const res = await fetch(`/api/admin/tenants/${encodeURIComponent(tid.value.trim())}/portal-users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok.value}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ display_name: document.getElementById('owner-name').value, email: document.getElementById('owner-email').value })
    });
    const body = await res.json().catch(() => ({}));
    statusEl.textContent = res.ok ? 'Send this link to the owner only. It works once and expires in 3 days.' : `Failed (HTTP ${res.status}): ${body.error ?? ''}`;
    if (res.ok) out.textContent = location.origin + body.invite_path;
  } catch (err) {
    statusEl.textContent = `Request failed: ${err.message}`;
  } finally {
    tok.value = '';
  }
});

// Numbers connected by hand. A number that is switched off no longer receives or sends anything; its history stays.
async function numbers(method, suffix, body) {
  statusEl.textContent = 'Working...';
  out.textContent = '';
  try {
    const res = await fetch(`/api/admin/tenants/${encodeURIComponent(tid.value.trim())}/phone-numbers${suffix}`, {
      method,
      headers: { Authorization: `Bearer ${tok.value}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body)
    });
    const answer = await res.json().catch(() => ({}));
    statusEl.textContent = res.ok ? 'Done.' : `Failed (HTTP ${res.status}): ${answer.error ?? ''}`;
    out.textContent = JSON.stringify(answer, null, 2);
  } catch (err) {
    statusEl.textContent = `Request failed: ${err.message}`;
  } finally {
    tok.value = '';
  }
}
const numberId = () => document.getElementById('number-id').value.trim();
const turn = (on) => {
  if (!numberId()) { statusEl.textContent = 'Enter the phone_number_id.'; return; }
  numbers('PATCH', `/${encodeURIComponent(numberId())}`, { is_active: on });
};
document.getElementById('number-list').addEventListener('click', () => numbers('GET', ''));
document.getElementById('number-add').addEventListener('click', () => numbers('POST', '', {
  phone_number_id: numberId(), display_phone_number: document.getElementById('number-display').value, label: document.getElementById('number-label').value
}));
document.getElementById('number-off').addEventListener('click', () => turn(false));
document.getElementById('number-on').addEventListener('click', () => turn(true));
