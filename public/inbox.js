// Staff inbox. The session lives in an HttpOnly cookie this script cannot read; nothing secret is kept in the page or
// in browser storage. Names and messages come from customers, so they are only ever set
// with textContent.
const T = {
  fr: {
    email: 'E-mail', password: 'Mot de passe', signIn: 'Se connecter', signOut: 'Déconnexion', forgot: 'Mot de passe oublié ? Demandez un nouveau lien au responsable du compte.', forgotLink: 'Mot de passe oublié ?',
    forgotHelp: 'Entrez votre e-mail. Nous vous enverrons un code à 6 chiffres.', sendCode: 'Envoyer le code', backToLogin: 'Retour à la connexion', code: 'Code à 6 chiffres',
    codeSent: "Si cet e-mail a un accès, un code vient d'y être envoyé. Il est valable 15 minutes. Pensez à regarder dans les spams.",
    choosePassword: 'Bienvenue. Choisissez votre mot de passe pour ouvrir la messagerie.', newPassword: 'Nouveau mot de passe (10 caractères minimum)', savePassword: 'Enregistrer et ouvrir',
    team: 'Équipe', all: 'Toutes', needsPerson: 'À traiter', unread: 'Non lues', search: 'Rechercher un nom ou un numéro', more: 'Afficher plus',
    pickOne: 'Choisissez une conversation.', none: 'Aucune conversation ici.', send: 'Envoyer', close: 'Fermer', offline: 'Connexion perdue. Nouvel essai en cours…',
    takeOver: 'Prendre la main', handBack: 'Rendre au bot', botOn: 'Le bot répond à ce client.', needsYou: 'Ce client attend une personne. Le bot est en pause.',
    withStaff: 'Le bot est en pause.', withName: (n) => `${n} s'occupe de ce client. Le bot est en pause.`,
    write: 'Écrire au client…', replyPauses: 'Si vous répondez, le bot se met en pause pour ce client.', handBackNote: 'Une fois la main rendue, le bot répondra au prochain message du client.',
    until: (t) => `Vous pouvez répondre jusqu'au ${t}.`, windowClosed: "WhatsApp n'autorise plus de réponse : le dernier message du client date de plus de 24 heures. Vous pourrez répondre dès qu'il écrira à nouveau.",
    noNumber: 'Vous pourrez répondre après le prochain message de ce client.', older: 'Messages plus anciens',
    bot: 'Bot', you: 'Équipe', tagStaff: 'Équipe', tagNeeds: 'À traiter', noName: 'Client sans nom', noPhone: 'Numéro masqué par WhatsApp',
    sending: 'Envoi…', sent: 'Envoyé', delivered: 'Reçu', read: 'Lu', failed: "Échec de l'envoi", unknown: "Envoi non confirmé. Vérifiez avant d'envoyer à nouveau.",
    cardProblem: "Meta a refusé l'envoi : vérifiez la carte de paiement de votre compte WhatsApp Business.",
    voice: 'Note vocale', voiceFailed: "Note vocale : le texte n'a pas pu être extrait.",
    labels: { photo: 'Photo', video: 'Vidéo', document: 'Document', sticker: 'Sticker', location: 'Position', 'contact card': 'Contact', order: 'Commande', 'unsupported message': 'Message non pris en charge' },
    addPerson: 'Ajouter une personne', name: 'Nom', role: 'Rôle', createLink: "Créer le lien d'accès", copy: 'Copier', copied: 'Copié',
    inviteHelp: "Envoyez ce lien à cette personne uniquement. Il sert une seule fois et expire dans 3 jours.",
    roles: { owner: 'Propriétaire', manager: 'Responsable', agent: 'Agent' }, off: 'désactivé', pending: 'lien envoyé, pas encore utilisé', newLink: 'Nouveau lien', disable: 'Désactiver', enable: 'Réactiver',
    alert: (n) => `${n} client(s) à traiter`,
    errors: {
      bad_code: 'Code incorrect ou expiré. Après 5 essais, demandez un nouveau code.', bad_login: 'E-mail ou mot de passe incorrect.', bad_invite: 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.', bad_password: 'Le mot de passe doit avoir au moins 10 caractères.',
      email_taken: 'Cet e-mail a déjà un accès.', forbidden: "Vous n'avez pas ce droit.", other: 'Une erreur est survenue. Réessayez.', rate: 'Trop de tentatives. Patientez quelques minutes.'
    }
  },
  en: {
    email: 'Email', password: 'Password', signIn: 'Sign in', signOut: 'Sign out', forgot: 'Forgot your password? Ask the account owner for a new link.', forgotLink: 'Forgot password?',
    forgotHelp: 'Enter your email. We will send you a 6-digit code.', sendCode: 'Send the code', backToLogin: 'Back to sign in', code: '6-digit code',
    codeSent: 'If this email has a login, a code is on its way. It works for 15 minutes. Check your spam folder too.',
    choosePassword: 'Welcome. Choose your password to open the inbox.', newPassword: 'New password (at least 10 characters)', savePassword: 'Save and open',
    team: 'Team', all: 'All', needsPerson: 'Needs you', unread: 'Unread', search: 'Search a name or number', more: 'Show more',
    pickOne: 'Pick a conversation.', none: 'No conversations here.', send: 'Send', close: 'Close', offline: 'Connection lost. Trying again…',
    takeOver: 'Take over', handBack: 'Hand back to bot', botOn: 'The bot is answering this customer.', needsYou: 'This customer is waiting for a person. The bot is paused.',
    withStaff: 'The bot is paused.', withName: (n) => `${n} is handling this customer. The bot is paused.`,
    write: 'Write to the customer…', replyPauses: 'If you reply, the bot pauses for this customer.', handBackNote: "After you hand back, the bot answers the customer's next message.",
    until: (t) => `You can reply until ${t}.`, windowClosed: "WhatsApp no longer allows a reply: the customer's last message is over 24 hours old. You can reply as soon as they write again.",
    noNumber: "You can reply after this customer's next message.", older: 'Older messages',
    bot: 'Bot', you: 'Staff', tagStaff: 'Staff', tagNeeds: 'Needs you', noName: 'Unnamed customer', noPhone: 'Number hidden by WhatsApp',
    sending: 'Sending…', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent', unknown: 'Not confirmed. Check before sending again.',
    cardProblem: 'Meta refused to send this: check the payment card on your WhatsApp Business account.',
    voice: 'Voice note', voiceFailed: 'Voice note could not be turned into text.',
    labels: { photo: 'Photo', video: 'Video', document: 'Document', sticker: 'Sticker', location: 'Location', 'contact card': 'Contact card', order: 'Order', 'unsupported message': 'Unsupported message' },
    addPerson: 'Add a person', name: 'Name', role: 'Role', createLink: 'Create access link', copy: 'Copy', copied: 'Copied',
    inviteHelp: 'Send this link to that person only. It works once and expires in 3 days.',
    roles: { owner: 'Owner', manager: 'Manager', agent: 'Agent' }, off: 'switched off', pending: 'link sent, not used yet', newLink: 'New link', disable: 'Switch off', enable: 'Switch on',
    alert: (n) => `${n} customer(s) need you`,
    errors: {
      bad_code: 'Wrong or expired code. After 5 tries, ask for a new code.', bad_login: 'Wrong email or password.', bad_invite: 'This link has expired or was already used. Ask for a new one.', bad_password: 'The password needs at least 10 characters.',
      email_taken: 'This email already has a login.', forbidden: 'You are not allowed to do that.', other: 'Something went wrong. Please try again.', rate: 'Too many attempts. Wait a few minutes.'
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

let lang = navigator.language.startsWith('en') ? 'en' : 'fr';
let t = T[lang];

let me = null;
let filter = 'all';
let search = '';
let extraPages = [];   // conversations loaded with "Show more", refreshed only when the list is reloaded
let firstPage = [];
let nextCursor = null;
let openId = null;
let thread = null;
let older = [];        // messages loaded with "Older messages"
let olderMore = false;
let lastNeeds = null;
let sendingRef = null; // { ref, text, id }: kept after an unclear network error so pressing Send again cannot send twice
let timer = null;
let sound = null;

class ApiError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

async function api(method, path, body) {
  const res = await fetch(`/api/inbox${path}`, {
    method,
    headers: { ...(method === 'GET' ? {} : { 'X-WA-Inbox': '1' }), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === 'signed_out') showLogin();
  if (!res.ok) throw new ApiError(res.status === 429 ? 'rate' : data.error, res.status);
  return data;
}
const errorText = (err) => t.errors[err.code] ?? t.errors.other;

// ---------------------------------------------------------------- language and formats
const locale = () => (lang === 'en' ? 'en-GB' : 'fr-FR');
const fmt = (date, options) => new Intl.DateTimeFormat(locale(), options).format(new Date(date));
const time = (d) => fmt(d, { hour: '2-digit', minute: '2-digit' });
const day = (d) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });
const isToday = (d) => new Date(d).toDateString() === new Date().toDateString();

function applyLanguage() {
  t = T[lang];
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t[node.dataset.t];
  $('lang').textContent = lang === 'fr' ? 'English' : 'Français';
  for (const node of document.querySelectorAll('[data-lang]')) node.setAttribute('aria-pressed', String(node.dataset.lang === lang));
  $('search').placeholder = t.search;
  $('search').setAttribute('aria-label', t.search);
  $('text').placeholder = t.write;
  $('text').setAttribute('aria-label', t.write);
  if (me) { renderList(); renderThread(); }
}
let langChosen = false; // picked by hand on the sign-in screen: then it wins over the one saved for this person
function setLanguage(next) {
  lang = next;
  applyLanguage();
}
const saveLanguage = () => api('POST', '/me/language', { language: lang }).catch(() => {});
$('lang').addEventListener('click', () => { setLanguage(lang === 'fr' ? 'en' : 'fr'); saveLanguage(); });
for (const node of document.querySelectorAll('[data-lang]')) {
  node.addEventListener('click', () => { langChosen = true; setLanguage(node.dataset.lang); });
}

// ---------------------------------------------------------------- sign in
let inviteToken = null;
let resetRequest = null; // ties the emailed code to this page

function showAuthForm(id) {
  for (const form of $('auth').querySelectorAll('form')) form.hidden = form.id !== id;
  $('auth-error').textContent = '';
  $(id).querySelector('input').focus();
}

function showLogin() {
  clearTimeout(timer);
  me = null;
  openId = null;
  thread = null;
  firstPage = [];
  extraPages = [];
  older = [];
  $('list').replaceChildren();
  $('messages').replaceChildren();
  $('text').value = '';
  if ($('staff').open) $('staff').close();
  document.title = 'WA Desk AI';
  $('app').hidden = true;
  $('auth').hidden = false;
  showAuthForm(inviteToken ? 'password-form' : 'login-form');
  api('GET', '/options').then((o) => {
    if (o.language && !langChosen) setLanguage(o.language); // last one used on this device
    $('forgot').hidden = !o.password_reset; $('forgot-hint').hidden = o.password_reset;
  }).catch(() => {});
}

async function start() {
  me = await api('GET', '/me');
  if (langChosen || !me.language) saveLanguage();
  else if (me.language !== lang) setLanguage(me.language);
  langChosen = false;
  $('auth').hidden = true;
  $('app').hidden = false;
  $('business').textContent = me.business_name;
  $('open-staff').hidden = me.role === 'agent';
  lastNeeds = null;
  renderThread();
  await poll();
}

function authForm(form, path, extra = () => ({})) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    $('auth-error').textContent = '';
    try {
      await api('POST', path, { ...Object.fromEntries(new FormData(form)), ...extra() });
      form.reset();
      inviteToken = null;
      resetRequest = null;
      await start();
    } catch (err) {
      if (err.code === 'bad_invite') { inviteToken = null; showLogin(); }
      $('auth-error').textContent = errorText(err);
    } finally {
      button.disabled = false;
    }
  });
}
authForm($('login-form'), '/login');
authForm($('password-form'), '/set-password', () => ({ token: inviteToken }));
authForm($('reset-form'), '/reset-password', () => ({ request_id: resetRequest, lang }));
$('forgot').addEventListener('click', () => {
  $('forgot-form').elements.email.value = $('login-form').elements.email.value;
  showAuthForm('forgot-form');
});
for (const node of document.querySelectorAll('.to-login')) node.addEventListener('click', () => showAuthForm('login-form'));
$('forgot-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button[type=submit]');
  button.disabled = true;
  $('auth-error').textContent = '';
  try {
    resetRequest = (await api('POST', '/forgot-password', { email: event.target.elements.email.value, lang })).request_id;
    $('reset-form').reset();
    showAuthForm('reset-form');
  } catch (err) {
    $('auth-error').textContent = errorText(err);
  }
  button.disabled = false;
});
$('sign-out').addEventListener('click', async () => {
  try { await api('POST', '/logout'); showLogin(); } catch { $('offline').hidden = false; }
});

