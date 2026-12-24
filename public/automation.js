// Documents for the AI, chat menus, follow-ups and settings, for owners and managers. Helpers are in shared.js.
const T = {
  fr: {
    campaigns: 'Campagnes', documents: 'Documents', flows: 'Chatbot', followups: 'Relances', settings: 'Équipe et Pabbly', save: 'Enregistrer', remove: 'Supprimer', edit: 'Modifier', none: 'Rien ici pour le moment.',
    on: 'Actif', off: 'Désactivé', turnOn: 'Activer', turnOff: 'Désactiver', saved: 'Enregistré.', deleted: 'Supprimé.',
    forms: 'Formulaires', formsHelp: "Un formulaire s'ouvre dans WhatsApp : le client le remplit sans quitter la discussion. Envoyez-le avec un bloc de votre chatbot, ou depuis une conversation (bouton ▤). Il ne part que dans les 24 heures après un message du client. Ne demandez jamais de mot de passe, de code ni de numéro de carte.",
    newForm: 'Nouveau formulaire', formName: 'Nom du formulaire (le client le voit en haut)', formLanguage: 'Langue des boutons du formulaire', formIntro: 'Message qui accompagne le formulaire', formButton: 'Bouton pour l’ouvrir (20 lettres max.)', formThanks: 'Message envoyé une fois le formulaire rempli',
    addQuestion: 'Ajouter une question', publishForm: 'Publier chez WhatsApp', formFinal: 'WhatsApp ne permet pas de modifier un formulaire publié. Pour le corriger, faites-en une copie.', published: 'Formulaire publié.',
    question: (n) => `Question ${n}`, answerType: 'Type de réponse', choicesList: 'Choix proposés, un par ligne (30 lettres max.)', required: 'Réponse obligatoire',
    fieldTypes: { text: 'Texte court', long: 'Texte long', number: 'Nombre', phone: 'Numéro de téléphone', email: 'Adresse e-mail', date: 'Date', choice: 'Un choix', choices: 'Plusieurs choix' },
    answersCount: (n) => `${n} réponse(s)`, seeAnswers: 'Voir les réponses', download: 'Télécharger (Excel)', copyForm: 'Copier', olderAnswers: 'Réponses plus anciennes',
    formStarts: { fr: { intro: 'Merci de remplir ce court formulaire.', button: 'Remplir', thanks: 'Merci ! Nous avons bien reçu vos réponses.' }, en: { intro: 'Please fill in this short form.', button: 'Fill in', thanks: 'Thank you! We have received your answers.' } },
    documentsHelp: "Ajoutez vos tarifs, horaires, conditions et questions fréquentes. L'IA y cherche ses réponses. Mettez un document à jour en le supprimant puis en le rajoutant.",
    file: 'Fichier PDF, Word (.docx), Excel (.xlsx) ou texte, 10 Mo au maximum', addFile: 'Ajouter le document', writeDocument: 'Écrire un document ici', title: 'Titre', text: 'Texte',
    chars: (n) => `${n} caractères lus`, see: "Voir ce que l'IA lit", added: 'Document ajouté. L’IA l’utilise dès maintenant.',
    flowsHelp: "Dessinez les échanges du bot en glissant des blocs : messages, questions, conditions. C'est facultatif : l'IA répond à tout le reste, sans mot spécial. N'y proposez pas d'alcool, de tabac ni de médicaments : WhatsApp peut bloquer votre numéro.",
    readyMade: 'Partir de menus prêts à l’emploi pour votre activité', addSet: 'Ajouter', setAdded: 'Deux menus ajoutés, en français et en anglais. Lisez-les, modifiez-les, puis activez-les.',
    types: { school: 'École', clinic: 'Clinique, santé', shop: 'Boutique, commerce', online_shop: 'Boutique en ligne', hardware: 'Quincaillerie', insurance: 'Assurance', interior_design: 'Décoration, aménagement intérieur', real_estate: 'Immobilier', accounting: "Comptabilité, fiscalité, création d'entreprise", restaurant: 'Restaurant', services: 'Autres services', general: 'Général' },
    newFlow: 'Créer un chatbot',
    starts: (k, first) => [k.length ? `Mots : ${k.join(', ')}` : null, first ? 'premier message' : null].filter(Boolean).join(' · '),
    followupsHelp: 'Une relance écrit toute seule à un client. Elle s’arrête dès qu’il y répond, et le même client ne la reçoit qu’une fois par mois.',
    newFollowup: 'Nouvelle relance', followupName: 'Nom de la relance (pour vous)', startsOn: 'Commencer quand', startTypes: { silence: "le client ne répond plus au bot", label: 'le client reçoit une étiquette' }, label: 'Étiquette',
    message: (n) => `Message ${n}`, addMessage: 'Ajouter un message', after: (n) => (n === 1 ? 'Délai' : 'Délai après le message précédent'), units: { 60: 'heure(s)', 1440: 'jour(s)' }, content: 'Contenu', plainText: 'Texte libre (moins de 23 heures en tout)', templateName: (n) => `Modèle : ${n}`,
    templateHint: "Après 24 heures de silence, WhatsApp n'accepte que les modèles approuvés, envoyés aux clients qui ont accepté vos offres.",
    hours: (a, b) => `Les relances partent entre ${a} h et ${b} h, heure du Cameroun, et jamais pendant qu'un collègue s'occupe du client.`,
    startFollowup: 'Enregistrer et activer', numbers: (f) => `${f.waiting} en attente · ${f.sent} envoyée(s) · ${f.answered} client(s) ont répondu${f.failed ? ` · ${f.failed} échec(s)` : ''}`, delay: (m) => (m % 1440 ? `${Math.round(m / 6) / 10} h` : `${m / 1440} j`),
    shareTitle: "Partage des clients dans l'équipe", shareChats: 'Quand le bot demande une personne, confier le client à un collègue disponible, chacun son tour',
    shareHelp: "Si ce collègue n'ouvre pas la conversation dans les 10 minutes, toute l'équipe est de nouveau prévenue. Chacun peut se déclarer absent dans la messagerie.", available: 'Disponible', away: 'Absent', setAway: 'Marquer absent', setAvailable: 'Marquer disponible',
    eventsTitle: 'Lien avec Pabbly Connect (facultatif)', eventsHelp: "Envoie un signal à votre scénario Pabbly pour : nouveau client, client qui attend une personne, étiquette ajoutée, accord ou refus des offres, formulaire rempli. Le nom et le numéro du client sont transmis à Pabbly, avec son dernier message quand il attend une personne.",
    eventsUrl: 'Adresse « Webhook » donnée par Pabbly (vide = désactivé)', eventsError: (e) => `Dernier envoi refusé (${e}). Vérifiez l’adresse et que le scénario Pabbly est actif.`, secret: 'Clé de signature (pour un développeur)', secretHelp: 'Chaque envoi porte X-WA-Desk-Signature : sha256 du contenu avec cette clé.',
    formsBlocked: { unpaid: 'Votre abonnement est en attente de paiement. Les formulaires reprendront après le paiement.', no_account: 'Les formulaires demandent votre propre compte WhatsApp Business. Contactez Tabitech pour l’installer.' },
    blocked: { plan: 'Les relances ne sont pas incluses dans votre formule. Contactez Tabitech pour changer de formule.', unpaid: 'Votre abonnement est en attente de paiement. Les relances reprendront après le paiement.', no_account: "Sans votre propre compte WhatsApp Business, seules les relances en texte libre, dans les 24 heures, sont possibles." },
    errors: {
      document_type: 'Ce type de fichier ne peut pas être lu. Utilisez un PDF, un .docx, un .xlsx ou un fichier texte.', document_unreadable: 'Ce fichier n’a pas pu être lu. Il est peut-être protégé ou abîmé.', document_empty: "Aucun texte trouvé. Un document scanné est une image : l'IA ne peut pas le lire. Écrivez son contenu ici.",
      document_long: 'Document trop long (plus de 200 000 caractères). Divisez-le.', document_large: 'Fichier trop lourd : 10 Mo au maximum.', name_taken: 'Un document porte déjà ce nom. Supprimez l’ancien d’abord.', limit: 'Nombre maximum atteint. Supprimez-en un d’abord.',
      followup_delay: 'Le délai doit être entre 10 minutes et 90 jours.', followup_needs_template: 'Un texte libre doit partir dans les 23 heures. Pour plus tard, choisissez un modèle.', events_url: 'Seules les adresses https de pabbly.com sont acceptées.',
      form_fields: 'Ajoutez entre 1 et 15 questions.', form_field: 'Écrivez chaque question.', form_options: 'Un choix demande de 2 à 20 réponses différentes, de 30 lettres au maximum.'
    }
  },
  en: {
    campaigns: 'Campaigns', documents: 'Documents', flows: 'Chatbot', followups: 'Follow-ups', settings: 'Team and Pabbly', save: 'Save', remove: 'Delete', edit: 'Edit', none: 'Nothing here yet.',
    on: 'On', off: 'Off', turnOn: 'Turn on', turnOff: 'Turn off', saved: 'Saved.', deleted: 'Deleted.',
    forms: 'Forms', formsHelp: 'A form opens inside WhatsApp: the customer fills it in without leaving the chat. Send it with a block of your chatbot, or from a conversation (▤ button). It only goes out within 24 hours of a message from the customer. Never ask for a password, a code or a card number.',
    newForm: 'New form', formName: 'Form name (the customer sees it at the top)', formLanguage: "Language of the form's buttons", formIntro: 'Message sent with the form', formButton: 'Button that opens it (20 letters at most)', formThanks: 'Message sent once the form is filled in',
    addQuestion: 'Add a question', publishForm: 'Publish on WhatsApp', formFinal: 'WhatsApp does not let a published form be changed. To correct one, make a copy.', published: 'Form published.',
    question: (n) => `Question ${n}`, answerType: 'Type of answer', choicesList: 'Choices offered, one per line (30 letters at most)', required: 'Answer required',
    fieldTypes: { text: 'Short text', long: 'Long text', number: 'Number', phone: 'Phone number', email: 'Email address', date: 'Date', choice: 'One choice', choices: 'Several choices' },
    answersCount: (n) => `${n} answer(s)`, seeAnswers: 'See answers', download: 'Download (Excel)', copyForm: 'Copy', olderAnswers: 'Older answers',
    formStarts: { fr: { intro: 'Merci de remplir ce court formulaire.', button: 'Remplir', thanks: 'Merci ! Nous avons bien reçu vos réponses.' }, en: { intro: 'Please fill in this short form.', button: 'Fill in', thanks: 'Thank you! We have received your answers.' } },
    documentsHelp: 'Add your prices, hours, conditions and common questions. The AI looks for its answers there. To update a document, delete it and add it again.',
    file: 'PDF, Word (.docx), Excel (.xlsx) or text file, 10 MB at most', addFile: 'Add document', writeDocument: 'Write a document here', title: 'Title', text: 'Text',
    chars: (n) => `${n} characters read`, see: 'See what the AI reads', added: 'Document added. The AI uses it from now on.',
    flowsHelp: 'Draw the exchanges by dragging blocks: messages, questions, conditions. It is optional: the AI answers everything else, with no special words. Do not offer alcohol, tobacco or medicines in it: WhatsApp may block your number.',
    readyMade: 'Start from ready-made menus for your business', addSet: 'Add', setAdded: 'Two menus added, in French and English. Read them, change them, then turn them on.',
    types: { school: 'School', clinic: 'Clinic, healthcare', shop: 'Shop, retail', online_shop: 'Online shop', hardware: 'Hardware store', insurance: 'Insurance', interior_design: 'Interior design, decoration', real_estate: 'Real estate', accounting: 'Accounting, tax, business registration', restaurant: 'Restaurant', services: 'Other services', general: 'General' },
    newFlow: 'Build a chatbot',
    starts: (k, first) => [k.length ? `Words: ${k.join(', ')}` : null, first ? 'first message' : null].filter(Boolean).join(' · '),
    followupsHelp: 'A follow-up writes to a customer by itself. It stops as soon as they reply to it, and the same customer gets it only once a month.',
    newFollowup: 'New follow-up', followupName: 'Follow-up name (for you)', startsOn: 'Start when', startTypes: { silence: 'the customer stops answering the bot', label: 'the customer gets a label' }, label: 'Label',
    message: (n) => `Message ${n}`, addMessage: 'Add a message', after: (n) => (n === 1 ? 'Delay' : 'Delay after the previous message'), units: { 60: 'hour(s)', 1440: 'day(s)' }, content: 'Content', plainText: 'Free text (less than 23 hours in total)', templateName: (n) => `Template: ${n}`,
    templateHint: 'After 24 hours of silence, WhatsApp only accepts approved templates, sent to customers who agreed to your offers.',
    hours: (a, b) => `Follow-ups go out between ${a}:00 and ${b}:00, Cameroon time, and never while a colleague is handling the customer.`,
    startFollowup: 'Save and turn on', numbers: (f) => `${f.waiting} waiting · ${f.sent} sent · ${f.answered} customer(s) answered${f.failed ? ` · ${f.failed} failed` : ''}`, delay: (m) => (m % 1440 ? `${Math.round(m / 6) / 10} h` : `${m / 1440} d`),
    shareTitle: 'Sharing customers in the team', shareChats: 'When the bot asks for a person, give the customer to an available colleague, each in turn',
    shareHelp: 'If that colleague does not open the chat within 10 minutes, the whole team is alerted again. Everyone can set themselves away in the inbox.', available: 'Available', away: 'Away', setAway: 'Set away', setAvailable: 'Set available',
    eventsTitle: 'Link with Pabbly Connect (optional)', eventsHelp: "Sends a signal to your Pabbly workflow for: new customer, customer waiting for a person, label added, offers accepted or refused, form filled in. The customer's name and number are passed to Pabbly, with their last message when they are waiting for a person.",
    eventsUrl: 'Webhook address from Pabbly (empty = off)', eventsError: (e) => `The last signal was refused (${e}). Check the address and that the Pabbly workflow is on.`, secret: 'Signing key (for a developer)', secretHelp: 'Each signal carries X-WA-Desk-Signature: sha256 of the content with this key.',
    formsBlocked: { unpaid: 'Your subscription is waiting for payment. Forms continue once it is paid.', no_account: 'Forms need your own WhatsApp Business account. Contact Tabitech to set it up.' },
    blocked: { plan: 'Follow-ups are not part of your plan. Contact Tabitech to change plan.', unpaid: 'Your subscription is waiting for payment. Follow-ups continue once it is paid.', no_account: 'Without your own WhatsApp Business account, only free-text follow-ups within 24 hours are possible.' },
    errors: {
      document_type: 'This type of file cannot be read. Use a PDF, .docx, .xlsx or text file.', document_unreadable: 'This file could not be read. It may be protected or damaged.', document_empty: 'No text found. A scanned document is a picture: the AI cannot read it. Write its content here instead.',
      document_long: 'Document too long (over 200,000 characters). Split it.', document_large: 'File too large: 10 MB at most.', name_taken: 'A document already has this name. Delete the old one first.', limit: 'Maximum number reached. Delete one first.',
      followup_delay: 'The delay must be between 10 minutes and 90 days.', followup_needs_template: 'Free text must go out within 23 hours. For later, choose a template.', events_url: 'Only https addresses at pabbly.com are accepted.',
      form_fields: 'Add 1 to 15 questions.', form_field: 'Write every question.', form_options: 'A choice needs 2 to 20 different answers, 30 letters at most each.'
    }
  }
};

