// Campaigns, contacts and templates for owners and managers. Uses the inbox session (HttpOnly cookie, never read here).
// Names and messages come from customers and files, so they are only ever set with textContent.
const T = {
  fr: {
    inbox: 'Messagerie', campaigns: 'Campagnes', contacts: 'Contacts', templates: 'Modèles', close: 'Fermer', more: 'Afficher plus',
    newCampaign: 'Nouvelle campagne', campaignName: 'Nom de la campagne (pour vous)', template: 'Modèle approuvé par WhatsApp', choose: 'Choisir…',
    noTemplate: "Aucun modèle utilisable. Créez-en un dans l'onglet Modèles ; WhatsApp l'approuve en général en moins de 24 heures.",
    fromNumber: "Numéro d'envoi", audience: 'Destinataires', audienceHelp: 'Seuls les clients qui ont accepté vos offres reçoivent la campagne.',
    include: 'Seulement avec une de ces étiquettes (aucune = tous) :', exclude: 'Sauf ceux qui ont :', when: 'Date et heure (vide = maintenant)',
    hours: (a, b) => `Les messages partent entre ${a} h et ${b} h, heure du Cameroun. Le reste attend le lendemain.`,
    check: 'Vérifier', people: (n) => `${n} destinataire(s)`, cost: (x) => ` · environ ${x} FCFA, prélevés par Meta sur votre carte`, costMeta: ' · Meta facture chaque message sur votre carte',
    testNumber: "D'abord un essai sur votre téléphone", sendTest: "Envoyer l'essai", testSent: 'Essai envoyé. Regardez votre téléphone.',
    launchNow: (n) => `Envoyer à ${n} client(s)`, launchAt: (n, d) => `Programmer pour ${n} client(s), le ${d}`, launched: 'Campagne enregistrée.',
    variable: (p) => `Champ {{${p}}}`, source: { name: 'Nom du client', text: 'Même texte pour tous', field: (f) => `Colonne « ${f} »` }, fallback: 'Texte, ou valeur si le client n’en a pas',
    status: { scheduled: 'Programmée', running: 'En cours', paused: 'En pause', done: 'Terminée', canceled: 'Arrêtée' },
    pause: 'Mettre en pause', resume: 'Reprendre', cancel: 'Arrêter définitivement', sure: 'Appuyer encore pour confirmer',
    reason: {
      staff: 'Mise en pause par votre équipe.', card: 'Meta ne peut pas débiter votre carte. Vérifiez-la dans WhatsApp Manager, puis reprenez : les personnes concernées recevront le message.',
      template: 'WhatsApp a suspendu ou refusé ce modèle. Vérifiez-le dans l’onglet Modèles.', restricted: "WhatsApp a limité votre compte, souvent à cause de signalements. Attendez et vérifiez WhatsApp Manager avant de reprendre.",
      access: "L'accès à votre compte WhatsApp ne fonctionne plus. Contactez Tabitech."
    },
    counts: { waiting: 'en attente', sent: 'envoyés', delivered: 'reçus', read: 'lus', failed: 'échecs', unknown: 'non confirmés', skipped: 'non envoyés (sans accord)' },
    capped: (n) => `${n} échec(s) : la personne avait déjà reçu beaucoup d'offres d'autres entreprises. WhatsApp ne facture pas ces messages.`,
    limit: (n) => `Limite WhatsApp : ${n} personnes par 24 heures.`, none: 'Rien ici pour le moment.',
    contactCounts: (c) => `${c.all} contact(s), dont ${c.opted_in} acceptent vos offres et ${c.opted_out} les refusent.`,
    importTitle: 'Importer une liste', importHelp: 'Fichier CSV (depuis Excel : Enregistrer sous > CSV), 5 000 lignes au maximum. Une colonne « Téléphone » est obligatoire, « Nom » est utile ; les autres colonnes peuvent servir dans vos messages.',
    file: 'Fichier', consentHow: 'Comment ces personnes ont-elles accepté de recevoir vos offres ?', consentPlaceholder: 'Ex. : formulaire signé en boutique, novembre 2026',
    consentConfirm: 'Je confirme que toutes ces personnes ont accepté de recevoir des offres sur WhatsApp.', importLabel: 'Ajouter une étiquette (facultatif)', noLabel: 'Aucune', import: 'Importer',
    imported: (r) => `${r.added} ajouté(s), ${r.updated} déjà connu(s), ${r.invalid} numéro(s) incorrect(s), ${r.duplicates} doublon(s).${r.opted_out ? ` ${r.opted_out} avaient refusé vos offres et restent exclus.` : ''}`,
    search: 'Rechercher un nom ou un numéro', consent: { '': 'Tous', opted_in: 'Accepte les offres', opted_out: 'Refuse les offres', unknown: 'Jamais demandé' }, noName: 'Sans nom', noPhone: 'Numéro masqué par WhatsApp',
    newTemplate: 'Créer un modèle', templateHelp: "WhatsApp vérifie chaque modèle avant son premier envoi. Évitez les liens raccourcis et les promesses vagues.", templateName: 'Nom du modèle', language: 'Langue du message',
    category: 'Type', categories: { MARKETING: 'Offre, promotion, nouveauté', UTILITY: 'Information sur une commande ou un service en cours' }, body: 'Message', addVariable: 'Insérer un champ à remplir',
    example: (p) => `Exemple pour {{${p}}} (demandé par WhatsApp)`, footer: 'Bas de message (facultatif)', stopButton: 'Un bouton « Stop offres » est ajouté aux offres : un client qui appuie dessus ne reçoit plus de campagne.',
    submitTemplate: 'Envoyer à WhatsApp pour approbation', submitted: "Modèle envoyé à WhatsApp. Actualisez plus tard pour voir la réponse.", refresh: 'Actualiser', remove: 'Supprimer', removed: 'Modèle supprimé.',
    templateStatus: { APPROVED: 'Approuvé', PENDING: 'En vérification', REJECTED: 'Refusé', PAUSED: 'Suspendu', DISABLED: 'Désactivé' }, unsupported: 'Ne peut pas servir ici : image, lien variable ou bouton spécial.',
    blocked: {
      no_account: "Les campagnes demandent votre propre compte WhatsApp Business avec une carte bancaire. Contactez Tabitech pour l'installer.",
      plan: 'Les campagnes ne sont pas incluses dans votre formule. Contactez Tabitech pour changer de formule.', unpaid: 'Votre abonnement est en attente de paiement. Les campagnes reprendront après le paiement.'
    },
    errors: {
      forbidden: "Vous n'avez pas ce droit.", rate: 'Trop de demandes. Patientez un peu.', not_found: 'Introuvable. Actualisez la page.', template_not_ready: "Ce modèle n'est pas utilisable pour le moment.", missing_values: 'Remplissez le texte de chaque champ.',
      no_people: "Personne ne correspond : aucun de ces clients n'a accepté vos offres.", bad_phone: 'Numéro incorrect. Exemple : 675 61 18 46 ou +33 6 12 34 56 78.', campaign_state: 'Cette campagne a changé entre-temps.',
      import_empty: 'Le fichier est vide.', import_no_phone_column: 'Aucune colonne de téléphone trouvée. Nommez-la « Téléphone ».', import_too_many: 'Plus de 5 000 lignes : divisez le fichier.',
      bad_template: 'WhatsApp refuserait ce modèle. Vérifiez : un exemple pour chaque champ, champs numérotés à partir de 1, et pas de champ tout au début ou à la fin.',
      meta: 'WhatsApp a refusé la demande ou ne répond pas.', network: 'Connexion perdue. Vérifiez la liste avant de recommencer.', other: 'Une erreur est survenue. Réessayez.'
    }
  },
  en: {
    inbox: 'Inbox', campaigns: 'Campaigns', contacts: 'Contacts', templates: 'Templates', close: 'Close', more: 'Show more',
    newCampaign: 'New campaign', campaignName: 'Campaign name (for you)', template: 'Template approved by WhatsApp', choose: 'Choose…',
    noTemplate: 'No usable template. Create one in the Templates tab; WhatsApp usually approves it within 24 hours.',
    fromNumber: 'Send from', audience: 'Who gets it', audienceHelp: 'Only customers who agreed to your offers receive a campaign.',
    include: 'Only with one of these labels (none = everyone):', exclude: 'Except those with:', when: 'Date and time (empty = now)',
    hours: (a, b) => `Messages go out between ${a}:00 and ${b}:00, Cameroon time. The rest waits for the next day.`,
    check: 'Check', people: (n) => `${n} recipient(s)`, cost: (x) => ` · about ${x} FCFA, charged by Meta to your card`, costMeta: ' · Meta charges your card for each message',
    testNumber: 'First, a test on your own phone', sendTest: 'Send test', testSent: 'Test sent. Look at your phone.',
    launchNow: (n) => `Send to ${n} customer(s)`, launchAt: (n, d) => `Schedule for ${n} customer(s), ${d}`, launched: 'Campaign saved.',
    variable: (p) => `Field {{${p}}}`, source: { name: "Customer's name", text: 'Same text for everyone', field: (f) => `Column "${f}"` }, fallback: 'Text, or value if the customer has none',
    status: { scheduled: 'Scheduled', running: 'Sending', paused: 'Paused', done: 'Finished', canceled: 'Stopped' },
    pause: 'Pause', resume: 'Resume', cancel: 'Stop for good', sure: 'Press again to confirm',
    reason: {
      staff: 'Paused by your team.', card: 'Meta cannot charge your card. Check it in WhatsApp Manager, then resume: the people affected will get the message.',
      template: 'WhatsApp paused or refused this template. Check it in the Templates tab.', restricted: 'WhatsApp has limited your account, often because of reports. Wait and check WhatsApp Manager before resuming.',
      access: 'Access to your WhatsApp account no longer works. Contact Tabitech.'
    },
    counts: { waiting: 'waiting', sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed', unknown: 'not confirmed', skipped: 'not sent (no consent)' },
    capped: (n) => `${n} failure(s): the person had already received many offers from other businesses. WhatsApp does not charge for these.`,
    limit: (n) => `WhatsApp limit: ${n} people per 24 hours.`, none: 'Nothing here yet.',
    contactCounts: (c) => `${c.all} contact(s): ${c.opted_in} accept your offers, ${c.opted_out} refuse them.`,
    importTitle: 'Import a list', importHelp: 'CSV file (from Excel: Save as > CSV), 5,000 rows at most. A "Phone" column is required and "Name" helps; other columns can be used in your messages.',
    file: 'File', consentHow: 'How did these people agree to receive your offers?', consentPlaceholder: 'E.g. form signed in the shop, November 2026',
    consentConfirm: 'I confirm that all these people agreed to receive offers on WhatsApp.', importLabel: 'Add a label (optional)', noLabel: 'None', import: 'Import',
    imported: (r) => `${r.added} added, ${r.updated} already known, ${r.invalid} wrong number(s), ${r.duplicates} duplicate(s).${r.opted_out ? ` ${r.opted_out} had refused your offers and stay excluded.` : ''}`,
    search: 'Search a name or number', consent: { '': 'Everyone', opted_in: 'Accepts offers', opted_out: 'Refuses offers', unknown: 'Never asked' }, noName: 'No name', noPhone: 'Number hidden by WhatsApp',
    newTemplate: 'Create a template', templateHelp: 'WhatsApp checks every template before its first use. Avoid shortened links and vague promises.', templateName: 'Template name', language: 'Message language',
    category: 'Type', categories: { MARKETING: 'Offer, promotion, news', UTILITY: 'Information about an order or a current service' }, body: 'Message', addVariable: 'Insert a field to fill in',
    example: (p) => `Example for {{${p}}} (WhatsApp asks for it)`, footer: 'Footer (optional)', stopButton: 'Offers get a "Stop offers" button: a customer who taps it receives no more campaigns.',
    submitTemplate: 'Send to WhatsApp for approval', submitted: 'Template sent to WhatsApp. Refresh later to see the answer.', refresh: 'Refresh', remove: 'Delete', removed: 'Template deleted.',
    templateStatus: { APPROVED: 'Approved', PENDING: 'Being checked', REJECTED: 'Refused', PAUSED: 'Paused', DISABLED: 'Disabled' }, unsupported: 'Cannot be used here: picture, variable link or special button.',
    blocked: {
      no_account: 'Campaigns need your own WhatsApp Business account with a bank card. Contact Tabitech to set it up.',
      plan: 'Campaigns are not part of your plan. Contact Tabitech to change plan.', unpaid: 'Your subscription is waiting for payment. Campaigns continue once it is paid.'
    },
    errors: {
      forbidden: 'You are not allowed to do that.', rate: 'Too many requests. Wait a moment.', not_found: 'Not found. Reload the page.', template_not_ready: 'This template cannot be used right now.', missing_values: 'Fill in the text of every field.',
      no_people: 'Nobody matches: none of these customers agreed to your offers.', bad_phone: 'Wrong number. Example: 675 61 18 46 or +33 6 12 34 56 78.', campaign_state: 'This campaign has changed in the meantime.',
      import_empty: 'The file is empty.', import_no_phone_column: 'No phone column found. Name it "Phone".', import_too_many: 'More than 5,000 rows: split the file.',
      bad_template: 'WhatsApp would refuse this template. Check: an example for each field, fields numbered from 1, and no field at the very start or end.',
      meta: 'WhatsApp refused the request or is not answering.', network: 'Connection lost. Check the list before trying again.', other: 'Something went wrong. Please try again.'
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

let lang = 'fr';
let t = T.fr;
let tab = 'campaigns';
let labels = [];
let data = { campaigns: [], numbers: [], fields: [], hours: [8, 20], blocked: null, price_xaf: null };
let templates = null;
let contacts = [];
let counts = null;
let nextContact = null;
let checked = null;   // { body, people }: what "Check" showed; any change to the form clears it

class ApiError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail; }
}
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/inbox${path}`, {
      method, headers: { ...(method === 'GET' ? {} : { 'X-WA-Inbox': '1' }), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch { throw new ApiError('network'); }
  const answer = await res.json().catch(() => ({}));
  if (res.status === 401) { location.assign('/inbox'); throw new ApiError('other'); }
  if (!res.ok) throw new ApiError(res.status === 429 ? 'rate' : answer.reason ?? answer.error, answer.detail);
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

const number = (n) => new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-FR').format(n);
const when = (d) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const options = (select, list) => {
  const value = select.value;
  select.replaceChildren(...list.map(([v, name]) => new Option(name, v)));
  if (list.some(([v]) => v === value)) select.value = value;
};

// ---------------------------------------------------------------- language and tabs
function applyLanguage() {
  t = T[lang];
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t[node.dataset.t];
  $('lang').textContent = lang === 'fr' ? 'English' : 'Français';
  $('search').placeholder = t.search;
  $('search').setAttribute('aria-label', t.search);
  $('consent-filter').setAttribute('aria-label', t.consent.opted_in);
  $('import-form').elements.consent.placeholder = t.consentPlaceholder;
  options($('consent-filter'), Object.entries(t.consent));
  options($('template-form').elements.category, Object.entries(t.categories));
  options($('import-form').elements.label_id, [['', t.noLabel], ...labels.map((l) => [l.id, l.name])]);
  show(null);
  $('done').textContent = '';
  renderCampaigns();
  renderForm();
  renderContacts();
  renderTemplates();
  renderExamples();
}
$('lang').addEventListener('click', () => {
  lang = lang === 'fr' ? 'en' : 'fr';
  applyLanguage();
  api('POST', '/me/language', { language: lang }).catch(() => {});
});
for (const node of $('tabs').querySelectorAll('button')) {
  node.addEventListener('click', () => {
    tab = node.dataset.tab;
    for (const b of $('tabs').querySelectorAll('button')) { b.setAttribute('aria-pressed', String(b === node)); $(b.dataset.tab).hidden = b !== node; }
    show(null);
    $('done').textContent = '';
    load();
  });
}
function load() {
  const job = { campaigns: loadCampaigns, contacts: () => loadContacts(), templates: () => (templates ? null : loadTemplates()) }[tab];
  return Promise.resolve(job()).catch(show);
}

// ---------------------------------------------------------------- campaigns
async function loadCampaigns() {
  data = await api('GET', '/campaigns');
  renderCampaigns();
}
setInterval(() => { if (tab === 'campaigns' && !document.hidden) loadCampaigns().catch(() => {}); }, 10_000);

let listKey = '';
function renderCampaigns() {
  $('blocked').hidden = !data.blocked;
  $('blocked').textContent = data.blocked ? t.blocked[data.blocked] : '';
  $('new').hidden = Boolean(data.blocked) || !$('campaign-form').hidden;
  $('template-new').hidden = $('refresh').hidden = Boolean(data.blocked);
  $('hours').textContent = t.hours(...data.hours);
  const key = JSON.stringify([lang, data]);
  if (key === listKey) return; // nothing new: keep focus and "press again" buttons
  listKey = key;
  const act = (c, step) => async () => { await api('POST', `/campaigns/${c.id}/${step}`); await loadCampaigns(); };
  $('campaign-list').replaceChildren(...data.campaigns.map((c) => {
    const li = el('li', 'card');
    const head = el('div', 'row');
    head.append(el('strong', '', c.name), el('span', c.status === 'paused' ? 'tag alert' : 'tag', t.status[c.status]));
    li.append(head, el('small', '', `${c.template_name} · ${when(c.scheduled_at)}`));
    if (c.pause_reason) li.append(el('p', 'banner', t.reason[c.pause_reason]));
    const bar = el('progress');
    bar.max = c.total || 1;
    bar.value = c.total - c.waiting;
    bar.setAttribute('aria-label', t.status[c.status]);
    li.append(bar, el('p', 'numbers', [t.people(number(c.total)), ...Object.keys(t.counts).filter((k) => c[k] || k === 'sent').map((k) => `${number(c[k])} ${t.counts[k]}`)].join(' · ')));
    if (c.capped) li.append(el('p', 'hint', t.capped(c.capped)));
    if (c.waiting && c.daily_limit) li.append(el('p', 'hint', t.limit(number(c.daily_limit))));
    if (['scheduled', 'running', 'paused'].includes(c.status)) {
      const pausing = c.status !== 'paused';
      const main = button(pausing ? t.pause : t.resume, '', () => busy(main, act(c, pausing ? 'pause' : 'resume')));
      li.append(main, sureButton(t.cancel, act(c, 'cancel')));
    }
    return li;
  }));
  if (!data.campaigns.length && !data.blocked) $('campaign-list').append(el('li', 'hint', t.none));
}

const form = $('campaign-form');
const usable = () => (templates ?? []).filter((x) => x.status === 'APPROVED' && x.supported);
const chosen = () => usable().find((x) => x.id === form.elements.template_id.value);

function renderForm() {
  options(form.elements.template_id, [['', t.choose], ...usable().map((x) => [x.id, `${x.name} (${x.language})`])]);
  $('no-template').hidden = !templates || usable().length > 0;
  options(form.elements.phone_number_id, data.numbers.map((n) => [n.phone_number_id, n.display_phone_number || n.phone_number_id]));
  $('number-box').hidden = data.numbers.length < 2;
  $('include-box').hidden = $('exclude-box').hidden = !labels.length;
  for (const id of ['include', 'exclude']) {
    if ($(id).childElementCount === labels.length) continue;
    $(id).replaceChildren(...labels.map((l) => {
      const node = button(l.name, `chip ${l.color}`, () => { node.setAttribute('aria-pressed', String(node.getAttribute('aria-pressed') !== 'true')); clearCheck(); });
      node.dataset.id = l.id;
      node.setAttribute('aria-pressed', 'false');
      return node;
    }));
  }
  renderVariables();
  clearCheck();
}
function readVariables() {
  return Object.fromEntries([...$('variables').querySelectorAll('[data-param]')].map((row) => {
    const [source, field] = row.querySelector('select').value.split(/:(.*)/s);
    return [row.dataset.param, { source, ...(source === 'field' ? { field } : {}), text: row.querySelector('input').value }];
  }));
}
function renderVariables() {
  const before = readVariables();
  $('variables').replaceChildren(...(chosen()?.params ?? []).map((p) => {
    const row = el('fieldset', 'row');
    row.dataset.param = p;
    const select = el('select');
    options(select, [['name', t.source.name], ...data.fields.map((f) => [`field:${f}`, t.source.field(f)]), ['text', t.source.text]]);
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
function clearCheck() { checked = null; $('preview').hidden = true; }
form.addEventListener('input', (event) => { if (event.target.id !== 'test-number') clearCheck(); });
form.elements.template_id.addEventListener('change', () => { $('variables').replaceChildren(); renderVariables(); });

$('new').addEventListener('click', () => busy($('new'), async () => {
  if (!templates) await loadTemplates();
  form.hidden = false;
  renderCampaigns();
  $('new').hidden = true;
  renderForm();
  form.elements.name.focus();
}));
function closeForm() {
  form.reset();
  for (const node of form.querySelectorAll('.chip')) node.setAttribute('aria-pressed', 'false');
  $('variables').replaceChildren();
  clearCheck();
  form.hidden = true;
  $('new').hidden = Boolean(data.blocked);
}
$('cancel-form').addEventListener('click', closeForm);

const picked = (id) => [...$(id).querySelectorAll('[aria-pressed="true"]')].map((n) => n.dataset.id);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const submit = form.querySelector('[type=submit]');
  busy(submit, async () => {
    const f = form.elements;
    const body = {
      name: f.name.value, template_id: f.template_id.value, phone_number_id: f.phone_number_id.value || undefined, variables: readVariables(),
      label_ids: picked('include'), exclude_label_ids: picked('exclude'),
      scheduled_at: f.scheduled_at.value ? new Date(f.scheduled_at.value).toISOString() : undefined
    };
    clearCheck();
    const r = await api('POST', '/campaigns/preview', body);
    // One reference per check: pressing Send twice, or again after a lost connection, creates one campaign.
    checked = { body: { ...body, client_ref: crypto.randomUUID() }, people: r.people };
    $('preview-people').textContent = t.people(number(r.people)) + (data.price_xaf ? t.cost(number(Math.ceil(r.people * data.price_xaf))) : t.costMeta);
    $('preview-text').textContent = r.text;
    $('launch').textContent = body.scheduled_at ? t.launchAt(number(r.people), when(body.scheduled_at)) : t.launchNow(number(r.people));
    $('launch').hidden = !r.people;
    $('preview').hidden = false;
    if (!r.people) show(new ApiError('no_people'));
    $('preview').scrollIntoView({ block: 'nearest' });
  });
});
$('test').addEventListener('click', () => busy($('test'), async () => {
  await api('POST', '/campaigns/test', { ...checked.body, to: $('test-number').value });
  success(t.testSent);
}));
$('launch').addEventListener('click', () => busy($('launch'), async () => {
  await api('POST', '/campaigns', checked.body);
  closeForm();
  await loadCampaigns();
  success(t.launched);
}));

// ---------------------------------------------------------------- contacts
async function loadContacts(more = false) {
  const path = `/contacts?q=${encodeURIComponent($('search').value.trim())}&status=${$('consent-filter').value}`;
  const r = await api('GET', path + (more ? `&after=${nextContact}` : ''));
  contacts = more ? [...contacts, ...r.contacts] : r.contacts;
  counts = r.counts;
  nextContact = r.next;
  renderContacts();
}
function renderContacts() {
  if (!counts) return;
  $('contact-counts').textContent = t.contactCounts(counts);
  $('contact-list').replaceChildren(...contacts.map((c) => {
    const li = el('li', 'card');
    const head = el('div', 'row');
    head.append(el('strong', '', c.profile_name || t.noName), el('span', c.marketing_status === 'opted_out' ? 'tag alert' : 'tag', t.consent[c.marketing_status]));
    li.append(head, el('small', '', [c.wa_id ? `+${c.wa_id}` : t.noPhone, ...Object.entries(c.custom_fields).map(([k, v]) => `${k} : ${v}`)].join(' · ')));
    const own = labels.filter((l) => c.label_ids.includes(l.id));
    if (own.length) {
      const chips = el('div', 'chips');
      chips.append(...own.map((l) => el('span', `chip ${l.color}`, l.name)));
      li.append(chips);
    }
    return li;
  }));
  if (!contacts.length) $('contact-list').append(el('li', 'hint', t.none));
  $('more').hidden = !nextContact;
}
let searchTimer = null;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => loadContacts().catch(show), 300); });
$('consent-filter').addEventListener('change', () => loadContacts().catch(show));
$('more').addEventListener('click', () => busy($('more'), () => loadContacts(true)));

/** Excel in French often saves CSV as Windows-1252 instead of UTF-8. */
async function readText(file) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
$('import-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  busy(event.target.querySelector('[type=submit]'), async () => {
    if (f.file.files[0].size > 1.5 * 1024 * 1024) throw new ApiError('import_too_many');
    const r = await api('POST', '/contacts/import', { csv: await readText(f.file.files[0]), consent: f.consent.value, label_id: f.label_id.value || null, confirmed: f.confirmed.checked });
    event.target.reset();
    await loadContacts();
    data = await api('GET', '/campaigns'); // new columns can be used in messages
    success(t.imported(r));
  });
});

// ---------------------------------------------------------------- templates
async function loadTemplates() {
  if (data.blocked) { templates = []; return; }
  templates = (await api('GET', '/templates')).templates;
  renderTemplates();
}
function renderTemplates() {
  $('template-list').replaceChildren(...(templates ?? []).map((x) => {
    const li = el('li', 'card');
    const head = el('div', 'row');
    head.append(el('strong', '', `${x.name} (${x.language})`), el('span', x.status === 'APPROVED' || x.status === 'PENDING' ? 'tag' : 'tag alert', t.templateStatus[x.status] ?? x.status));
    li.append(head, el('small', '', t.categories[x.category] ?? x.category), el('p', 'pre', [x.header, x.body, x.footer].filter(Boolean).join('\n\n')));
    if (x.rejected_reason) li.append(el('p', 'error', x.rejected_reason));
    if (!x.supported) li.append(el('p', 'hint', t.unsupported));
    li.append(sureButton(t.remove, async () => { await api('DELETE', `/templates/${x.id}`); await loadTemplates(); success(t.removed); }));
    return li;
  }));
  if (templates && !templates.length) $('template-list').append(el('li', 'hint', t.none));
}
$('refresh').addEventListener('click', () => busy($('refresh'), loadTemplates));

const templateForm = $('template-form');
const fieldCount = () => new Set([...templateForm.elements.body.value.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;
function renderExamples() {
  const before = [...$('examples').querySelectorAll('input')].map((i) => i.value);
  if (before.length === fieldCount() && $('examples').dataset.lang === lang) return;
  $('examples').dataset.lang = lang;
  $('examples').replaceChildren(...Array.from({ length: fieldCount() }, (_, i) => {
    const label = el('label');
    const input = el('input');
    input.maxLength = 200;
    input.required = true;
    input.value = before[i] ?? '';
    label.append(el('span', '', t.example(i + 1)), input);
    return label;
  }));
}
templateForm.elements.body.addEventListener('input', renderExamples);
$('add-variable').addEventListener('click', () => {
  const box = templateForm.elements.body;
  box.setRangeText(`{{${fieldCount() + 1}}}`, box.selectionStart, box.selectionEnd, 'end');
  box.focus();
  renderExamples();
});
templateForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const f = templateForm.elements;
  busy(templateForm.querySelector('[type=submit]'), async () => {
    await api('POST', '/templates', {
      name: f.name.value, language: f.language.value, category: f.category.value, body: f.body.value, footer: f.footer.value,
      examples: [...$('examples').querySelectorAll('input')].map((i) => i.value)
    });
    templateForm.reset();
    renderExamples();
    $('template-new').open = false;
    await loadTemplates();
    success(t.submitted);
  });
});

// ---------------------------------------------------------------- start
(async () => {
  const me = await api('GET', '/me');
  if (me.role === 'agent') return location.assign('/inbox');
  lang = me.language === 'en' ? 'en' : 'fr';
  t = T[lang];
  $('business').textContent = me.business_name;
  labels = (await api('GET', '/setup')).labels;
  $('page').hidden = false;
  applyLanguage();
  return load();
})().catch((err) => { $('page').hidden = false; show(err); });