// ---------------------------------------------------------------- list
/** "[photo] caption" is how the server labels what the bot cannot read; show the label in the reader's language. */
function messageText(type, text) {
  if (type === 'text' || type === 'button' || type === 'audio' || !type) return text;
  const [, label, rest] = /^\[([a-z ]+)\]\s*([\s\S]*)$/.exec(text ?? '') ?? [];
  return Object.hasOwn(t.labels, label ?? '') ? [t.labels[label], rest].filter(Boolean).join(' : ') : text;
}

const listPath = (before) => `/conversations?filter=${filter}&q=${encodeURIComponent(search)}${before ? `&before=${encodeURIComponent(before)}` : ''}`;

function renderList() {
  const seen = new Set();
  const rows = [...firstPage, ...extraPages].filter((c) => !seen.has(c.id) && seen.add(c.id));
  const focused = document.activeElement?.dataset?.id;
  $('list').replaceChildren(...rows.map((c) => {
    const button = el('button', c.unread ? 'unread' : '');
    button.type = 'button';
    button.dataset.id = c.id;
    button.setAttribute('aria-current', String(c.id === openId));
    const from = c.last_sender === 'bot' ? `${t.bot} : ` : c.last_sender === 'staff' ? `${t.you} : ` : '';
    button.append(
      el('span', 'name', c.profile_name || (c.wa_id ? `+${c.wa_id}` : t.noName)),
      el('time', '', isToday(c.last_message_at) ? time(c.last_message_at) : fmt(c.last_message_at, { day: 'numeric', month: 'short' })),
      el('span', 'preview', from + (messageText(c.last_type, c.preview) ?? ''))
    );
    if (c.needs_person) button.append(el('span', 'tag alert', t.tagNeeds));
    else if (c.with_staff) button.append(el('span', 'tag', t.tagStaff));
    button.addEventListener('click', () => openThread(c.id));
    const li = el('li');
    li.append(button);
    return li;
  }));
  if (!rows.length) $('list').append(el('li', 'empty', t.none));
  if (focused) $('list').querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus();
  $('more').hidden = !nextCursor;
}