let data = { documents: [], flows: [], followups: [], team: [], settings: {}, hours: [8, 20], business_types: [], blocked: null };
let labels = [];
let numbers = []; // the client's WhatsApp numbers
let fields = [];
let templates = null;
let formData = { forms: [], blocked: null };

/** A label, or a select or input with a visible name. */
function field(name, control, className = '') {
  const label = el('label', className);
  label.append(el('span', '', name), control);
  return label;
}

async function load() {
  [data, formData] = await Promise.all([api('GET', '/automation'), api('GET', '/forms')]);
  render();
}
$('lang').addEventListener('click', () => {
  // Read a half-written follow-up before the texts change, then draw it again.
  const messages = $('followup-form').hidden ? null : readMessages();
  const questions = $('form-editor').hidden ? null : readQuestions();
  useLanguage(lang === 'fr' ? 'en' : 'fr', T);
  render();
  if (messages) renderMessages(messages);
  if (questions) renderQuestions(questions);
  api('POST', '/me/language', { language: lang }).catch(() => {});
});
for (const node of $('tabs').querySelectorAll('button')) {
  node.addEventListener('click', () => {
    for (const b of $('tabs').querySelectorAll('button')) { b.setAttribute('aria-pressed', String(b === node)); $(b.dataset.tab).hidden = b !== node; }
    show(null);
    $('done').textContent = '';
  });
}

