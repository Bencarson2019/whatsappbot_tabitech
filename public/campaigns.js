// Campaigns, contacts and templates for owners and managers. Helpers are in shared.js.
const T = {
  fr: {
    linkTab: 'Lien, QR code et bouton', siteButton: 'Bouton pour votre site web', siteButtonHelp: 'Copiez ce code et collez-le dans votre site, juste avant </body> (WordPress, Wix et d’autres ont une case « code personnalisé »). Un bouton WhatsApp apparaît alors sur vos pages, avec le message choisi plus haut.',
    buttonLanguage: 'Langue du bouton', buttonLanguages: { '': 'Celle de la page', fr: 'Français', en: 'English' }, buttonSide: 'Position', buttonSides: { right: 'En bas à droite', left: 'En bas à gauche' }, buttonCode: 'Code à coller', copyCode: 'Copier le code', codeCopied: 'Code copié.', tryButton: 'Voir le bouton sur cette page',
    aiTitle: 'Écrire avec l’IA (facultatif)', aiAsk: 'Que voulez-vous dire à vos clients ?', aiPlaceholder: 'Ex. : -20 % sur les pagnes jusqu’à samedi à la boutique d’Akwa', aiWrite: 'Proposer un texte', aiWriting: 'Rédaction en cours…',
    aiHelp: 'L’IA remplit le formulaire dans la langue choisie. Vous relisez avant l’envoi à WhatsApp. Compte pour une réponse IA de votre formule.', aiDone: 'Texte proposé ci-dessous. Vérifiez les prix, les dates et les exemples avant l’envoi.', aiReplace: 'Appuyer encore pour remplacer votre texte', picture: 'Image envoyée avec le message (JPG ou PNG, 5 Mo max.)', pictureOptional: 'Image en haut du message (facultatif, JPG ou PNG, 5 Mo max.)', withPicture: 'Avec une image',
    linkButton: 'Bouton vers une page (facultatif)', linkText: 'Texte du bouton (25 lettres max.), ex. : Voir la boutique', linkUrl: 'Adresse de la page',
    linkHelp: 'Un lien et un QR code qui ouvrent une discussion WhatsApp avec vous. Imprimez-le pour votre comptoir, vos factures ou vos affiches, ou mettez le lien sur Facebook et votre site.',
    number: 'Votre numéro', firstText: 'Message déjà écrit pour le client (facultatif)', firstTextHelp: 'Le client n’a plus qu’à appuyer sur Envoyer. Un mot de votre chatbot, par exemple « Bonjour », le lance aussitôt.', makeCode: 'Créer le lien et le QR code',
    yourLink: 'Votre lien', copy: 'Copier le lien', copied: 'Lien copié.', savePoster: "Télécharger l'affiche", saveCode: 'Télécharger le QR code seul', poster: ['Écrivez-nous sur WhatsApp', 'Chat with us on WhatsApp'], scan: ['Scannez avec votre téléphone', 'Scan with your phone'],
    campaigns: 'Campagnes', contacts: 'Contacts', templates: 'Modèles', more: 'Afficher plus',
    newCampaign: 'Nouvelle campagne', campaignName: 'Nom de la campagne (pour vous)', template: 'Modèle approuvé par WhatsApp',
    noTemplate: "Aucun modèle utilisable. Créez-en un dans l'onglet Modèles ; WhatsApp l'approuve en général en moins de 24 heures.",
    fromNumber: "Numéro d'envoi", audience: 'Destinataires', audienceHelp: 'Seuls les clients qui ont accepté vos offres reçoivent la campagne.',
    include: 'Seulement avec une de ces étiquettes (aucune = tous) :', exclude: 'Sauf ceux qui ont :', when: 'Date et heure (vide = maintenant)',
    hours: (a, b) => `Les messages partent entre ${a} h et ${b} h, heure du Cameroun. Le reste attend le lendemain.`,
    check: 'Vérifier', people: (n) => `${n} destinataire(s)`, cost: (x) => ` · environ ${x} FCFA, prélevés par Meta sur votre carte`, costMeta: ' · Meta facture chaque message sur votre carte',
    testNumber: "D'abord un essai sur votre téléphone", sendTest: "Envoyer l'essai", testSent: 'Essai envoyé. Regardez votre téléphone.',
    launchNow: (n) => `Envoyer à ${n} client(s)`, launchAt: (n, d) => `Programmer pour ${n} client(s), le ${d}`, launched: 'Campagne enregistrée.',
    status: { scheduled: 'Programmée', running: 'En cours', paused: 'En pause', done: 'Terminée', canceled: 'Arrêtée' },
    pause: 'Mettre en pause', resume: 'Reprendre', cancel: 'Arrêter définitivement',
    reason: {
      staff: 'Mise en pause par votre équipe.', card: 'Meta ne peut pas débiter votre carte. Vérifiez-la dans WhatsApp Manager, puis reprenez : les personnes concernées recevront le message.',
      template: 'WhatsApp a suspendu ou refusé ce modèle. Vérifiez-le dans l’onglet Modèles.', restricted: "WhatsApp a limité votre compte, souvent à cause de signalements. Attendez et vérifiez WhatsApp Manager avant de reprendre.",
      access: "L'accès à votre compte WhatsApp ne fonctionne plus. Contactez Tabitech.", number: "Le numéro d'envoi a été désactivé. Créez une nouvelle campagne avec un autre numéro, ou contactez Tabitech."
    },
    counts: { waiting: 'en attente', sent: 'envoyés', delivered: 'reçus', read: 'lus', replied: 'ont répondu', refused: 'ont refusé vos offres', failed: 'échecs', unknown: 'non confirmés', skipped: 'non envoyés (sans accord)' },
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
    templateStatus: { APPROVED: 'Approuvé', PENDING: 'En vérification', REJECTED: 'Refusé', PAUSED: 'Suspendu', DISABLED: 'Désactivé' }, unsupported: 'Ne peut pas servir ici : vidéo, document, lien variable ou bouton spécial.',
    errors: {
      no_quota: 'Vous avez utilisé toutes les réponses IA de votre formule. Écrivez le texte vous-même ou contactez Tabitech.', draft_refused: 'L’IA n’a pas écrit ce message : il doit s’adresser à vos clients et respecter les règles de WhatsApp (pas d’alcool, de médicaments, de jeux d’argent…). Reformulez votre demande.', draft_failed: 'L’IA n’a pas pu écrire le texte. Réessayez ; cet essai n’est pas compté.',
      picture_type: 'Choisissez une image JPG ou PNG de 5 Mo au maximum.', too_many_pictures: 'Trop d’images enregistrées. Supprimez des modèles inutilisés.', missing_picture: 'Ce modèle a besoin d’une image. Choisissez-la.', no_number: 'Votre numéro WhatsApp n’est pas encore enregistré. Contactez Tabitech.',
      pictures_off: 'Les modèles avec image ne sont pas encore activés. Contactez Tabitech, ou créez le modèle dans WhatsApp Manager : il apparaîtra ici.',
      no_people: "Personne ne correspond : aucun de ces clients n'a accepté vos offres.", bad_phone: 'Numéro incorrect. Exemple : 675 61 18 46 ou +33 6 12 34 56 78.', campaign_state: 'Cette campagne a changé entre-temps.',
      import_empty: 'Le fichier est vide.', import_no_phone_column: 'Aucune colonne de téléphone trouvée. Nommez-la « Téléphone ».', import_too_many: 'Plus de 5 000 lignes : divisez le fichier.',
      bad_template: 'WhatsApp refuserait ce modèle. Vérifiez : un exemple pour chaque champ, un texte et une adresse https pour le bouton, champs numérotés à partir de 1, et pas de champ tout au début ou à la fin.'
    }
  },
  en: {
    linkTab: 'Link, QR code and button', siteButton: 'Button for your website', siteButtonHelp: 'Copy this code and paste it into your website, just before </body> (WordPress, Wix and others have a "custom code" box). A WhatsApp button then shows on your pages, with the message chosen above.',
    buttonLanguage: 'Language of the button', buttonLanguages: { '': 'Same as the page', fr: 'Français', en: 'English' }, buttonSide: 'Position', buttonSides: { right: 'Bottom right', left: 'Bottom left' }, buttonCode: 'Code to paste', copyCode: 'Copy the code', codeCopied: 'Code copied.', tryButton: 'Show the button on this page',
    aiTitle: 'Write with AI (optional)', aiAsk: 'What do you want to tell your customers?', aiPlaceholder: 'E.g. 20% off fabrics until Saturday at the Akwa shop', aiWrite: 'Suggest a text', aiWriting: 'Writing…',
    aiHelp: 'The AI fills in the form in the language you chose. You read it before it goes to WhatsApp. Counts as one AI reply of your plan.', aiDone: 'Text suggested below. Check prices, dates and examples before you send it.', aiReplace: 'Press again to replace your text', picture: 'Picture sent with the message (JPG or PNG, 5 MB at most)', pictureOptional: 'Picture at the top of the message (optional, JPG or PNG, 5 MB at most)', withPicture: 'With a picture',
    linkButton: 'Button that opens a page (optional)', linkText: 'Button text (25 letters at most), e.g. Visit the shop', linkUrl: 'Address of the page',
    linkHelp: 'A link and a QR code that open a WhatsApp chat with you. Print it for your counter, invoices or posters, or put the link on Facebook and your website.',
    number: 'Your number', firstText: 'Message already written for the customer (optional)', firstTextHelp: 'The customer only has to press Send. A word of your chatbot, for example "Hello", starts it straight away.', makeCode: 'Create the link and QR code',
    yourLink: 'Your link', copy: 'Copy the link', copied: 'Link copied.', savePoster: 'Download the poster', saveCode: 'Download the QR code only', poster: ['Chat with us on WhatsApp', 'Écrivez-nous sur WhatsApp'], scan: ['Scan with your phone', 'Scannez avec votre téléphone'],
    campaigns: 'Campaigns', contacts: 'Contacts', templates: 'Templates', more: 'Show more',
    newCampaign: 'New campaign', campaignName: 'Campaign name (for you)', template: 'Template approved by WhatsApp',
    noTemplate: 'No usable template. Create one in the Templates tab; WhatsApp usually approves it within 24 hours.',
    fromNumber: 'Send from', audience: 'Who gets it', audienceHelp: 'Only customers who agreed to your offers receive a campaign.',
    include: 'Only with one of these labels (none = everyone):', exclude: 'Except those with:', when: 'Date and time (empty = now)',
    hours: (a, b) => `Messages go out between ${a}:00 and ${b}:00, Cameroon time. The rest waits for the next day.`,
    check: 'Check', people: (n) => `${n} recipient(s)`, cost: (x) => ` · about ${x} FCFA, charged by Meta to your card`, costMeta: ' · Meta charges your card for each message',
    testNumber: 'First, a test on your own phone', sendTest: 'Send test', testSent: 'Test sent. Look at your phone.',
    launchNow: (n) => `Send to ${n} customer(s)`, launchAt: (n, d) => `Schedule for ${n} customer(s), ${d}`, launched: 'Campaign saved.',
    status: { scheduled: 'Scheduled', running: 'Sending', paused: 'Paused', done: 'Finished', canceled: 'Stopped' },
    pause: 'Pause', resume: 'Resume', cancel: 'Stop for good',
    reason: {
      staff: 'Paused by your team.', card: 'Meta cannot charge your card. Check it in WhatsApp Manager, then resume: the people affected will get the message.',
      template: 'WhatsApp paused or refused this template. Check it in the Templates tab.', restricted: 'WhatsApp has limited your account, often because of reports. Wait and check WhatsApp Manager before resuming.',
      access: 'Access to your WhatsApp account no longer works. Contact Tabitech.', number: 'The number it is sent from was switched off. Create a new campaign with another number, or contact Tabitech.'
    },
    counts: { waiting: 'waiting', sent: 'sent', delivered: 'delivered', read: 'read', replied: 'replied', refused: 'refused your offers', failed: 'failed', unknown: 'not confirmed', skipped: 'not sent (no consent)' },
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
    templateStatus: { APPROVED: 'Approved', PENDING: 'Being checked', REJECTED: 'Refused', PAUSED: 'Paused', DISABLED: 'Disabled' }, unsupported: 'Cannot be used here: video, document, variable link or special button.',
    errors: {
      no_quota: 'You have used all the AI replies of your plan. Write the text yourself or contact Tabitech.', draft_refused: 'The AI did not write this message: it must be for your customers and follow WhatsApp\'s rules (no alcohol, medicines, gambling…). Describe it differently.', draft_failed: 'The AI could not write the text. Try again; this attempt is not counted.',
      picture_type: 'Choose a JPG or PNG picture of 5 MB at most.', too_many_pictures: 'Too many pictures stored. Delete templates you no longer use.', missing_picture: 'This template needs a picture. Choose one.', no_number: 'Your WhatsApp number is not registered yet. Contact Tabitech.',
      pictures_off: 'Templates with a picture are not switched on yet. Contact Tabitech, or create the template in WhatsApp Manager: it will show here.',
      no_people: 'Nobody matches: none of these customers agreed to your offers.', bad_phone: 'Wrong number. Example: 675 61 18 46 or +33 6 12 34 56 78.', campaign_state: 'This campaign has changed in the meantime.',
      import_empty: 'The file is empty.', import_no_phone_column: 'No phone column found. Name it "Phone".', import_too_many: 'More than 5,000 rows: split the file.',
      bad_template: 'WhatsApp would refuse this template. Check: an example for each field, fields numbered from 1, and no field at the very start or end.'
    }
  }
};