async function loadList() {
  const wanted = `${filter}|${search}`;
  const data = await api('GET', listPath());
  if (wanted !== `${filter}|${search}` || !me) return;
  firstPage = data.conversations;
  if (!extraPages.length) nextCursor = data.next;
  $('count-needs').textContent = data.counts.needs_person || '';
  $('count-unread').textContent = data.counts.unread || '';
  alertStaff(data.counts.needs_person);
  renderList();
}
function reloadList() {
  extraPages = [];
  nextCursor = null;
  loadList().catch(onPollError);
}
for (const button of $('filters').querySelectorAll('button')) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    for (const b of $('filters').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
    reloadList();
  });
}
let searchTimer = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { search = $('search').value.trim(); reloadList(); }, 300);
});
$('more').addEventListener('click', async () => {
  $('more').disabled = true;
  const wanted = `${filter}|${search}`;
  try {
    const data = await api('GET', listPath(nextCursor));
    if (wanted === `${filter}|${search}`) {
      extraPages.push(...data.conversations);
      nextCursor = data.next;
      renderList();
    }
  } catch (err) { onPollError(err); }
  $('more').disabled = false;
});

// ---------------------------------------------------------------- alerts
// Browsers only allow sound after the person has clicked somewhere on the page.
document.addEventListener('pointerdown', () => {
  try { sound ??= new AudioContext(); sound.resume(); } catch { /* no audio */ }
  if ('Notification' in window && Notification.permission === 'default' && me) Notification.requestPermission()?.catch?.(() => {});
});
function alertStaff(needs) {
  document.title = needs ? `(${needs}) WA Desk AI` : 'WA Desk AI';
  if (lastNeeds !== null && needs > lastNeeds) {
    if (sound?.state === 'running') {
      const osc = sound.createOscillator();
      const gain = sound.createGain();
      gain.gain.value = 0.08;
      osc.frequency.value = 740;
      osc.connect(gain).connect(sound.destination);
      osc.start();
      osc.stop(sound.currentTime + 0.25);
    }
    // Android browsers refuse this constructor; the title and the sound still work there.
    try { if (document.hidden && Notification.permission === 'granted') new Notification('WA Desk AI', { body: t.alert(needs), tag: 'needs-person' }); } catch { /* unsupported */ }
  }
  lastNeeds = needs;
}

