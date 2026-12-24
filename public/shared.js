// What the campaigns and automation pages share. Uses the inbox session (HttpOnly cookie, never read here).
// Names and messages come from customers and files, so they are only ever set with textContent.
const SHARED = {
  fr: {
    inbox: 'Messagerie', automation: 'Automatisation',
    close: 'Fermer',
    choose: 'Choisir…',
    variable: (p) => `Champ {{${p}}}`, source: { name: 'Nom du client', text: 'Même texte pour tous', field: (f) => `Colonne « ${f} »` }, fallback: 'Texte, ou valeur si le client n’en a pas',
    sure: 'Appuyer encore pour confirmer',
    blocked: {
      no_account: "Les campagnes demandent votre propre compte WhatsApp Business avec une carte bancaire. Contactez Tabitech pour l'installer.",
      plan: 'Les campagnes ne sont pas incluses dans votre formule. Contactez Tabitech pour changer de formule.', unpaid: 'Votre abonnement est en attente de paiement. Les campagnes reprendront après le paiement.'
    },
    errors: {
      forbidden: "Vous n'avez pas ce droit.",
      meta: 'WhatsApp a refusé la demande ou ne répond pas.',
      missing_values: 'Remplissez le texte de chaque champ.',
      network: 'Connexion perdue. Vérifiez la liste avant de recommencer.',
      not_found: 'Introuvable. Actualisez la page.',
      other: 'Une erreur est survenue. Réessayez.',
      rate: 'Trop de demandes. Patientez un peu.',
      template_not_ready: "Ce modèle n'est pas utilisable pour le moment."
    }
  },
  en: {
    inbox: 'Inbox', automation: 'Automation',
    close: 'Close',
    choose: 'Choose…',
    variable: (p) => `Field {{${p}}}`, source: { name: "Customer's name", text: 'Same text for everyone', field: (f) => `Column "${f}"` }, fallback: 'Text, or value if the customer has none',
    sure: 'Press again to confirm',
    blocked: {
      no_account: 'Campaigns need your own WhatsApp Business account with a bank card. Contact Tabitech to set it up.',
      plan: 'Campaigns are not part of your plan. Contact Tabitech to change plan.', unpaid: 'Your subscription is waiting for payment. Campaigns continue once it is paid.'
    },
    errors: {
      forbidden: 'You are not allowed to do that.',
      meta: 'WhatsApp refused the request or is not answering.',
      missing_values: 'Fill in the text of every field.',
      network: 'Connection lost. Check the list before trying again.',
      not_found: 'Not found. Reload the page.',
      other: 'Something went wrong. Please try again.',
      rate: 'Too many requests. Wait a moment.',
      template_not_ready: 'This template cannot be used right now.'
    }
  }
};

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const button = (text, className, onClick) => {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
};

class ApiError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail; }
}
/** A Blob or File is sent as it is, everything else as JSON. */
async function api(method, path, body) {
  const raw = body instanceof Blob;
  let res;
  try {
    res = await fetch(`/api/inbox${path}`, {
      method, headers: { ...(method === 'GET' ? {} : { 'X-WA-Inbox': '1' }), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: body && !raw ? JSON.stringify(body) : body
    });
  } catch { throw new ApiError('network'); }
  const answer = await res.json().catch(() => ({}));
  if (res.status === 401) { location.assign('/inbox'); throw new ApiError('other'); }
  if (!res.ok) throw Object.assign(new ApiError(res.status === 429 ? 'rate' : answer.reason ?? answer.error, answer.detail), { step: answer.step });
  return answer;
}
function show(err) {
  $('error').textContent = err ? [t.blocked[err.code] ?? t.errors[err.code] ?? t.errors.other, err.detail].filter(Boolean).join(' ') : '';
  if (err) { $('done').textContent = ''; $('error').scrollIntoView({ block: 'nearest' }); }
}
function success(text) { show(null); $('done').textContent = text; }

/** Runs an action with its button off, so it cannot be pressed twice. */
async function busy(node, fn) {
  node.disabled = true;
  show(null);
  $('done').textContent = '';
  try { await fn(); } catch (err) { if (!(err instanceof ApiError)) console.error(err); show(err); }
  node.disabled = false;
}
/** A button that asks for a second press before it does something final. */
function sureButton(text, onClick) {
  const node = button(text, 'link', () => {
    if (node.textContent === t.sure) return busy(node, onClick);
    node.textContent = t.sure;
    return setTimeout(() => { node.textContent = text; }, 4000);
  });
  return node;
}

/** How a WhatsApp number of the client is shown in a list: its name, if it has one, and the number. */
const numberName = (n) => [n.label, n.display_phone_number || n.phone_number_id].filter(Boolean).join(' · ');

const number = (n) => new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-FR').format(n);
const when = (d) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const options = (select, list) => {
  const value = select.value;
  select.replaceChildren(...list.map(([v, name]) => new Option(name, v)));
  if (list.some(([v]) => v === value)) select.value = value;
};

// ---------------------------------------------------------------- language
let lang = 'fr';
let t = {};
/** Texts of the page (T) with the shared ones underneath; fills every data-t element. */
function useLanguage(next, T) {
  lang = next;
  const own = T[lang];
  t = { ...SHARED[lang], ...own, errors: { ...SHARED[lang].errors, ...own.errors } };
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t[node.dataset.t];
  $('lang').textContent = lang === 'fr' ? 'English' : 'Français';
}

// ---------------------------------------------------------------- the fields of a template
function readVariables(box) {
  return Object.fromEntries([...box.querySelectorAll('[data-param]')].map((row) => {
    const [source, field] = row.querySelector('select').value.split(/:(.*)/s);
    return [row.dataset.param, { source, ...(source === 'field' ? { field } : {}), text: row.querySelector('input').value }];
  }));
}
/** One row per field: where its value comes from, and the text to use otherwise. Keeps what was already filled in. */
function renderVariableRows(box, params, fields) {
  const before = readVariables(box);
  box.replaceChildren(...params.map((p) => {
    const row = el('fieldset', 'row');
    row.dataset.param = p;
    const select = el('select');
    options(select, [['name', t.source.name], ...fields.map((f) => [`field:${f}`, t.source.field(f)]), ['text', t.source.text]]);
    select.setAttribute('aria-label', t.variable(p));
    const input = el('input');
    input.maxLength = 200;
    input.required = true;
    input.placeholder = t.fallback;
    input.setAttribute('aria-label', t.fallback);
    const old = before[p];
    if (old) { select.value = old.source === 'field' ? `field:${old.field}` : old.source; input.value = old.text; }
    row.append(el('legend', '', t.variable(p)), select, input);
    return row;
  }));
}