let tab = 'campaigns';
let labels = [];
let data = { campaigns: [], numbers: [], fields: [], hours: [8, 20], blocked: null, price_xaf: null };
let templates = null;
let contacts = [];
let counts = null;
let nextContact = null;
let picture = null;   // id of the picture chosen for this campaign; null = the template's own
let code = null;      // the link and QR code on screen
let checked = null;   // { body, people }: what "Check" showed; any change to the form clears it

// ---------------------------------------------------------------- language and tabs
function applyLanguage() {
  useLanguage(lang, T);
  $('search').placeholder = t.search;
  $('search').setAttribute('aria-label', t.search);
  $('consent-filter').setAttribute('aria-label', t.consent.opted_in);
  $('import-form').elements.consent.placeholder = t.consentPlaceholder;
  options($('consent-filter'), Object.entries(t.consent));
  $('ai-ask').placeholder = t.aiPlaceholder;
  options($('button-language'), Object.entries(t.buttonLanguages));
  options($('button-side'), Object.entries(t.buttonSides));
  options($('template-form').elements.category, Object.entries(t.categories));
  options($('import-form').elements.label_id, [['', t.noLabel], ...labels.map((l) => [l.id, l.name])]);
  show(null);
  $('done').textContent = '';
  renderCampaigns();
  renderForm();
  renderContacts();
  renderTemplates();
  renderExamples();
  if (code) drawPoster();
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
    document.getElementById('wa-chat-button')?.remove();
    show(null);
    $('done').textContent = '';
    renderBlocked();
    load();
  });
}
function load() {
  const job = { campaigns: loadCampaigns, contacts: () => loadContacts(), templates: () => (templates ? null : loadTemplates()), link: () => {} }[tab];
  return Promise.resolve(job()).catch(show);
}