// ---------------------------------------------------------------- thread
async function openThread(id) {
  if (id !== openId) {
    openId = id;
    thread = null;
    older = [];
    sendingRef = null;
    $('text').value = '';
    $('messages').replaceChildren();
  }
  $('app').classList.add('reading');
  renderList();
  renderThread();
  try { await loadThread(true); } catch (err) { onPollError(err); }
}
$('back').addEventListener('click', () => {
  $('app').classList.remove('reading');
  openId = null;
  thread = null;
  renderThread();
  renderList();
});

async function loadThread(toEnd = false) {
  const id = openId;
  if (!id) return;
  const data = await api('GET', `/conversations/${id}`);
  if (id !== openId) return;
  // Older pages end where the first page used to begin; keep what has since scrolled out of the latest page.
  if (thread && older.length) {
    const first = data.messages[0]?.id;
    older.push(...thread.messages.filter((m) => BigInt(m.id) < BigInt(first ?? 0) && !older.some((o) => o.id === m.id)));
  } else {
    olderMore = data.has_more;
  }
  thread = data;
  renderThread(toEnd);
  if (data.conversation.unread && !document.hidden) {
    await api('POST', `/conversations/${id}/read`);
    for (const c of [...firstPage, ...extraPages]) if (c.id === id) c.unread = false;
    renderList();
  }
}