/** Saves or deletes something, then shows the new state. */
const change = (node, fn, message) => busy(node, async () => { await fn(); await load(); success(message); });
function card(title, isOn, lines) {
  const li = el('li', 'card');
  const head = el('div', 'row');
  head.append(el('strong', '', title));
  if (isOn != null) head.append(el('span', isOn ? 'tag' : 'tag alert', isOn ? t.on : t.off));
  li.append(head, ...lines.filter(Boolean).map((line) => el('small', '', line)));
  return li;
}
function switchButton(path, isOn) {
  const node = button(isOn ? t.turnOff : t.turnOn, '', () => change(node, () => api('POST', `${path}/active`, { on: !isOn }), t.saved));
  return node;
}
const deleteButton = (path) => sureButton(t.remove, async () => { await api('DELETE', path); await load(); success(t.deleted); });
const fill = (id, nodes) => $(id).replaceChildren(...(nodes.length ? nodes : [el('li', 'hint', t.none)]));

function render() {
  fill('document-list', data.documents.map((d) => {
    const li = card(d.name, null, [`${t.chars(number(d.chars))} · ${when(d.created_at)}`]);
    const text = el('p', 'pre long');
    text.hidden = true;
    const see = button(t.see, '', () => busy(see, async () => {
      if (!text.textContent) text.textContent = (await api('GET', `/documents/${d.id}`)).text;
      text.hidden = !text.hidden;
    }));
    li.append(see, deleteButton(`/documents/${d.id}`), text);
    return li;
  }));
  options($('set-form').elements.business_type, [['', t.choose], ...data.business_types.map((b) => [b, t.types[b]])]);
  fill('flow-list', data.flows.map((f) => {
    const only = numbers.length > 1 && numbers.find((n) => n.phone_number_id === f.phone_number_id);
    const li = card(f.name, f.is_active, [t.starts(f.keywords, f.on_first_message), ...(only ? [numberName(only)] : [])]);
    const first = f.steps.find((s) => s.text);
    const edit = el('a', 'button', t.edit);
    edit.href = `/builder?flow=${f.id}`;
    li.append(el('p', 'pre', first ? [first.text, ...(first.options ?? []).map((o) => `• ${o.title}`)].join('\n') : ''),
      switchButton(`/flows/${f.id}`, f.is_active), edit, deleteButton(`/flows/${f.id}`));
    return li;
  }));
  renderForms();
  $('blocked').hidden = !data.blocked;
  $('blocked').textContent = data.blocked ? t.blocked[data.blocked] : '';
  $('new-followup').hidden = data.blocked === 'plan' || data.blocked === 'unpaid' || !$('followup-form').hidden;
  $('hours').textContent = `${t.hours(...data.hours)} ${t.templateHint}`;
  options($('followup-form').elements.starts_on, Object.entries(t.startTypes).filter(([k]) => k !== 'label' || labels.length));
  options($('followup-form').elements.label_id, labels.map((l) => [l.id, l.name]));
  fill('followup-list', data.followups.map((f) => {
    const li = card(f.name, f.is_active, [f.starts_on === 'silence' ? t.startTypes.silence : `${t.label} : ${labels.find((l) => l.id === f.label_id)?.name ?? ''}`, t.numbers(f)]);
    li.append(el('p', 'pre', f.steps.map((s) => `${t.delay(s.after_minutes)} : ${s.text ?? t.templateName(s.template.name)}`).join('\n')),
      switchButton(`/followups/${f.id}`, f.is_active), deleteButton(`/followups/${f.id}`));
    return li;
  }));
  const s = $('settings-form').elements;
  s.share_chats.checked = Boolean(data.settings.share_chats);
  s.events_url.value = data.settings.events_url ?? '';
  $('events-error').textContent = data.settings.events_error ? t.eventsError(data.settings.events_error) : '';
  $('secret').hidden = !data.settings.events_url;
  $('secret-value').textContent = data.settings.events_secret ?? '';
  $('team').replaceChildren(...data.team.map((p) => {
    const li = el('li', 'row');
    const node = button(p.is_available ? t.setAway : t.setAvailable, 'link', () => change(node, () => api('POST', `/staff/${p.id}/available`, { on: !p.is_available }), t.saved));
    li.append(el('strong', '', p.display_name), el('span', p.is_available ? 'tag' : 'tag alert', p.is_available ? t.available : t.away), node);
    return li;
  }));
}

