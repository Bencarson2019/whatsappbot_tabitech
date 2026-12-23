// Documents for the AI, chat menus, follow-ups and settings, for owners and managers. Helpers are in shared.js.
const T = {
  fr: {
    campaigns: 'Campagnes', documents: 'Documents', flows: 'Menus', followups: 'Relances', settings: 'Équipe et Pabbly', save: 'Enregistrer', remove: 'Supprimer', edit: 'Modifier', none: 'Rien ici pour le moment.',
    on: 'Actif', off: 'Désactivé', turnOn: 'Activer', turnOff: 'Désactiver', saved: 'Enregistré.', deleted: 'Supprimé.',
    documentsHelp: "Ajoutez vos tarifs, horaires, conditions et questions fréquentes. L'IA y cherche ses réponses. Mettez un document à jour en le supprimant puis en le rajoutant.",
    file: 'Fichier PDF, Word (.docx), Excel (.xlsx) ou texte, 10 Mo au maximum', addFile: 'Ajouter le document', writeDocument: 'Écrire un document ici', title: 'Titre', text: 'Texte',
    chars: (n) => `${n} caractères lus`, see: "Voir ce que l'IA lit", added: 'Document ajouté. L’IA l’utilise dès maintenant.',
    flowsHelp: "Un menu répond toujours la même chose quand un client écrit un mot précis. C'est facultatif : l'IA répond à tout le reste, sans mot spécial. N'y proposez pas d'alcool, de tabac ni de médicaments : WhatsApp peut bloquer votre numéro.",
    readyMade: 'Partir de menus prêts à l’emploi pour votre activité', addSet: 'Ajouter', setAdded: 'Deux menus ajoutés, en français et en anglais. Lisez-les, modifiez-les, puis activez-les.',
    types: { school: 'École', clinic: 'Clinique, santé', shop: 'Boutique, commerce', online_shop: 'Boutique en ligne', hardware: 'Quincaillerie', insurance: 'Assurance', interior_design: 'Décoration, aménagement intérieur', real_estate: 'Immobilier', accounting: "Comptabilité, fiscalité, création d'entreprise", restaurant: 'Restaurant', services: 'Autres services', general: 'Général' },
    newFlow: 'Nouveau menu', flowName: 'Nom du menu (pour vous)', keywords: 'Mots qui le déclenchent, séparés par des virgules (ex. : prix, tarif)', matchAnywhere: 'Déclencher aussi quand le mot est au milieu d’une phrase', onFirst: 'Déclencher au tout premier message d’un nouveau client, quel qu’il soit',
    step: (n) => (n === 1 ? 'Message 1 (envoyé en premier)' : `Message ${n}`), addStep: 'Ajouter un message', stepText: 'Texte du message', option: 'Choix proposé (20 lettres max.)', addOption: 'Ajouter un choix', goTo: 'Ce choix mène à',
    next: { ai: "L'IA répond", staff: 'Une personne répond', step: (n) => `Message ${n}` }, stepLabel: 'Étiquette donnée au client', noLabel: 'Aucune',
    starts: (k, first) => [k.length ? `Mots : ${k.join(', ')}` : null, first ? 'premier message' : null].filter(Boolean).join(' · '),
    followupsHelp: 'Une relance écrit toute seule à un client. Elle s’arrête dès qu’il y répond, et le même client ne la reçoit qu’une fois par mois.',
    newFollowup: 'Nouvelle relance', followupName: 'Nom de la relance (pour vous)', startsOn: 'Commencer quand', startTypes: { silence: "le client ne répond plus au bot", label: 'le client reçoit une étiquette' }, label: 'Étiquette',
    message: (n) => `Message ${n}`, addMessage: 'Ajouter un message', after: (n) => (n === 1 ? 'Délai' : 'Délai après le message précédent'), units: { 60: 'heure(s)', 1440: 'jour(s)' }, content: 'Contenu', plainText: 'Texte libre (moins de 23 heures en tout)', templateName: (n) => `Modèle : ${n}`,
    templateHint: "Après 24 heures de silence, WhatsApp n'accepte que les modèles approuvés, envoyés aux clients qui ont accepté vos offres.",
    hours: (a, b) => `Les relances partent entre ${a} h et ${b} h, heure du Cameroun, et jamais pendant qu'un collègue s'occupe du client.`,
    startFollowup: 'Enregistrer et activer', numbers: (f) => `${f.waiting} en attente · ${f.sent} envoyée(s) · ${f.answered} client(s) ont répondu${f.failed ? ` · ${f.failed} échec(s)` : ''}`, delay: (m) => (m % 1440 ? `${Math.round(m / 6) / 10} h` : `${m / 1440} j`),
    shareTitle: "Partage des clients dans l'équipe", shareChats: 'Quand le bot demande une personne, confier le client à un collègue disponible, chacun son tour',
    shareHelp: "Si ce collègue n'ouvre pas la conversation dans les 10 minutes, toute l'équipe est de nouveau prévenue. Chacun peut se déclarer absent dans la messagerie.", available: 'Disponible', away: 'Absent', setAway: 'Marquer absent', setAvailable: 'Marquer disponible',
    eventsTitle: 'Lien avec Pabbly Connect (facultatif)', eventsHelp: "Envoie un signal à votre scénario Pabbly pour : nouveau client, client qui attend une personne, étiquette ajoutée, accord ou refus des offres. Le nom et le numéro du client sont transmis à Pabbly, avec son dernier message quand il attend une personne.",
    eventsUrl: 'Adresse « Webhook » donnée par Pabbly (vide = désactivé)', eventsError: (e) => `Dernier envoi refusé (${e}). Vérifiez l’adresse et que le scénario Pabbly est actif.`, secret: 'Clé de signature (pour un développeur)', secretHelp: 'Chaque envoi porte X-WA-Desk-Signature : sha256 du contenu avec cette clé.',
    blocked: { plan: 'Les relances ne sont pas incluses dans votre formule. Contactez Tabitech pour changer de formule.', unpaid: 'Votre abonnement est en attente de paiement. Les relances reprendront après le paiement.', no_account: "Sans votre propre compte WhatsApp Business, seules les relances en texte libre, dans les 24 heures, sont possibles." },
    errors: {
      document_type: 'Ce type de fichier ne peut pas être lu. Utilisez un PDF, un .docx, un .xlsx ou un fichier texte.', document_unreadable: 'Ce fichier n’a pas pu être lu. Il est peut-être protégé ou abîmé.', document_empty: "Aucun texte trouvé. Un document scanné est une image : l'IA ne peut pas le lire. Écrivez son contenu ici.",
      document_long: 'Document trop long (plus de 200 000 caractères). Divisez-le.', document_large: 'Fichier trop lourd : 10 Mo au maximum.', name_taken: 'Un document porte déjà ce nom. Supprimez l’ancien d’abord.', limit: 'Nombre maximum atteint. Supprimez-en un d’abord.',
      flow_steps: 'Vérifiez chaque message : un texte, et des choix de 20 lettres au maximum.', flow_stop_word: 'STOP et les mots semblables servent à refuser les offres. Choisissez un autre mot.', flow_no_start: 'Indiquez au moins un mot, ou cochez « premier message ».', flow_same_option: 'Deux choix du même message ont le même nom.',
      followup_delay: 'Le délai doit être entre 10 minutes et 90 jours.', followup_needs_template: 'Un texte libre doit partir dans les 23 heures. Pour plus tard, choisissez un modèle.', events_url: 'Seules les adresses https de pabbly.com sont acceptées.'
    }
  },
  en: {
    campaigns: 'Campaigns', documents: 'Documents', flows: 'Menus', followups: 'Follow-ups', settings: 'Team and Pabbly', save: 'Save', remove: 'Delete', edit: 'Edit', none: 'Nothing here yet.',
    on: 'On', off: 'Off', turnOn: 'Turn on', turnOff: 'Turn off', saved: 'Saved.', deleted: 'Deleted.',
    documentsHelp: 'Add your prices, hours, conditions and common questions. The AI looks for its answers there. To update a document, delete it and add it again.',
    file: 'PDF, Word (.docx), Excel (.xlsx) or text file, 10 MB at most', addFile: 'Add document', writeDocument: 'Write a document here', title: 'Title', text: 'Text',
    chars: (n) => `${n} characters read`, see: 'See what the AI reads', added: 'Document added. The AI uses it from now on.',
    flowsHelp: 'A menu always gives the same answer when a customer writes a set word. It is optional: the AI answers everything else, with no special words. Do not offer alcohol, tobacco or medicines in it: WhatsApp may block your number.',
    readyMade: 'Start from ready-made menus for your business', addSet: 'Add', setAdded: 'Two menus added, in French and English. Read them, change them, then turn them on.',
    types: { school: 'School', clinic: 'Clinic, healthcare', shop: 'Shop, retail', online_shop: 'Online shop', hardware: 'Hardware store', insurance: 'Insurance', interior_design: 'Interior design, decoration', real_estate: 'Real estate', accounting: 'Accounting, tax, business registration', restaurant: 'Restaurant', services: 'Other services', general: 'General' },
    newFlow: 'New menu', flowName: 'Menu name (for you)', keywords: 'Words that start it, separated by commas (e.g. price, cost)', matchAnywhere: 'Also start when the word is inside a sentence', onFirst: 'Start on the very first message of a new customer, whatever it says',
    step: (n) => (n === 1 ? 'Message 1 (sent first)' : `Message ${n}`), addStep: 'Add a message', stepText: 'Message text', option: 'Choice offered (20 letters at most)', addOption: 'Add a choice', goTo: 'This choice leads to',
    next: { ai: 'The AI answers', staff: 'A person answers', step: (n) => `Message ${n}` }, stepLabel: 'Label given to the customer', noLabel: 'None',
    starts: (k, first) => [k.length ? `Words: ${k.join(', ')}` : null, first ? 'first message' : null].filter(Boolean).join(' · '),
    followupsHelp: 'A follow-up writes to a customer by itself. It stops as soon as they reply to it, and the same customer gets it only once a month.',
    newFollowup: 'New follow-up', followupName: 'Follow-up name (for you)', startsOn: 'Start when', startTypes: { silence: 'the customer stops answering the bot', label: 'the customer gets a label' }, label: 'Label',
    message: (n) => `Message ${n}`, addMessage: 'Add a message', after: (n) => (n === 1 ? 'Delay' : 'Delay after the previous message'), units: { 60: 'hour(s)', 1440: 'day(s)' }, content: 'Content', plainText: 'Free text (less than 23 hours in total)', templateName: (n) => `Template: ${n}`,
    templateHint: 'After 24 hours of silence, WhatsApp only accepts approved templates, sent to customers who agreed to your offers.',
    hours: (a, b) => `Follow-ups go out between ${a}:00 and ${b}:00, Cameroon time, and never while a colleague is handling the customer.`,
    startFollowup: 'Save and turn on', numbers: (f) => `${f.waiting} waiting · ${f.sent} sent · ${f.answered} customer(s) answered${f.failed ? ` · ${f.failed} failed` : ''}`, delay: (m) => (m % 1440 ? `${Math.round(m / 6) / 10} h` : `${m / 1440} d`),
    shareTitle: 'Sharing customers in the team', shareChats: 'When the bot asks for a person, give the customer to an available colleague, each in turn',
    shareHelp: 'If that colleague does not open the chat within 10 minutes, the whole team is alerted again. Everyone can set themselves away in the inbox.', available: 'Available', away: 'Away', setAway: 'Set away', setAvailable: 'Set available',
    eventsTitle: 'Link with Pabbly Connect (optional)', eventsHelp: "Sends a signal to your Pabbly workflow for: new customer, customer waiting for a person, label added, offers accepted or refused. The customer's name and number are passed to Pabbly, with their last message when they are waiting for a person.",
    eventsUrl: 'Webhook address from Pabbly (empty = off)', eventsError: (e) => `The last signal was refused (${e}). Check the address and that the Pabbly workflow is on.`, secret: 'Signing key (for a developer)', secretHelp: 'Each signal carries X-WA-Desk-Signature: sha256 of the content with this key.',
    blocked: { plan: 'Follow-ups are not part of your plan. Contact Tabitech to change plan.', unpaid: 'Your subscription is waiting for payment. Follow-ups continue once it is paid.', no_account: 'Without your own WhatsApp Business account, only free-text follow-ups within 24 hours are possible.' },
    errors: {
      document_type: 'This type of file cannot be read. Use a PDF, .docx, .xlsx or text file.', document_unreadable: 'This file could not be read. It may be protected or damaged.', document_empty: 'No text found. A scanned document is a picture: the AI cannot read it. Write its content here instead.',
      document_long: 'Document too long (over 200,000 characters). Split it.', document_large: 'File too large: 10 MB at most.', name_taken: 'A document already has this name. Delete the old one first.', limit: 'Maximum number reached. Delete one first.',
      flow_steps: 'Check each message: a text, and choices of 20 letters at most.', flow_stop_word: 'STOP and similar words are for refusing offers. Choose another word.', flow_no_start: 'Give at least one word, or tick "first message".', flow_same_option: 'Two choices of the same message have the same name.',
      followup_delay: 'The delay must be between 10 minutes and 90 days.', followup_needs_template: 'Free text must go out within 23 hours. For later, choose a template.', events_url: 'Only https addresses at pabbly.com are accepted.'
    }
  }
};