function renderMessage(m) {
  const node = el('div', `msg ${m.sender}`);
  node.append(el('p', '', m.transcription_failed ? t.voiceFailed : messageText(m.type, m.text)));
  const who = m.sender === 'bot' ? t.bot : m.sender === 'staff' ? m.staff_name || t.you : m.type === 'audio' ? t.voice : null;
  const bad = m.delivery_status === 'failed' || m.delivery_status === 'unknown';
  node.append(el('small', bad ? 'error' : '', [who, time(m.created_at), m.sender === 'customer' ? null : t[m.delivery_status]].filter(Boolean).join(' · ')));
  // 131042 = Meta could not charge the client's card: something only they can fix, so say it plainly.
  if (m.delivery_status === 'failed' && /\b131042\b/.test(m.delivery_error ?? '')) node.append(el('small', 'error', t.cardProblem));
  return node;
}

let renderedKey = '';
function renderThread(toEnd = false) {
  $('empty').hidden = Boolean(openId);
  $('thread').hidden = !thread;
  if (!thread) { renderedKey = ''; return; }
  const c = thread.conversation;
  $('who-name').textContent = c.profile_name || t.noName;
  $('who-phone').textContent = c.wa_id ? `+${c.wa_id}` : t.noPhone;
  const waiting = c.with_staff && !c.taken_over_by;
  $('state').textContent = !c.with_staff ? t.botOn : waiting ? t.needsYou : t.withName(c.taken_over_by);
  $('state').classList.toggle('alert', waiting);
  $('toggle').textContent = c.with_staff ? t.handBack : t.takeOver;
  $('toggle').title = c.with_staff ? t.handBackNote : '';
  const blocked = !c.has_number || !c.can_reply;
  $('text').disabled = blocked;
  $('composer').querySelector('button').disabled = blocked || busySending;
  $('composer-note').textContent = !c.can_reply ? t.windowClosed : !c.has_number ? t.noNumber
    : [c.with_staff ? null : t.replyPauses, t.until(fmt(c.window_ends_at, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))].filter(Boolean).join(' ');

  const all = [...older, ...thread.messages];
  const key = JSON.stringify([lang, openId, olderMore, all]);
  if (key === renderedKey) return; // nothing new: leave the scroll position and any text selection alone
  renderedKey = key;
  const box = $('messages');
  const nearEnd = toEnd || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const nodes = [];
  if (olderMore) {
    const button = el('button', 'link', t.older);
    button.type = 'button';
    button.addEventListener('click', loadOlder);
    nodes.push(button);
  }
  let lastDay = '';
  for (const m of all) {
    const d = day(m.created_at);
    if (d !== lastDay) nodes.push(el('div', 'day', d));
    lastDay = d;
    nodes.push(renderMessage(m));
  }
  const fromEnd = box.scrollHeight - box.scrollTop;
  box.replaceChildren(...nodes);
  box.scrollTop = nearEnd ? box.scrollHeight : box.scrollHeight - fromEnd;
}

async function loadOlder(event) {
  event.target.disabled = true;
  const id = openId;
  try {
    const data = await api('GET', `/conversations/${id}?before=${(older[0] ?? thread.messages[0]).id}`);
    if (id !== openId) return;
    older = [...data.messages, ...older];
    olderMore = data.has_more;
    renderThread();
  } catch (err) { event.target.disabled = false; onPollError(err); }
}