// ---------------------------------------------------------------- documents
$('file-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const file = event.target.elements.file.files[0];
  change(event.target.querySelector('[type=submit]'), async () => {
    if (file.size > 10 * 1024 * 1024) throw new ApiError('document_large');
    await api('POST', `/documents/file?name=${encodeURIComponent(file.name)}`, file);
    event.target.reset();
  }, t.added);
});
$('text-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  change(event.target.querySelector('[type=submit]'), async () => {
    await api('POST', '/documents', { name: f.name.value, text: f.text.value });
    event.target.reset();
  }, t.added);
});

// ---------------------------------------------------------------- menus
$('set-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const type = event.target.elements.business_type.value;
  if (type) change(event.target.querySelector('[type=submit]'), () => api('POST', '/flows/set', { business_type: type }), t.setAdded);
});

// ---------------------------------------------------------------- follow-ups
const usable = () => (templates ?? []).filter((x) => x.status === 'APPROVED' && x.supported && (!x.image || x.image_id));
const readMessages = () => [...$('messages-list').children].map((box) => ({
  amount: box.querySelector('.amount').value, unit: box.querySelector('.unit').value, template_id: box.querySelector('.content').value,
  text: box.querySelector('textarea').value, variables: readVariables(box)
}));
function renderMessages(list) {
  $('messages-list').replaceChildren(...list.map((m, i) => {
    const box = el('fieldset');
    const amount = el('input', 'amount');
    amount.type = 'number';
    amount.min = 1;
    amount.max = 90;
    amount.required = true;
    amount.value = m.amount;
    const unit = el('select', 'unit');
    options(unit, Object.entries(t.units));
    unit.value = m.unit;
    unit.setAttribute('aria-label', t.after(i + 1));
    const row = el('div', 'row');
    row.append(field(t.after(i + 1), amount), unit);
    const content = el('select', 'content');
    options(content, [['', t.plainText], ...usable().map((x) => [x.id, t.templateName(`${x.name} (${x.language})`)])]);
    content.value = m.template_id;
    const text = el('textarea');
    text.rows = 3;
    text.maxLength = 2000;
    text.value = m.text;
    text.setAttribute('aria-label', t.content);
    const variables = el('div');
    const sync = () => {
      const template = usable().find((x) => x.id === content.value);
      text.hidden = Boolean(template);
      text.required = !template;
      renderVariableRows(variables, template?.params ?? [], fields);
    };
    content.addEventListener('change', sync);
    box.append(el('legend', '', t.message(i + 1)), row, field(t.content, content), text, variables);
    sync();
    for (const r of variables.children) {
      const old = m.variables?.[r.dataset.param];
      if (old) { r.querySelector('select').value = old.source === 'field' ? `field:${old.field}` : old.source; r.querySelector('input').value = old.text; }
    }
    if (i) box.append(button(t.remove, 'link', () => { const now = readMessages(); now.splice(i, 1); renderMessages(now); }));
    return box;
  }));
  $('add-message').hidden = list.length >= 5;
}
const blank = (unit) => ({ amount: 2, unit, template_id: '', text: '', variables: {} });
const syncLabel = () => { $('followup-label').hidden = $('followup-form').elements.starts_on.value !== 'label'; };
$('followup-form').elements.starts_on.addEventListener('change', syncLabel);
$('new-followup').addEventListener('click', () => busy($('new-followup'), async () => {
  // Templates need the client's own account; without it, or if WhatsApp does not answer, free text still works.
  if (!templates && !data.blocked) {
    templates = await api('GET', '/templates').then((r) => r.templates, () => null);
    fields = await api('GET', '/campaigns').then((r) => r.fields, () => []);
  }
  $('followup-form').hidden = false;
  render();
  renderMessages([blank('60')]);
  syncLabel();
  $('followup-form').elements.name.focus();
}));
$('add-message').addEventListener('click', () => renderMessages([...readMessages(), blank('1440')]));
function closeFollowup() { $('followup-form').reset(); $('followup-form').hidden = true; render(); }
$('close-followup').addEventListener('click', closeFollowup);
$('followup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  change(event.target.querySelector('[type=submit]'), async () => {
    await api('POST', '/followups', {
      name: f.name.value, starts_on: f.starts_on.value, label_id: f.starts_on.value === 'label' ? f.label_id.value : undefined,
      steps: readMessages().map((m) => ({
        after_minutes: Math.round(Number(m.amount) * Number(m.unit)), ...(m.template_id ? { template_id: m.template_id, variables: m.variables } : { text: m.text })
      }))
    });
    closeFollowup();
  }, t.saved);
});