let data = { documents: [], flows: [], followups: [], team: [], settings: {}, hours: [8, 20], business_types: [], blocked: null };
let labels = [];
let fields = [];
let templates = null;
let editing = null; // id of the menu being changed; null = a new one

/** A label, or a select or input with a visible name. */
function field(name, control, className = '') {
  const label = el('label', className);
  label.append(el('span', '', name), control);
  return label;
}
const labelOptions = () => [['', t.noLabel], ...labels.map((l) => [l.id, l.name])];

async function load() {
  data = await api('GET', '/automation');
  render();
}
$('lang').addEventListener('click', () => {
  // Read half-written forms before the texts change, then draw them again.
  const flow = $('flow-form').hidden ? null : readFlow();
  const messages = $('followup-form').hidden ? null : readMessages();
  useLanguage(lang === 'fr' ? 'en' : 'fr', T);
  render();
  if (flow) renderSteps(flow.steps);
  if (messages) renderMessages(messages);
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
    const li = card(f.name, f.is_active, [t.starts(f.keywords, f.on_first_message)]);
    li.append(el('p', 'pre', [f.steps[0].text, ...f.steps[0].options.map((o) => `• ${o.title}`)].join('\n')),
      switchButton(`/flows/${f.id}`, f.is_active), button(t.edit, '', () => openFlow(f)), deleteButton(`/flows/${f.id}`));
    return li;
  }));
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