$('toggle').addEventListener('click', async () => {
  const id = openId;
  $('toggle').disabled = true;
  try {
    const { conversation } = await api('POST', `/conversations/${id}/${thread.conversation.with_staff ? 'handback' : 'takeover'}`);
    if (id === openId) { thread.conversation = conversation; renderThread(); }
    await loadList();
  } catch (err) { onPollError(err); }
  $('toggle').disabled = false;
});

let busySending = false;
$('composer').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('text').value.trim();
  const id = openId;
  if (!text || busySending) return;
  if (sendingRef?.id !== id || sendingRef?.text !== text) sendingRef = { id, text, ref: crypto.randomUUID() };
  busySending = true;
  renderThread();
  try {
    await api('POST', `/conversations/${id}/messages`, { text, client_ref: sendingRef.ref });
    sendingRef = null;
    if (id === openId) $('text').value = '';
    await loadThread(true);
    await loadList();
  } catch (err) {
    if (id === openId) await loadThread().catch(() => {});
    onPollError(err);
  }
  busySending = false;
  renderThread();
  if (id === openId && !$('text').disabled) $('text').focus();
});
$('text').addEventListener('keydown', (event) => {
  // Enter sends on a computer; on a phone it makes a new line, as in WhatsApp.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && matchMedia('(pointer: fine)').matches) {
    event.preventDefault();
    $('composer').requestSubmit();
  }
});

// ---------------------------------------------------------------- polling
function onPollError(err) {
  if (err.code === 'signed_out') return;
  $('offline').hidden = false;
}
async function poll() {
  clearTimeout(timer);
  try {
    await Promise.all([loadList(), loadThread()]);
    $('offline').hidden = true;
  } catch (err) { onPollError(err); }
  clearTimeout(timer);
  if (me) timer = setTimeout(poll, document.hidden ? 15_000 : 4000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) poll(); });

// ---------------------------------------------------------------- team
const canManage = (role) => me.role === 'owner' || role === 'agent';

function showInvite(path) {
  $('invite').hidden = false;
  $('invite-link').value = location.origin + path;
  $('copy-invite').textContent = t.copy;
}
async function staffAction(fn) {
  $('staff-error').textContent = '';
  try { await fn(); await loadStaff(); } catch (err) { $('staff-error').textContent = errorText(err); }
}
async function loadStaff() {
  const { staff } = await api('GET', '/staff');
  $('staff-list').replaceChildren(...staff.map((s) => {
    const li = el('li');
    const info = el('div', '', s.display_name);
    info.append(el('small', '', [s.email, t.roles[s.role], s.is_active ? null : t.off, s.is_active && s.invite_pending ? t.pending : null].filter(Boolean).join(' · ')));
    li.append(info);
    if (s.id !== me.id && canManage(s.role)) {
      const link = el('button', 'link', t.newLink);
      link.type = 'button';
      link.hidden = !s.is_active;
      link.addEventListener('click', () => staffAction(async () => showInvite((await api('POST', `/staff/${s.id}/invite`)).invite_path)));
      const toggle = el('button', 'link', s.is_active ? t.disable : t.enable);
      toggle.type = 'button';
      toggle.addEventListener('click', () => staffAction(() => api('PATCH', `/staff/${s.id}`, { is_active: !s.is_active })));
      li.append(link, toggle);
    }
    return li;
  }));
}
$('open-staff').addEventListener('click', () => {
  $('invite').hidden = true;
  $('staff-role').replaceChildren(...['agent', 'manager', 'owner'].filter(canManage).map((r) => new Option(t.roles[r], r)));
  $('staff').showModal();
  staffAction(async () => {});
});
$('close-staff').addEventListener('click', () => $('staff').close());
$('staff-form').addEventListener('submit', (event) => {
  event.preventDefault();
  staffAction(async () => {
    const created = await api('POST', '/staff', Object.fromEntries(new FormData(event.target)));
    event.target.reset();
    showInvite(created.invite_path);
  });
});
$('copy-invite').addEventListener('click', async () => {
  $('invite-link').select();
  try { await navigator.clipboard.writeText($('invite-link').value); $('copy-invite').textContent = t.copied; } catch { /* selected: copy by hand */ }
});

// ---------------------------------------------------------------- start
inviteToken = /^#invite=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1] ?? null;
if (location.hash) history.replaceState(null, '', location.pathname); // keep the link out of history and screenshots
applyLanguage();
if (inviteToken) showLogin();
else start().catch((err) => { showLogin(); if (err.code !== 'signed_out') $('auth-error').textContent = errorText(err); });