// ---------------------------------------------------------------- campaigns
async function loadCampaigns() {
  data = await api('GET', '/campaigns');
  renderCampaigns();
}
setInterval(() => { if (tab === 'campaigns' && !document.hidden) loadCampaigns().catch(() => {}); }, 10_000);

/** " (87 %)" of the messages that went out, for what customers did with them. */
const share = (c, k) => (c.sent && ['delivered', 'read', 'replied', 'refused'].includes(k) ? ` (${Math.round((100 * c[k]) / c.sent)} %)` : '');
function renderBlocked() { $('blocked').hidden = !data.blocked || tab === 'link'; } // the link works on every plan

let listKey = '';
function renderCampaigns() {
  renderBlocked();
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
    const from = data.numbers.length > 1 && data.numbers.find((n) => n.phone_number_id === c.phone_number_id);
    li.append(head, el('small', '', [c.template_name, when(c.scheduled_at), from && numberName(from)].filter(Boolean).join(' · ')));
    if (c.pause_reason) li.append(el('p', 'banner', t.reason[c.pause_reason]));
    const bar = el('progress');
    bar.max = c.total || 1;
    bar.value = c.total - c.waiting;
    bar.setAttribute('aria-label', t.status[c.status]);
    li.append(bar, el('p', 'numbers', [t.people(number(c.total)), ...Object.keys(t.counts).filter((k) => c[k] || k === 'sent').map((k) => `${number(c[k])} ${t.counts[k]}${share(c, k)}`)].join(' · ')));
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
  options(form.elements.phone_number_id, data.numbers.map((n) => [n.phone_number_id, numberName(n)]));
  options($('link-form').elements.phone_number_id, data.numbers.map((n) => [n.phone_number_id, numberName(n)]));
  $('number-box').hidden = $('link-number-box').hidden = data.numbers.length < 2;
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
  renderPicture();
  clearCheck();
}
const renderVariables = () => renderVariableRows($('variables'), chosen()?.params ?? [], data.fields);
/** Shows a stored picture, or hides the place for it. */
function showPicture(node, id) {
  node.hidden = !id;
  if (id) node.src = `/api/inbox/images/${id}`; else node.removeAttribute('src');
}
function renderPicture() {
  $('picture-box').hidden = !chosen()?.image;
  showPicture($('picture'), picture ?? chosen()?.image_id);
}
async function uploadPicture(file) {
  if (file.size > 5 * 1024 * 1024) throw new ApiError('picture_type');
  return (await api('POST', '/images', file)).id;
}
form.elements.picture.addEventListener('change', (event) => busy(event.target, async () => {
  const [file] = event.target.files;
  picture = null;
  if (file) { try { picture = await uploadPicture(file); } catch (err) { event.target.value = ''; throw err; } }
  renderPicture();
}));
function clearCheck() { checked = null; $('preview').hidden = true; }
form.addEventListener('input', (event) => { if (event.target.id !== 'test-number') clearCheck(); });
form.elements.template_id.addEventListener('change', () => { $('variables').replaceChildren(); renderVariables(); form.elements.picture.value = ''; picture = null; renderPicture(); });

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
  picture = null;
  renderPicture();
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
      name: f.name.value, template_id: f.template_id.value, phone_number_id: f.phone_number_id.value || undefined, variables: readVariables($('variables')), image_id: picture ?? undefined,
      label_ids: picked('include'), exclude_label_ids: picked('exclude'),
      scheduled_at: f.scheduled_at.value ? new Date(f.scheduled_at.value).toISOString() : undefined
    };
    clearCheck();
    const r = await api('POST', '/campaigns/preview', body);
    // One reference per check: pressing Send twice, or again after a lost connection, creates one campaign.
    checked = { body: { ...body, client_ref: crypto.randomUUID() }, people: r.people };
    $('preview-people').textContent = t.people(number(r.people)) + (data.price_xaf ? t.cost(number(Math.ceil(r.people * data.price_xaf))) : t.costMeta);
    showPicture($('preview-picture'), r.image_id);
    $('preview-text').textContent = r.text;
    $('preview-buttons').replaceChildren(...r.buttons.map((b) => el('span', '', b)));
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
    li.append(head, el('small', '', t.categories[x.category] ?? x.category), el('p', 'pre', [x.image ? `[${t.withPicture}]` : null, x.header, x.body, x.footer, ...x.buttons.map((b) => `[${b}]`)].filter(Boolean).join('\n\n')));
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
let aiBody = null; // what the AI wrote last; a text the person typed or changed is only replaced after a second press
let aiSure = false;
function aiReset() { aiSure = false; $('ai-write').textContent = t.aiWrite; }
$('ai-write').addEventListener('click', () => {
  const f = templateForm.elements;
  const description = $('ai-ask').value.trim();
  if (!description) { $('ai-ask').focus(); return; }
  if (f.body.value.trim() && f.body.value !== aiBody && !aiSure) {
    aiSure = true;
    $('ai-write').textContent = t.aiReplace;
    setTimeout(aiReset, 5000);
    return;
  }
  aiReset();
  $('ai-note').textContent = t.aiWriting;
  busy($('ai-write'), async () => {
    try {
      const draft = await api('POST', '/templates/draft', { description, language: f.language.value });
      f.name.value = draft.name;
      f.category.value = draft.category;
      f.footer.value = draft.footer;
      f.body.value = aiBody = draft.body;
      renderExamples();
      $('examples').querySelectorAll('input').forEach((input, i) => { input.value = draft.examples[i] ?? ''; });
      $('ai-note').textContent = t.aiDone;
    } catch (err) { $('ai-note').textContent = t.aiHelp; throw err; }
  });
});
templateForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const f = templateForm.elements;
  busy(templateForm.querySelector('[type=submit]'), async () => {
    const file = f.picture.files[0];
    await api('POST', '/templates', {
      image_id: file ? await uploadPicture(file) : undefined, link_text: f.link_text.value, link_url: f.link_url.value,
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

// ---------------------------------------------------------------- link and QR code
$('link-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  busy(event.target.querySelector('[type=submit]'), async () => {
    code = await api('GET', `/qr?phone_number_id=${encodeURIComponent(f.phone_number_id.value)}&text=${encodeURIComponent(f.text.value)}`);
    $('wa-link').value = code.link;
    code.text = f.text.value.trim();
    $('code').hidden = $('site-button').hidden = false;
    document.getElementById('wa-chat-button')?.remove();
    drawPoster();
    renderSiteButton();
    $('code').scrollIntoView({ block: 'nearest' });
  });
});
/** Draws the code in a square, with the white border scanners need. */
function drawCode(pen, x, y, width) {
  const cells = code.rows.length + 8;
  const cell = Math.floor(width / cells);
  const edge = Math.floor((width - cell * cells) / 2) + cell * 4;
  pen.fillStyle = '#fff';
  pen.fillRect(x, y, width, width);
  pen.fillStyle = '#000';
  code.rows.forEach((row, r) => { for (let c = 0; c < row.length; c += 1) if (row[c] === '1') pen.fillRect(x + edge + c * cell, y + edge + r * cell, cell, cell); });
}
/** An A5 page at 300 dots per inch, in both languages. */
function drawPoster() {
  const canvas = $('poster');
  [canvas.width, canvas.height] = [1748, 2480];
  canvas.setAttribute('aria-label', `${t.poster[0]} ${code.phone}`);
  const pen = canvas.getContext('2d');
  const line = (text, y, size, weight = 400) => {
    let px = size;
    do { pen.font = `${weight} ${px}px system-ui, sans-serif`; px -= 4; } while (pen.measureText(text).width > 1560 && px > 30);
    pen.fillText(text, 874, y);
  };
  pen.fillStyle = '#1858a8';
  pen.fillRect(0, 0, 1748, 2480);
  pen.textAlign = 'center';
  pen.fillStyle = '#fff';
  line($('business').textContent, 260, 130, 700);
  line(t.poster[0], 440, 92, 600);
  line(t.poster[1], 550, 64);
  drawCode(pen, 274, 660, 1200);
  pen.fillStyle = '#fff';
  line(code.phone, 2040, 110, 700);
  line(t.scan[0], 2200, 64);
  line(t.scan[1], 2290, 50);
}
function download(canvas, name) {
  canvas.toBlob((blob) => {
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }, 'image/png');
}
$('save-poster').addEventListener('click', () => download($('poster'), 'whatsapp-affiche.png'));
$('save-code').addEventListener('click', () => {
  const canvas = el('canvas');
  canvas.width = canvas.height = 1200;
  drawCode(canvas.getContext('2d'), 0, 0, 1200);
  download(canvas, 'whatsapp-qr.png');
});
$('copy-link').addEventListener('click', async () => {
  $('wa-link').select();
  try { await navigator.clipboard.writeText(code.link); success(t.copied); } catch { /* selected: the person can copy it */ }
});

// ---------------------------------------------------------------- button for the client's website
/** The <script> tag of the button (chat-button.js). The browser writes it out, so quotes in the message are safe. */
function siteButtonTag() {
  const tag = el('script');
  tag.src = `${location.origin}/chat-button.js`;
  tag.dataset.phone = code.phone.replace(/\D/g, '');
  if (code.text) tag.dataset.text = code.text;
  if ($('button-language').value) tag.dataset.language = $('button-language').value;
  if ($('button-side').value === 'left') tag.dataset.side = 'left';
  tag.setAttribute('async', '');
  return tag;
}
// Accents and emoji are written as codes, so they survive a website that is not in UTF-8.
function renderSiteButton() {
  $('button-code').value = siteButtonTag().outerHTML.replace('async=""', 'async').replace(/[^\x20-\x7e]/gu, (c) => `&#${c.codePointAt(0)};`);
}
for (const id of ['button-language', 'button-side']) $(id).addEventListener('change', renderSiteButton);
$('copy-button').addEventListener('click', async () => {
  $('button-code').select();
  try { await navigator.clipboard.writeText($('button-code').value); success(t.codeCopied); } catch { /* selected: the person can copy it */ }
});
$('try-button').addEventListener('click', () => {
  const tag = siteButtonTag();
  tag.addEventListener('load', () => tag.remove());
  document.body.append(tag);
});

// ---------------------------------------------------------------- start
(async () => {
  const me = await api('GET', '/me');
  if (me.role === 'agent') return location.assign('/inbox');
  lang = me.language === 'en' ? 'en' : 'fr';
  $('business').textContent = me.business_name;
  labels = (await api('GET', '/setup')).labels;
  $('page').hidden = false;
  applyLanguage();
  return load();
})().catch((err) => { useLanguage(lang, T); $('page').hidden = false; show(err); });