function readFlow() {
  const f = $('flow-form').elements;
  return {
    name: f.name.value, keywords: f.keywords.value.split(/[,;]/), match_anywhere: f.match_anywhere.checked, on_first_message: f.on_first_message.checked,
    steps: [...$('steps').children].map((box) => ({
      id: box.dataset.id, text: box.querySelector('textarea').value, label_id: box.querySelector('.step-label')?.value || undefined,
      options: [...box.querySelectorAll('.option')].map((row) => ({ title: row.querySelector('input').value, next: row.querySelector('select').value }))
    }))
  };
}
/** Draws the steps again after a message or a choice was added or removed. */
function renderSteps(steps) {
  const redraw = (fn) => { const now = readFlow().steps; fn(now); renderSteps(now); };
  $('steps').replaceChildren(...steps.map((s, i) => {
    const box = el('fieldset');
    box.dataset.id = s.id;
    const text = el('textarea');
    text.rows = 3;
    text.maxLength = 1024;
    text.required = true;
    text.value = s.text;
    box.append(el('legend', '', t.step(i + 1)), field(t.stepText, text));
    s.options.forEach((o, n) => {
      const row = el('div', 'row option');
      const title = el('input');
      title.maxLength = 20;
      title.required = true;
      title.value = o.title;
      title.placeholder = t.option;
      title.setAttribute('aria-label', t.option);
      const next = el('select');
      next.setAttribute('aria-label', t.goTo);
      options(next, [['ai', t.next.ai], ['staff', t.next.staff], ...steps.map((x, k) => [x.id, t.next.step(k + 1)]).filter(([id]) => id !== s.id)]);
      next.value = o.next;
      const remove = button('×', 'link', () => redraw((now) => now[i].options.splice(n, 1)));
      remove.setAttribute('aria-label', t.remove);
      row.append(title, next, remove);
      box.append(row);
    });
    if (s.options.length < 10) box.append(button(t.addOption, 'link', () => redraw((now) => now[i].options.push({ title: '', next: 'ai' }))));
    if (labels.length) {
      const label = el('select', 'step-label');
      options(label, labelOptions());
      label.value = s.label_id && labels.some((l) => l.id === s.label_id) ? s.label_id : '';
      box.append(field(t.stepLabel, label));
    }
    if (i) {
      box.append(button(t.remove, 'link', () => redraw((now) => {
        now.splice(i, 1);
        for (const x of now) for (const o of x.options) if (o.next === s.id) o.next = 'ai';
      })));
    }
    return box;
  }));
  $('add-step').hidden = steps.length >= 20;
}
function openFlow(flow) {
  editing = flow?.id ?? null;
  const f = $('flow-form').elements;
  f.name.value = flow?.name ?? '';
  f.keywords.value = (flow?.keywords ?? []).join(', ');
  f.match_anywhere.checked = flow?.match_anywhere ?? false;
  f.on_first_message.checked = flow?.on_first_message ?? false;
  renderSteps(flow?.steps ?? [{ id: 's1', text: '', options: [] }]);
  $('flow-form').hidden = false;
  $('new-flow').hidden = true;
  f.name.focus();
}
function closeFlow() { $('flow-form').hidden = true; $('new-flow').hidden = false; }
$('new-flow').addEventListener('click', () => openFlow(null));
$('close-flow').addEventListener('click', closeFlow);
$('add-step').addEventListener('click', () => {
  const { steps } = readFlow();
  const used = new Set(steps.map((s) => s.id));
  let n = 1;
  while (used.has(`s${n}`)) n += 1;
  renderSteps([...steps, { id: `s${n}`, text: '', options: [] }]);
  $('steps').lastElementChild.querySelector('textarea').focus();
});
$('flow-form').addEventListener('submit', (event) => {
  event.preventDefault();
  change(event.target.querySelector('[type=submit]'), async () => {
    await api(editing ? 'PUT' : 'POST', editing ? `/flows/${editing}` : '/flows', readFlow());
    closeFlow();
  }, t.saved);
});

// ---------------------------------------------------------------- follow-ups
const usable = () => (templates ?? []).filter((x) => x.status === 'APPROVED' && x.supported);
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
  labels = (await api('GET', '/setup')).labels;
  $('page').hidden = false;
  return load();
})().catch((err) => { useLanguage(lang, T); $('page').hidden = false; show(err); });