// ---------------------------------------------------------------- forms
const openAnswers = new Map(); // form id -> the box showing its answers, kept while the page redraws
function answerList(form, box) {
  return async (before) => {
    const { answers, next } = await api('GET', `/forms/${form.id}/answers${before ? `?before=${before}` : ''}`);
    box.querySelector('.more-answers')?.remove();
    box.append(...answers.map((a) => {
      const item = el('div', 'answer');
      const list = el('dl', 'fields');
      for (const x of a.answers) list.append(el('dt', '', x.label), el('dd', '', x.value));
      item.append(el('small', '', `${when(a.created_at)} · ${a.profile_name ?? ''} ${a.wa_id ? `+${a.wa_id}` : ''}`), list);
      return item;
    }));
    if (next) {
      const more = button(t.olderAnswers, 'link more-answers', () => busy(more, () => answerList(form, box)(next)));
      box.append(more);
    }
  };
}
function renderForms() {
  $('forms-blocked').hidden = !formData.blocked;
  $('forms-blocked').textContent = formData.blocked ? t.formsBlocked[formData.blocked] : '';
  $('new-form').hidden = Boolean(formData.blocked) || !$('form-editor').hidden;
  fill('forms-list', formData.forms.map((f) => {
    const li = card(f.name, f.is_active, [t.answersCount(number(f.answers)), f.fields.map((q) => q.label).join(' · ')]);
    li.append(switchButton(`/forms/${f.id}`, f.is_active));
    if (!formData.blocked) li.append(button(t.copyForm, '', () => openForm(f)));
    if (f.answers) {
      const box = el('div', 'long');
      box.hidden = true;
      const see = button(t.seeAnswers, '', () => busy(see, async () => {
        if (!box.childElementCount) await answerList(f, box)();
        box.hidden = !box.hidden;
      }));
      const file = el('a', 'button', t.download);
      file.href = `/api/inbox/forms/${f.id}/answers.csv`;
      li.append(see, file, box);
    }
    li.append(deleteButton(`/forms/${f.id}`));
    return li;
  }));
}

