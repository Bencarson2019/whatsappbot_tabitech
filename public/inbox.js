// Staff inbox. The session lives in an HttpOnly cookie this script cannot read; nothing secret is kept in the page or
// in browser storage. Names and messages come from customers, so they are only ever set
// with textContent.
const T = {
  fr: {
    email: 'E-mail', password: 'Mot de passe', signIn: 'Se connecter', signOut: 'Déconnexion', forgot: 'Mot de passe oublié ? Demandez un nouveau lien au responsable du compte.', forgotLink: 'Mot de passe oublié ?',
    forgotHelp: 'Entrez votre e-mail. Nous vous enverrons un code à 6 chiffres.', sendCode: 'Envoyer le code', backToLogin: 'Retour à la connexion', code: 'Code à 6 chiffres',
    codeSent: "Si cet e-mail a un accès, un code vient d'y être envoyé. Il est valable 15 minutes. Pensez à regarder dans les spams.",
    choosePassword: 'Bienvenue. Choisissez votre mot de passe pour ouvrir la messagerie.', newPassword: 'Nouveau mot de passe (10 caractères minimum)', savePassword: 'Enregistrer et ouvrir',
    needsNumber: "Votre numéro WhatsApp n'est pas encore connecté. Appuyez ici pour le connecter.", connectWhatsApp: 'Numéros WhatsApp', allNumbers: 'Tous les numéros', viaNumber: (n) => `Par le numéro ${n}`, answersFrom: (n) => `Votre réponse part du numéro ${n}.`,
    settings: 'Réglages', mine: 'Les miennes', assignTo: 'Confiée à', nobody: 'Personne', removed: 'Ancien membre',
    info: (labels, notes) => `Étiquettes (${labels}) et notes (${notes})`, addNote: 'Ajouter la note', notePlaceholder: "Note interne, jamais envoyée au client", remove: 'Supprimer', noLabels: "Aucune étiquette. Un responsable peut en créer dans Réglages.",
    allLabels: 'Toutes les étiquettes', labelsTitle: 'Étiquettes', labelsHelp: 'Pour classer les clients, par exemple « VIP » ou « À relancer ». Supprimer une étiquette la retire de tous les clients.', color: 'Couleur', add: 'Ajouter',
    colors: { grey: 'Gris', green: 'Vert', blue: 'Bleu', amber: 'Orange', red: 'Rouge', violet: 'Violet' },
    quickTitle: 'Réponses rapides', quickHelp: 'Dans une conversation, tapez / puis le raccourci pour insérer la réponse.', shortcut: 'Raccourci (sans espace)', message: 'Message',
    exportOne: 'Exporter cette conversation (Excel)', exportTitle: 'Exporter les conversations', exportHelp: 'Un fichier Excel avec tous les messages encore gardés (90 jours). Les notes internes et les fichiers n’y sont pas. Ce fichier contient des données de vos clients : gardez-le en lieu sûr.', exportFrom: 'Du (vide = depuis le début)', exportTo: 'Au (vide = aujourd’hui)', exportAll: 'Télécharger le fichier Excel',
    attach: 'Joindre une photo ou un document', sendForm: 'Envoyer un formulaire', fromAd: 'Venu par la publicité :', unnamedAd: '(sans titre)', sendMore: 'Envoyer un formulaire, le catalogue ou une demande de paiement', sendCatalogue: 'Envoyer le catalogue', askPayment: 'Demander un paiement', amount: 'Montant (FCFA)', what: 'Pour quoi ?', sendRequest: 'Envoyer la demande', removeFile: 'Retirer', caption: 'Légende (facultatif)…', openFile: 'Ouvrir le fichier', fileExpired: "Fichier supprimé par WhatsApp : il n'a pas été ouvert dans les 7 jours.", fileUnavailable: "Le fichier n'a pas pu être ouvert. Il est peut-être trop lourd (plus de 16 Mo).",
    team: 'Équipe', all: 'Toutes', needsPerson: 'À traiter', unread: 'Non lues', search: 'Rechercher un nom ou un numéro', more: 'Afficher plus',
    pickOne: 'Choisissez une conversation.', none: 'Aucune conversation ici.', send: 'Envoyer', close: 'Fermer', offline: 'Connexion perdue. Nouvel essai en cours…',
    takeOver: 'Prendre la main', handBack: 'Rendre au bot', botOn: 'Le bot répond à ce client.', needsYou: 'Ce client attend une personne. Le bot est en pause.',
    withStaff: 'Le bot est en pause.', withName: (n) => `${n} s'occupe de ce client. Le bot est en pause.`,
    write: 'Écrire au client…', replyPauses: 'Si vous répondez, le bot se met en pause pour ce client.', handBackNote: 'Une fois la main rendue, le bot répondra au prochain message du client.',
    until: (t) => `Vous pouvez répondre jusqu'au ${t}.`, windowClosed: "WhatsApp n'autorise plus de réponse : le dernier message du client date de plus de 24 heures. Vous pourrez répondre dès qu'il écrira à nouveau.",
    noNumber: 'Vous pourrez répondre après le prochain message de ce client.', older: 'Messages plus anciens',
    inbox: 'Messagerie', automation: 'Automatisation', available: '● Disponible', away: '○ Absent', availableHelp: 'Quand vous êtes disponible, des clients peuvent vous être confiés automatiquement.', campaigns: 'Campagnes', campaign: 'Campagne', save: 'Enregistrer', consent: { opted_in: 'Accepte vos offres.', opted_out: 'Refuse vos offres.', unknown: 'Offres : jamais demandé.' },
    consentYes: 'Le client accepte', consentNo: 'Le client refuse', consentHow: "Comment l'a-t-il dit ? Ex. : au téléphone",
    bot: 'Bot', you: 'Équipe', tagStaff: 'Équipe', tagNeeds: 'À traiter', noName: 'Client sans nom', noPhone: 'Numéro masqué par WhatsApp',
    sending: 'Envoi…', sent: 'Envoyé', delivered: 'Reçu', read: 'Lu', failed: "Échec de l'envoi", unknown: "Envoi non confirmé. Vérifiez avant d'envoyer à nouveau.",
    cardProblem: "Meta a refusé l'envoi : vérifiez la carte de paiement de votre compte WhatsApp Business.",
    voice: 'Note vocale', voiceFailed: "Note vocale : le texte n'a pas pu être extrait.",
    labels: { photo: 'Photo', video: 'Vidéo', document: 'Document', sticker: 'Sticker', location: 'Position', 'contact card': 'Contact', order: 'Commande', form: 'Formulaire', payment: 'Demande de paiement', catalogue: 'Catalogue', 'unsupported message': 'Message non pris en charge' },
    addPerson: 'Ajouter une personne', name: 'Nom', role: 'Rôle', createLink: "Créer le lien d'accès", copy: 'Copier', copied: 'Copié',
    inviteHelp: "Envoyez ce lien à cette personne uniquement. Il sert une seule fois et expire dans 3 jours.",
    roles: { owner: 'Propriétaire', manager: 'Responsable', agent: 'Agent' }, off: 'désactivé', pending: 'lien envoyé, pas encore utilisé', newLink: 'Nouveau lien', disable: 'Désactiver', enable: 'Réactiver',
    alert: (n) => `${n} client(s) à traiter`,
    errors: {
      export_empty: 'Aucun message pour cette période.', export_too_big: 'Trop de messages pour un seul fichier. Choisissez une période plus courte.', bad_period: 'La date de début doit être avant la date de fin.',
      bad_code: 'Code incorrect ou expiré. Après 5 essais, demandez un nouveau code.', bad_login: 'E-mail ou mot de passe incorrect.', bad_invite: 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.', bad_password: 'Le mot de passe doit avoir au moins 10 caractères.',
      number_off: 'Non envoyé : le numéro auquel ce client a écrit est désactivé. Contactez Tabitech.', no_payments: 'Réglez d’abord les paiements dans Automatisation, onglet Ventes.', assigned_elsewhere: 'Non envoyé : un collègue vient de prendre cette conversation. Appuyez encore sur Envoyer pour la reprendre.', file_type: 'Ce type de fichier ne peut pas être envoyé. Utilisez une photo, une vidéo MP4, un PDF ou un document Office.', file_too_large: 'Fichier trop lourd : 5 Mo maximum pour une photo, 16 Mo pour le reste.', name_taken: 'Ce nom existe déjà.', limit: 'Nombre maximum atteint.', not_found: 'Introuvable. Actualisez la page.',
      email_taken: 'Cet e-mail a déjà un accès.', forbidden: "Vous n'avez pas ce droit.", other: 'Une erreur est survenue. Réessayez.', rate: 'Trop de tentatives. Patientez quelques minutes.'
    }
  },
  en: {
    email: 'Email', password: 'Password', signIn: 'Sign in', signOut: 'Sign out', forgot: 'Forgot your password? Ask the account owner for a new link.', forgotLink: 'Forgot password?',
    forgotHelp: 'Enter your email. We will send you a 6-digit code.', sendCode: 'Send the code', backToLogin: 'Back to sign in', code: '6-digit code',
    codeSent: 'If this email has a login, a code is on its way. It works for 15 minutes. Check your spam folder too.',
    choosePassword: 'Welcome. Choose your password to open the inbox.', newPassword: 'New password (at least 10 characters)', savePassword: 'Save and open',
    needsNumber: 'Your WhatsApp number is not connected yet. Tap here to connect it.', connectWhatsApp: 'WhatsApp numbers', allNumbers: 'All numbers', viaNumber: (n) => `Through the number ${n}`, answersFrom: (n) => `Your reply goes out from the number ${n}.`,
    settings: 'Settings', mine: 'Mine', assignTo: 'Assigned to', nobody: 'Nobody', removed: 'Former member',
    info: (labels, notes) => `Labels (${labels}) and notes (${notes})`, addNote: 'Add note', notePlaceholder: 'Internal note, never sent to the customer', remove: 'Delete', noLabels: 'No labels yet. A manager can create them in Settings.',
    allLabels: 'All labels', labelsTitle: 'Labels', labelsHelp: 'To sort customers, for example "VIP" or "Call back". Deleting a label removes it from every customer.', color: 'Colour', add: 'Add',
    colors: { grey: 'Grey', green: 'Green', blue: 'Blue', amber: 'Orange', red: 'Red', violet: 'Violet' },
    quickTitle: 'Quick replies', quickHelp: 'In a conversation, type / and the shortcut to insert the reply.', shortcut: 'Shortcut (no spaces)', message: 'Message',
    exportOne: 'Export this conversation (Excel)', exportTitle: 'Export conversations', exportHelp: 'An Excel file with every message still kept (90 days). Internal notes and files are not in it. This file holds your customers\' data: keep it safe.', exportFrom: 'From (empty = the beginning)', exportTo: 'To (empty = today)', exportAll: 'Download the Excel file',
    attach: 'Attach a photo or document', sendForm: 'Send a form', fromAd: 'Came from the ad:', unnamedAd: '(no title)', sendMore: 'Send a form, the catalogue or a payment request', sendCatalogue: 'Send the catalogue', askPayment: 'Request a payment', amount: 'Amount (FCFA)', what: 'What for?', sendRequest: 'Send the request', removeFile: 'Remove', caption: 'Caption (optional)…', openFile: 'Open file', fileExpired: 'File deleted by WhatsApp: it was not opened within 7 days.', fileUnavailable: 'The file could not be opened. It may be too large (over 16 MB).',
    team: 'Team', all: 'All', needsPerson: 'Needs you', unread: 'Unread', search: 'Search a name or number', more: 'Show more',
    pickOne: 'Pick a conversation.', none: 'No conversations here.', send: 'Send', close: 'Close', offline: 'Connection lost. Trying again…',
    takeOver: 'Take over', handBack: 'Hand back to bot', botOn: 'The bot is answering this customer.', needsYou: 'This customer is waiting for a person. The bot is paused.',
    withStaff: 'The bot is paused.', withName: (n) => `${n} is handling this customer. The bot is paused.`,
    write: 'Write to the customer…', replyPauses: 'If you reply, the bot pauses for this customer.', handBackNote: "After you hand back, the bot answers the customer's next message.",
    until: (t) => `You can reply until ${t}.`, windowClosed: "WhatsApp no longer allows a reply: the customer's last message is over 24 hours old. You can reply as soon as they write again.",
    noNumber: "You can reply after this customer's next message.", older: 'Older messages',
    inbox: 'Inbox', automation: 'Automation', available: '● Available', away: '○ Away', availableHelp: 'While you are available, customers can be given to you automatically.', campaigns: 'Campaigns', campaign: 'Campaign', save: 'Save', consent: { opted_in: 'Accepts your offers.', opted_out: 'Refuses your offers.', unknown: 'Offers: never asked.' },
    consentYes: 'Customer accepts', consentNo: 'Customer refuses', consentHow: 'How did they say so? E.g. on the phone',
    bot: 'Bot', you: 'Staff', tagStaff: 'Staff', tagNeeds: 'Needs you', noName: 'Unnamed customer', noPhone: 'Number hidden by WhatsApp',
    sending: 'Sending…', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent', unknown: 'Not confirmed. Check before sending again.',
    cardProblem: 'Meta refused to send this: check the payment card on your WhatsApp Business account.',
    voice: 'Voice note', voiceFailed: 'Voice note could not be turned into text.',
    labels: { photo: 'Photo', video: 'Video', document: 'Document', sticker: 'Sticker', location: 'Location', 'contact card': 'Contact card', order: 'Order', form: 'Form', payment: 'Payment request', catalogue: 'Catalogue', 'unsupported message': 'Unsupported message' },
    addPerson: 'Add a person', name: 'Name', role: 'Role', createLink: 'Create access link', copy: 'Copy', copied: 'Copied',
    inviteHelp: 'Send this link to that person only. It works once and expires in 3 days.',
    roles: { owner: 'Owner', manager: 'Manager', agent: 'Agent' }, off: 'switched off', pending: 'link sent, not used yet', newLink: 'New link', disable: 'Switch off', enable: 'Switch on',
    alert: (n) => `${n} customer(s) need you`,
    errors: {
      export_empty: 'No messages in this period.', export_too_big: 'Too many messages for one file. Choose a shorter period.', bad_period: 'The start date must be before the end date.',
      bad_code: 'Wrong or expired code. After 5 tries, ask for a new code.', bad_login: 'Wrong email or password.', bad_invite: 'This link has expired or was already used. Ask for a new one.', bad_password: 'The password needs at least 10 characters.',
      number_off: 'Not sent: the number this customer wrote to is switched off. Contact Tabitech.', no_payments: 'First set up payments in Automation, Sales tab.', assigned_elsewhere: 'Not sent: a colleague has just taken this conversation. Press Send again to take it from them.', file_type: 'This type of file cannot be sent. Use a photo, an MP4 video, a PDF or an Office document.', file_too_large: 'File too large: 5 MB at most for a photo, 16 MB for anything else.', name_taken: 'This name already exists.', limit: 'You have reached the maximum number.', not_found: 'Not found. Reload the page.',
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
let setup = { team: [], labels: [], quick_replies: [], numbers: [] };
let filter = 'all';
let labelFilter = '';
let numberFilter = '';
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
  const raw = body instanceof Blob;
  const res = await fetch(`/api/inbox${path}`, {
    method,
    headers: { ...(method === 'GET' ? {} : { 'X-WA-Inbox': '1' }), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
    body: body && !raw ? JSON.stringify(body) : body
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
  $('note-form').elements.body.placeholder = t.notePlaceholder;
  $('note-form').elements.body.setAttribute('aria-label', t.notePlaceholder);
  $('consent-form').elements.detail.placeholder = t.consentHow;
  $('consent-form').elements.detail.setAttribute('aria-label', t.consentHow);
  $('attach').title = t.attach;
  $('send-form').title = t.sendMore;
  $('send-form').setAttribute('aria-label', t.sendMore);
  $('attach').setAttribute('aria-label', t.attach);
  $('label-color').replaceChildren(...Object.entries(t.colors).map(([value, name]) => new Option(name, value)));
  if (me) { renderAvailable(); mediaNodes.clear(); renderSetup(); renderList(); renderThread(); }
}
// Shown only when the business shares new chats among its staff.
let available = null;
async function loadAvailable() {
  const r = await api('GET', '/me/available').catch(() => null);
  available = r?.share_chats ? r.is_available : null;
  renderAvailable();
}
function renderAvailable() {
  $('available').hidden = available === null;
  $('available').textContent = available ? t.available : t.away;
  $('available').title = t.availableHelp;
  $('available').setAttribute('aria-pressed', String(available === true));
}
$('available').addEventListener('click', async () => {
  try { await api('POST', `/staff/${me.id}/available`, { on: !available }); available = !available; renderAvailable(); } catch (err) { onPollError(err); }
});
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
  $('notes').replaceChildren();
  mediaNodes.clear();
  setFile(null);
  labelFilter = numberFilter = '';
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
  $('open-staff').hidden = $('open-campaigns').hidden = $('open-automation').hidden = me.role === 'agent';
  $('export-one').hidden = me.role === 'agent';
  $('open-connect').hidden = me.role !== 'owner';
  $('needs-number').hidden = !me.needs_number;
  lastNeeds = null;
  await Promise.all([loadSetup(), loadAvailable()]);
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
  if (type === 'form') return String(text).replace(/^\[form\] /, `${t.labels.form} : `);
  const [, label, rest] = /^\[([a-z ]+)\]\s*([\s\S]*)$/.exec(text ?? '') ?? [];
  return Object.hasOwn(t.labels, label ?? '') ? [t.labels[label], rest].filter(Boolean).join(' : ') : text;
}

const listPath = (before) => `/conversations?filter=${filter}&q=${encodeURIComponent(search)}${labelFilter ? `&label=${labelFilter}` : ''}${numberFilter ? `&number=${encodeURIComponent(numberFilter)}` : ''}${before ? `&before=${encodeURIComponent(before)}` : ''}`;

/** First letter of the customer's name; "#" when only a number is known. */
function avatar(name) {
  const node = el('span', 'avatar', /\p{L}/u.exec(name ?? '')?.[0].toUpperCase() ?? '#');
  node.setAttribute('aria-hidden', 'true');
  return node;
}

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
      avatar(c.profile_name),
      el('span', 'name', c.profile_name || (c.wa_id ? `+${c.wa_id}` : t.noName)),
      el('time', '', isToday(c.last_message_at) ? time(c.last_message_at) : fmt(c.last_message_at, { day: 'numeric', month: 'short' })),
      el('span', 'preview', from + (messageText(c.last_type, c.preview) ?? ''))
    );
    if (c.needs_person) button.append(el('span', 'tag alert', t.tagNeeds));
    else if (c.with_staff) button.append(el('span', 'tag', c.taken_over_by || t.tagStaff));
    const labels = labelsOf(c);
    const via = numberOf(c.number_id);
    if (labels.length || via) {
      const chips = el('span', 'chips');
      if (via) chips.append(el('span', 'chip number', via));
      chips.append(...labels.map((l) => el('span', `chip ${l.color}`, l.name)));
      button.append(chips);
    }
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
  const wanted = listPath();
  const data = await api('GET', wanted);
  if (wanted !== listPath() || !me) return;
  firstPage = data.conversations;
  if (!extraPages.length) nextCursor = data.next;
  $('count-needs').textContent = data.counts.needs_person || '';
  $('count-mine').textContent = data.counts.mine || '';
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
  const wanted = listPath();
  try {
    const data = await api('GET', listPath(nextCursor));
    if (wanted === listPath()) {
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
    setFile(null);
    $('messages').replaceChildren();
    mediaNodes.clear();
    $('info').open = false;
    $('note-form').reset();
    renderQuick();
  }
  $('app').classList.add('reading');
  renderList();
  renderThread();
  loadSetup().catch(() => {}); // colleagues may have added labels or quick replies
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
  if (m.file === 'ready') node.append(mediaNode(m));
  node.append(el('p', '', m.transcription_failed ? t.voiceFailed : messageText(m.type, m.text)));
  if (m.file === 'expired' && m.type !== 'audio') node.append(el('small', '', t.fileExpired));
  const who = m.sender === 'bot' ? t.bot : m.sender === 'campaign' ? t.campaign : m.sender === 'staff' ? m.staff_name || t.you : m.type === 'audio' ? t.voice : null;
  const bad = m.delivery_status === 'failed' || m.delivery_status === 'unknown';
  node.append(el('small', bad ? 'error' : '', [who, time(m.created_at), m.sender === 'customer' ? null : t[m.delivery_status]].filter(Boolean).join(' · ')));
  // 131042 = Meta could not charge the client's card: something only they can fix, so say it plainly.
  if (m.delivery_status === 'failed' && /\b131042\b/.test(m.delivery_error ?? '')) node.append(el('small', 'error', t.cardProblem));
  return node;
}

// Photos and players are kept and reused when the thread is drawn again, so they load once and keep playing.
const mediaNodes = new Map();
function mediaNode(m) {
  if (mediaNodes.has(m.id)) return mediaNodes.get(m.id);
  const src = `/api/inbox/messages/${m.id}/file`;
  const kind = /^(image|audio|video)\//.exec(m.mime_type ?? '')?.[1];
  const link = () => {
    const a = el('a', '', t.openFile);
    a.href = src;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
  };
  const box = el('div');
  if (kind) {
    const media = el(kind === 'image' ? 'img' : kind);
    if (kind === 'image') { media.alt = t.labels.photo; media.loading = 'lazy'; } else { media.controls = true; media.preload = 'none'; }
    media.addEventListener('error', () => box.replaceChildren(el('small', 'error', t.fileUnavailable)));
    if (kind === 'image') media.addEventListener('load', () => { const all = $('messages'); if (all.scrollHeight - all.scrollTop - all.clientHeight < media.height + 80) all.scrollTop = all.scrollHeight; });
    media.src = src;
    if (kind === 'image') { const a = link(); a.replaceChildren(media); box.append(a); } else box.append(media);
  } else box.append(link());
  mediaNodes.set(m.id, box);
  return box;
}

// ---------------------------------------------------------------- labels, notes, assignment
/** Name of the client's number, or '' when there is nothing to tell apart: a single number, or an old message. */
function numberOf(id) {
  const n = setup.numbers.length > 1 && setup.numbers.find((x) => x.phone_number_id === id);
  return n ? n.label || n.display_phone_number : '';
}
const labelsOf = (c) => setup.labels.filter((l) => c.label_ids.includes(l.id));

async function loadSetup() {
  setup = await api('GET', '/setup');
  renderSetup();
}
function renderSetup() {
  if (!setup.labels.some((l) => l.id === labelFilter)) labelFilter = '';
  $('label-filter').hidden = !setup.labels.length;
  $('label-filter').setAttribute('aria-label', t.labelsTitle);
  $('label-filter').replaceChildren(new Option(t.allLabels, ''), ...setup.labels.map((l) => new Option(l.name, l.id)));
  $('label-filter').value = labelFilter;
  if (!setup.numbers.some((n) => n.phone_number_id === numberFilter)) numberFilter = '';
  $('number-filter').hidden = setup.numbers.length < 2;
  $('number-filter').setAttribute('aria-label', t.connectWhatsApp);
  $('number-filter').replaceChildren(new Option(t.allNumbers, ''), ...setup.numbers.map((n) => new Option([n.label, n.display_phone_number].filter(Boolean).join(' · '), n.phone_number_id)));
  $('number-filter').value = numberFilter;
}
$('number-filter').addEventListener('change', () => { numberFilter = $('number-filter').value; reloadList(); });
$('label-filter').addEventListener('change', () => { labelFilter = $('label-filter').value; reloadList(); });

/** Runs a change on the open conversation, then shows its new state. */
async function change(fn) {
  $('composer-error').textContent = '';
  try { await fn(openId); await Promise.all([loadThread(), loadList()]); } catch (err) {
    if (err.code && t.errors[err.code]) $('composer-error').textContent = errorText(err); else onPollError(err);
  }
}

let infoKey = '';
function renderAd(ad) {
  $('from-ad').hidden = !ad;
  if (!ad) return;
  const name = ad.headline || t.unnamedAd;
  const link = ad.url ? Object.assign(el('a', '', name), { href: ad.url, target: '_blank', rel: 'noopener noreferrer' }) : name;
  $('from-ad').replaceChildren(`${t.fromAd} `, link);
}
function renderInfo(c) {
  $('assign-box').hidden = !c.with_staff;
  const key = JSON.stringify([lang, c.id, c.assigned_to, c.label_ids, c.marketing_status, c.fields, thread.notes, setup]);
  if (key === infoKey) return; // leave an open list or a half-written note alone
  infoKey = key;
  const people = setup.team.map((p) => new Option(p.display_name, p.id));
  if (c.assigned_to && !setup.team.some((p) => p.id === c.assigned_to)) people.push(new Option(c.taken_over_by ?? t.removed, c.assigned_to));
  $('assign').replaceChildren(new Option(t.nobody, ''), ...people);
  $('assign').value = c.assigned_to ?? '';
  $('info-summary').textContent = t.info(labelsOf(c).length, thread.notes.length);
  $('label-picker').replaceChildren(...setup.labels.map((l) => {
    const on = c.label_ids.includes(l.id);
    const button = el('button', `chip ${l.color}`, l.name);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(on));
    button.addEventListener('click', () => change((id) => api('POST', `/conversations/${id}/labels`, { label_id: l.id, on: !on })));
    return button;
  }));
  const yes = c.marketing_status === 'opted_in';
  $('consent').textContent = t.consent[c.marketing_status];
  $('consent-change').textContent = yes ? t.consentNo : t.consentYes;
  $('consent-form').hidden = true;
  // What the customer answered to the chatbot's questions, and columns of an imported list.
  $('fields').replaceChildren(...Object.entries(c.fields).flatMap(([name, value]) => [el('dt', '', name), el('dd', '', String(value))]));
  if (!setup.labels.length) $('label-picker').append(el('span', 'hint', t.noLabels));
  $('notes').replaceChildren(...thread.notes.map((n) => {
    const li = el('li', '', n.body);
    const meta = el('small', '', `\n${n.author ?? t.removed} · ${fmt(n.created_at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
    li.append(meta);
    if (n.author_id === me.id || me.role !== 'agent') {
      const button = el('button', 'link', t.remove);
      button.type = 'button';
      button.addEventListener('click', () => change(() => api('DELETE', `/notes/${n.id}`)));
      li.append(button);
    }
    return li;
  }));
}
// Refusing takes one press; accepting needs a word on how the customer said so, kept as proof.
const setConsent = (status, detail) => change((id) => api('POST', `/contacts/${id}/consent`, { status, detail }));
$('consent-change').addEventListener('click', () => {
  if (thread.conversation.marketing_status === 'opted_in') { setConsent('opted_out'); return; }
  $('consent-form').hidden = false;
  $('consent-form').elements.detail.focus();
});
$('consent-form').addEventListener('submit', (event) => {
  event.preventDefault();
  setConsent('opted_in', event.target.elements.detail.value);
  event.target.reset();
});
$('assign').addEventListener('change', () => change((id) => api('POST', `/conversations/${id}/assign`, { user_id: $('assign').value || null })));
$('note-form').addEventListener('submit', (event) => {
  event.preventDefault();
  change(async (id) => {
    await api('POST', `/conversations/${id}/notes`, { body: event.target.elements.body.value });
    event.target.reset();
  });
});

// ---------------------------------------------------------------- export
/** Saves conversations as an Excel file. Read whole first, so a broken download is an error, not half a file. */
async function exportChats(params, name) {
  const res = await fetch(`/api/inbox/export?${new URLSearchParams(params)}`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (data.error === 'signed_out') showLogin();
    throw new ApiError(res.status === 429 ? 'rate' : data.error, res.status);
  }
  const a = el('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = `${name}-${new Intl.DateTimeFormat('sv-SE').format(new Date())}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
$('export-one').addEventListener('click', async () => {
  const c = thread.conversation;
  $('export-one').disabled = true;
  $('composer-error').textContent = '';
  try { await exportChats({ contact: c.id }, `conversation-${c.wa_id ?? 'client'}`); } catch (err) { $('composer-error').textContent = errorText(err); }
  $('export-one').disabled = false;
});
$('export-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  const { from, to } = Object.fromEntries(new FormData(event.target));
  $('staff-error').textContent = '';
  if (from && to && from > to) { $('staff-error').textContent = t.errors.bad_period; return; }
  button.disabled = true;
  try { await exportChats({ from, to }, 'conversations'); } catch (err) { $('staff-error').textContent = errorText(err); }
  button.disabled = false;
});

let renderedKey = '';
function renderThread(toEnd = false) {
  $('empty').hidden = Boolean(openId);
  $('thread').hidden = !thread;
  if (!thread) { renderedKey = ''; return; }
  const c = thread.conversation;
  $('who-name').textContent = c.profile_name || t.noName;
  $('who-phone').textContent = c.wa_id ? `+${c.wa_id}` : t.noPhone;
  renderInfo(c);
  renderAd(c.ad);
  const waiting = c.with_staff && !c.taken_over_by;
  $('state').textContent = !c.with_staff ? t.botOn : waiting ? t.needsYou : t.withName(c.taken_over_by);
  $('state').classList.toggle('alert', waiting);
  $('toggle').textContent = c.with_staff ? t.handBack : t.takeOver;
  $('toggle').title = c.with_staff ? t.handBackNote : '';
  const blocked = !c.has_number || !c.can_reply;
  $('text').disabled = blocked;
  $('attach').disabled = blocked || busySending;
  $('send-form').hidden = !(setup.forms?.length || setup.catalogue || setup.payments);
  $('send-form').disabled = blocked || busySending;
  $('text').placeholder = attachedFile ? t.caption : t.write;
  $('composer').querySelector('.primary').disabled = blocked || busySending;
  $('composer-note').textContent = !c.can_reply ? t.windowClosed : !c.has_number ? t.noNumber
    : [numberOf(c.number_id) && t.answersFrom(numberOf(c.number_id)), c.with_staff ? null : t.replyPauses, t.until(fmt(c.window_ends_at, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))].filter(Boolean).join(' ');

  const all = [...older, ...thread.messages];
  const key = JSON.stringify([lang, openId, olderMore, all, setup.numbers]);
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
  let lastNumber = '';
  for (const m of all) {
    const d = day(m.created_at);
    if (d !== lastDay) nodes.push(el('div', 'day', d));
    lastDay = d;
    // Said once, then again each time the conversation moves to another of the client's numbers.
    const via = numberOf(m.number_id);
    if (via && via !== lastNumber) nodes.push(el('div', 'day', t.viaNumber(via)));
    lastNumber = via || lastNumber;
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

// ---------------------------------------------------------------- quick replies and files
let quickIndex = 0;
const quickMatches = () => {
  const typed = /^\/(\S*)$/.exec($('text').value)?.[1]?.toLowerCase();
  return typed == null ? [] : setup.quick_replies.filter((q) => q.shortcut.startsWith(typed)).slice(0, 8);
};
function pickQuick(q) {
  $('text').value = q.body;
  renderQuick();
  $('text').focus();
}
function renderQuick() {
  $('quick').dataset.kind = 'replies';
  const matches = quickMatches();
  quickIndex = Math.min(quickIndex, Math.max(matches.length - 1, 0));
  $('quick').hidden = !matches.length;
  $('quick').replaceChildren(...matches.map((q, i) => {
    const button = el('button', '', `/${q.shortcut}  ${q.body}`);
    button.type = 'button';
    button.setAttribute('aria-selected', String(i === quickIndex));
    button.addEventListener('click', () => pickQuick(q));
    const li = el('li');
    li.append(button);
    return li;
  }));
}
/** Arrow keys, Enter, Tab and Escape while the list of quick replies is open. Returns true when the key was used. */
function quickKey(event) {
  const matches = quickMatches();
  if (event.isComposing || !matches.length) return false;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') quickIndex = (quickIndex + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
  else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pickQuick(matches[quickIndex]); return true; }
  else if (event.key === 'Escape') { $('quick').hidden = true; return true; }
  else return false;
  event.preventDefault();
  renderQuick();
  return true;
}
$('text').addEventListener('input', () => { quickIndex = 0; renderQuick(); });

/** What can be sent besides text opens where quick replies do; pressing a form or the catalogue sends it at once. */
$('send-form').addEventListener('click', () => {
  if (!$('quick').hidden && $('quick').dataset.kind === 'send') { renderQuick(); return; }
  $('quick').dataset.kind = 'send';
  $('quick').hidden = false;
  const item = (label, onClick) => {
    const button = el('button', '', label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    const li = el('li');
    li.append(button);
    return li;
  };
  $('quick').replaceChildren(
    ...(setup.forms ?? []).map((f) => item(`${t.sendForm} : ${f.name}`, () => sendFromList('form', { form_id: f.id }))),
    ...(setup.catalogue ? [item(t.sendCatalogue, () => sendFromList('catalogue', {}))] : []),
    ...(setup.payments ? [item(t.askPayment, (event) => askPayment(event.target.parentElement))] : [])
  );
});
function askPayment(li) {
  const form = el('form', 'pay-request');
  const field = (label, attributes) => {
    const input = Object.assign(el('input'), { required: true, ...attributes });
    const node = el('label');
    node.append(el('span', '', label), input);
    form.append(node);
    return input;
  };
  const amount = field(t.amount, { type: 'number', min: 100, max: 5_000_000, step: 1 });
  const what = field(t.what, { type: 'text', maxLength: 200 });
  form.append(Object.assign(el('button', 'primary', t.sendRequest), { type: 'submit' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendFromList('payment', { amount: Number(amount.value), description: what.value.trim() });
  });
  li.replaceChildren(form);
  amount.focus();
}
// The same reference is used when the same thing is sent again after a lost answer, so it cannot go twice.
let listRef = null;
async function sendFromList(path, body) {
  const id = openId;
  if (busySending) return;
  const what = JSON.stringify([id, path, body]);
  if (listRef?.what !== what) listRef = { what, ref: crypto.randomUUID() };
  busySending = true;
  $('composer-error').textContent = '';
  renderQuick();
  renderThread();
  try {
    await api('POST', `/conversations/${id}/${path}`, { ...body, client_ref: listRef.ref, seen_assignee: thread.conversation.assigned_to });
    listRef = null;
    await loadThread(true);
    await loadList();
  } catch (err) {
    if (id === openId) await loadThread().catch(() => {});
    if (id === openId && err.code && t.errors[err.code]) $('composer-error').textContent = errorText(err);
    else if (!(err.status >= 400 && err.status < 500)) onPollError(err);
  }
  busySending = false;
  renderThread();
}

let attachedFile = null;
function setFile(file) {
  attachedFile = file;
  $('file').value = '';
  $('attached').hidden = !file;
  $('attached-name').textContent = file?.name ?? '';
  if (thread) renderThread();
}
/** Phone photos are often over WhatsApp's 5 MB: they are made smaller here, which also saves the sender's data. */
async function shrinkPhoto(file) {
  if (!file.type.startsWith('image/') || (file.size < 1024 * 1024 && /^image\/(jpeg|png)$/.test(file.type))) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = el('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // a see-through PNG would turn black as a JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
    return blob ? new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch { return file; } // the server says what is wrong with it
}
$('attach').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const id = openId;
  const [file] = $('file').files;
  $('composer-error').textContent = '';
  if (!file) return;
  const ready = await shrinkPhoto(file);
  if (id !== openId) return;
  if (ready.size > 16 * 1024 * 1024) { setFile(null); $('composer-error').textContent = t.errors.file_too_large; return; }
  setFile(ready);
  $('text').focus();
});
$('detach').addEventListener('click', () => setFile(null));

let busySending = false;
$('composer').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('text').value.trim();
  const id = openId;
  const file = attachedFile;
  if (!(text || file) || busySending) return;
  if (sendingRef?.id !== id || sendingRef?.text !== text || sendingRef?.file !== file) sendingRef = { id, text, file, ref: crypto.randomUUID() };
  const seen = thread.conversation.assigned_to;
  busySending = true;
  $('composer-error').textContent = '';
  renderThread();
  try {
    if (file) {
      const about = JSON.stringify({ file_name: file.name, caption: text, client_ref: sendingRef.ref, seen_assignee: seen });
      await api('POST', `/conversations/${id}/files`, new Blob([about, '\n', file], { type: 'application/octet-stream' }));
    } else {
      await api('POST', `/conversations/${id}/messages`, { text, client_ref: sendingRef.ref, seen_assignee: seen });
    }
    sendingRef = null;
    if (id === openId) { $('text').value = ''; setFile(null); }
    await loadThread(true);
    await loadList();
  } catch (err) {
    if (id === openId) await loadThread().catch(() => {});
    if (id === openId && err.code && t.errors[err.code]) $('composer-error').textContent = errorText(err);
    else if (!(err.status >= 400 && err.status < 500)) onPollError(err);
  }
  busySending = false;
  renderThread();
  if (id === openId && !$('text').disabled) $('text').focus();
});
$('text').addEventListener('keydown', (event) => {
  if (!$('quick').hidden && quickKey(event)) return;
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
  try { await fn(); await loadSetup(); await loadStaff(); renderManage(); renderThread(); renderList(); } catch (err) { $('staff-error').textContent = errorText(err); }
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
/** Labels and quick replies in the settings window. */
function renderManage() {
  const row = (node, path) => {
    const li = el('li');
    const button = el('button', 'link', t.remove);
    button.type = 'button';
    button.addEventListener('click', () => staffAction(() => api('DELETE', path)));
    li.append(node, button);
    return li;
  };
  $('label-list').replaceChildren(...setup.labels.map((l) => {
    const info = el('div');
    info.append(el('span', `chip ${l.color}`, l.name));
    return row(info, `/labels/${l.id}`);
  }));
  $('quick-list').replaceChildren(...setup.quick_replies.map((q) => {
    const info = el('div', '', `/${q.shortcut}`);
    info.append(el('small', '', q.body));
    return row(info, `/quick-replies/${q.id}`);
  }));
}
for (const [form, path] of [['label-form', '/labels'], ['quick-form', '/quick-replies']]) {
  $(form).addEventListener('submit', (event) => {
    event.preventDefault();
    staffAction(async () => { await api('POST', path, Object.fromEntries(new FormData(event.target))); event.target.reset(); });
  });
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
const linkedChat = /^#chat=([0-9a-f-]{36})$/.exec(location.hash)?.[1] ?? null; // from the Sales tab
if (location.hash) history.replaceState(null, '', location.pathname); // keep the link out of history and screenshots
applyLanguage();
if (inviteToken) showLogin();
else start().then(() => linkedChat && openThread(linkedChat)).catch((err) => { showLogin(); if (err.code !== 'signed_out') $('auth-error').textContent = errorText(err); });