const readQuestions = () => [...$('question-list').children].map((box) => ({
  label: box.querySelector('.q-label').value, type: box.querySelector('.q-type').value, required: box.querySelector('.q-required').checked, options: box.querySelector('textarea').value
}));
function renderQuestions(list) {
  $('question-list').replaceChildren(...list.map((q, i) => {
    const box = el('fieldset');
    const label = el('input', 'q-label');
    label.maxLength = 200;
    label.required = true;
    label.value = q.label;
    const type = el('select', 'q-type');
    options(type, Object.entries(t.fieldTypes));
    type.value = q.type;
    const choices = el('textarea');
    choices.rows = 3;
    choices.value = q.options;
    const choicesField = field(t.choicesList, choices);
    const required = el('input', 'q-required');
    required.type = 'checkbox';
    required.checked = q.required;
    const requiredField = el('label', 'check');
    requiredField.append(required, el('span', '', t.required));
    const sync = () => { choicesField.hidden = !type.value.startsWith('choice'); };
    type.addEventListener('change', sync);
    sync();
    box.append(el('legend', '', t.question(i + 1)), field(t.question(i + 1), label), field(t.answerType, type), choicesField, requiredField);
    if (list.length > 1) box.append(button(t.remove, 'link', () => { const now = readQuestions(); now.splice(i, 1); renderQuestions(now); }));
    return box;
  }));
  $('add-question').hidden = list.length >= 15;
}
const blankQuestion = () => ({ label: '', type: 'text', required: true, options: '' });
function openForm(from) {
  const f = $('form-editor').elements;
  $('form-editor').reset();
  const start = from ?? { language: lang, ...t.formStarts[lang], name: '' };
  for (const key of ['name', 'language', 'intro', 'button', 'thanks']) f[key].value = start[key];
  $('form-editor').hidden = false;
  renderQuestions(from ? from.fields.map((q) => ({ ...q, options: (q.options ?? []).join('\n') })) : [blankQuestion()]);
  render();
  $('form-editor').scrollIntoView({ block: 'nearest' });
  f.name.focus();
}
$('new-form').addEventListener('click', () => openForm());
// Changing the language changes the ready-written texts, unless they were already edited.
$('form-editor').elements.language.addEventListener('change', (event) => {
  const f = $('form-editor').elements;
  const next = event.target.value;
  const other = t.formStarts[next === 'fr' ? 'en' : 'fr'];
  for (const key of ['intro', 'button', 'thanks']) if (f[key].value === other[key]) f[key].value = t.formStarts[next][key];
});
$('add-question').addEventListener('click', () => renderQuestions([...readQuestions(), blankQuestion()]));
function closeForm() { $('form-editor').hidden = true; render(); }
$('close-form').addEventListener('click', closeForm);
$('form-editor').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  change(event.target.querySelector('[type=submit]'), async () => {
    await api('POST', '/forms', {
      name: f.name.value, language: f.language.value, intro: f.intro.value, button: f.button.value, thanks: f.thanks.value,
      fields: readQuestions().map((q) => ({ ...q, options: q.type.startsWith('choice') ? q.options.split('\n').map((o) => o.trim()).filter(Boolean) : undefined }))
    });
    closeForm();
  }, t.published);
});

// ---------------------------------------------------------------- settings
$('settings-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  change(event.target.querySelector('[type=submit]'), () => api('POST', '/automation/settings', { share_chats: f.share_chats.checked, events_url: f.events_url.value || null }), t.saved);
});

// ---------------------------------------------------------------- start
(async () => {
  const me = await api('GET', '/me');
  if (me.role === 'agent') return location.assign('/inbox');
  lang = me.language === 'en' ? 'en' : 'fr';
  useLanguage(lang, T);
  $('business').textContent = me.business_name;
  ({ labels, numbers } = await api('GET', '/setup'));
  $('page').hidden = false;
  return load();
})().catch((err) => { useLanguage(lang, T); $('page').hidden = false; show(err); });
