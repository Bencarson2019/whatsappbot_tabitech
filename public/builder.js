// Drag-and-drop chatbot builder, for owners and managers. Helpers are in shared.js. The page only edits and draws the
// flow: checking it and running the phone preview are done by the server with the bot's own code (ingress/lib/flows.js).
const T = {
  fr: {
    save: 'Enregistrer', undo: 'Annuler', arrange: 'Ranger', blockTab: 'Bloc', tryTab: 'Essayer', restart: 'Recommencer', send: 'Envoyer', remove: 'Supprimer ce bloc', removeOption: 'Supprimer ce choix',
    newName: 'Nouveau chatbot', on: 'Actif', off: 'Désactivé', turnOn: 'Activer', turnOff: 'Désactiver', dirty: 'Non enregistré', saved: 'Enregistré.', savedOff: 'Enregistré. Le chatbot est désactivé : appuyez sur « Activer » quand il est prêt.',
    types: { start: 'Départ', message: 'Envoyer un message', question: 'Poser une question', form: 'Envoyer un formulaire', catalogue: 'Envoyer le catalogue', condition: 'Condition' }, add: (n) => `${n} : glissez ce bloc sur la page, ou appuyez pour l'ajouter`,
    hint: 'Glissez les blocs par leur titre. Tirez un rond vers un autre bloc pour les relier, ou vers un espace vide pour créer un message.',
    name: 'Nom du chatbot (pour vous)', keywords: 'Mots qui le lancent, séparés par des virgules (ex. : bonjour, prix)', anywhere: 'Lancer aussi quand le mot est au milieu d’une phrase', first: 'Lancer au tout premier message d’un nouveau client, quel qu’il soit',
    text: 'Texte du message', question: 'Question', insert: 'Insérer :', customerName: 'nom du client', options: 'Boutons (facultatif, 20 lettres max. chacun)', option: 'Texte du bouton', addOption: 'Ajouter un bouton', optionsHelp: 'Jusqu’à 3, ils s’affichent en boutons ; de 4 à 10, en liste.',
    goTo: 'Mène à', after: 'Ensuite', yes: 'Oui', no: 'Non', ends: { ai: "l'IA répond", staff: 'une personne répond' }, endAfter: "attendre ; l'IA répond à la suite", label: 'Étiquette donnée au client', noLabel: 'Aucune',
    saveAs: 'Garder la réponse sous ce nom (ex. : Quartier)', saveAsHelp: 'La réponse s’affiche dans la fiche du client, et peut servir dans vos messages, conditions et campagnes.',
    onNumber: 'Numéro WhatsApp', everyNumber: 'Tous vos numéros', numberOff: 'Numéro désactivé', onNumberHelp: 'Un chatbot fait pour un numéro passe avant ceux de tous les numéros.',
    test: 'Vérifier', tests: { field_is: 'une réponse contient un mot', field_known: 'une réponse est déjà connue', label: 'le client a une étiquette', hours: "c'est l'heure d'ouverture" }, field: 'Nom de la réponse', value: 'Mots, séparés par des virgules', from: 'De', to: 'À', days: ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'], hour: (h) => `${h} h`, cameroon: 'Heure du Cameroun.',
    rule: { field_is: (r) => `« ${r.field} » contient : ${r.value}`, field_known: (r) => `« ${r.field} » est déjà connu`, label: (_, l) => `Étiquette : ${l}`, hours: (r, d) => `${d}, de ${r.from} h à ${r.to} h` },
    catalogueText: 'Texte au-dessus du catalogue', catalogueDefault: 'Voici notre catalogue.', form: 'Formulaire', formText: 'Texte au-dessus du bouton (facultatif : sinon celui du formulaire)', afterForm: 'Une fois rempli', needForm: 'Créez d’abord un formulaire dans Automatisation, onglet Formulaires.', tryForm: 'Toucher ici pour le remplir (essai)', needLabel: "Créez d'abord une étiquette dans les réglages de la messagerie.", tryStart: 'Écrivez comme un client. Rien n’est envoyé.', tryPlaceholder: 'Votre message', tryAi: "Ici, l'IA répond avec vos documents.", tryStaff: 'Ici, une personne de votre équipe prend le relais.', trySaved: (f, v) => `Gardé : ${f} = ${v}`,
    errors: {
      bad_request: 'Donnez un nom au chatbot, et 30 mots au maximum.', limit: 'Nombre maximum de chatbots atteint. Supprimez-en un d’abord.', flow_steps: 'Ce bloc est incomplet : vérifiez le texte, les boutons (20 lettres max.) et le nom de la réponse.', flow_stop_word: 'STOP et les mots semblables servent à refuser les offres. Choisissez un autre mot.',
      flow_no_start: 'Dans le bloc Départ, indiquez au moins un mot, ou cochez « premier message ».', flow_same_option: 'Deux boutons de ce message ont le même texte.', flow_too_long: 'À partir de ce bloc, le bot enverrait plus de 5 messages sans attendre le client, ou tournerait en rond. Ajoutez une question ou des boutons.', too_many: '40 blocs au maximum.', flow_number: 'Le numéro choisi dans le bloc Départ est désactivé. Choisissez-en un autre.', no_form: 'Créez d’abord un formulaire.'
    }
  },
  en: {
    save: 'Save', undo: 'Undo', arrange: 'Tidy up', blockTab: 'Block', tryTab: 'Try it', restart: 'Start again', send: 'Send', remove: 'Delete this block', removeOption: 'Delete this button',
    newName: 'New chatbot', on: 'On', off: 'Off', turnOn: 'Turn on', turnOff: 'Turn off', dirty: 'Not saved', saved: 'Saved.', savedOff: 'Saved. The chatbot is off: press "Turn on" when it is ready.',
    types: { start: 'Start', message: 'Send message', question: 'Ask a question', form: 'Send a form', catalogue: 'Send the catalogue', condition: 'Condition' }, add: (n) => `${n}: drag this block onto the page, or press to add it`,
    hint: 'Drag blocks by their title. Pull a circle to another block to join them, or to an empty space to create a message.',
    name: 'Chatbot name (for you)', keywords: 'Words that start it, separated by commas (e.g. hello, price)', anywhere: 'Also start when the word is inside a sentence', first: 'Start on the very first message of a new customer, whatever it says',
    text: 'Message text', question: 'Question', insert: 'Insert:', customerName: "customer's name", options: 'Buttons (optional, 20 letters at most each)', option: 'Button text', addOption: 'Add a button', optionsHelp: 'Up to 3 show as buttons; 4 to 10 show as a list.',
    goTo: 'Leads to', after: 'Then', yes: 'Yes', no: 'No', ends: { ai: 'the AI answers', staff: 'a person answers' }, endAfter: 'wait; the AI answers what follows', label: 'Label given to the customer', noLabel: 'None',
    saveAs: 'Keep the answer under this name (e.g. Area)', saveAsHelp: "The answer shows in the customer's details, and can be used in your messages, conditions and campaigns.",
    onNumber: 'WhatsApp number', everyNumber: 'All your numbers', numberOff: 'Number switched off', onNumberHelp: 'A chatbot made for one number goes before those for all numbers.',
    test: 'Check whether', tests: { field_is: 'an answer contains a word', field_known: 'an answer is already known', label: 'the customer has a label', hours: 'it is opening time' }, field: 'Name of the answer', value: 'Words, separated by commas', from: 'From', to: 'To', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], hour: (h) => `${h}:00`, cameroon: 'Cameroon time.',
    rule: { field_is: (r) => `"${r.field}" contains: ${r.value}`, field_known: (r) => `"${r.field}" is already known`, label: (_, l) => `Label: ${l}`, hours: (r, d) => `${d}, ${r.from}:00 to ${r.to}:00` },
    catalogueText: 'Text above the catalogue', catalogueDefault: 'Here is our catalogue.', form: 'Form', formText: 'Text above the button (optional: otherwise the form’s own)', afterForm: 'Once filled in', needForm: 'First create a form in Automation, Forms tab.', tryForm: 'Press to fill it in (trial)', needLabel: 'First create a label in the inbox settings.', tryStart: 'Write as a customer would. Nothing is sent.', tryPlaceholder: 'Your message', tryAi: 'Here, the AI answers using your documents.', tryStaff: 'Here, someone from your team takes over.', trySaved: (f, v) => `Kept: ${f} = ${v}`,
    errors: {
      bad_request: 'Give the chatbot a name, and 30 words at most.', limit: 'Maximum number of chatbots reached. Delete one first.', flow_steps: 'This block is incomplete: check the text, the buttons (20 letters at most) and the name of the answer.', flow_stop_word: 'STOP and similar words are for refusing offers. Choose another word.',
      flow_no_start: 'In the Start block, give at least one word, or tick "first message".', flow_same_option: 'Two buttons of this message have the same text.', flow_too_long: 'From this block, the bot would send more than 5 messages without waiting for the customer, or go round in circles. Add a question or buttons.', too_many: '40 blocks at most.', flow_number: 'The number chosen in the Start block is switched off. Choose another one.', no_form: 'First create a form.'
    }
  }
};
const ICONS = { start: '▶', message: '✉', question: '?', form: '▤', catalogue: '🛒', condition: '⑂' };
const START = 'start';
const WIDTH = 230;
const MAX_STEPS = 40;

let flow = { name: '', keywords: '', match_anywhere: false, on_first_message: false, phone_number_id: null, steps: [] };
let flowId = new URLSearchParams(location.search).get('flow');
let isActive = false;
let dirty = false;
let selected = START;
let wrong = null; // the block the server refused
let past = []; // earlier versions, for Undo
let labels = [];
let forms = [];
let numbers = []; // the client's WhatsApp numbers in use
let catalogue = false; // the client has a WhatsApp catalogue (Automation, Sales tab)
let otherFields = []; // answers other chatbots of this client keep
let businessName = '';

const kind = (s) => s.type ?? 'message';
const stepById = (id) => flow.steps.find((s) => s.id === id);
const isStep = (next) => flow.steps.some((s) => s.id === next);
const labelName = (id) => labels.find((l) => l.id === id)?.name ?? '';
const fieldNames = () => [...new Set([...flow.steps.map((s) => s.save_as?.trim()).filter(Boolean), ...otherFields])];

/** The ways out of a block: { name, get, set }. What `get` returns is a block id, 'ai' or 'staff'. */
function portsOf(s) {
  if (kind(s) === 'condition') return ['yes', 'no'].map((k) => ({ name: t[k], get: () => s[k], set: (v) => { s[k] = v; } }));
  if (kind(s) === 'message' && s.options.length) return s.options.map((o) => ({ name: o.title || t.option, get: () => o.next, set: (v) => { o.next = v; } }));
  return [{ name: t.after, get: () => s.next ?? 'ai', set: (v) => { s.next = v; } }];
}

/** Remembers the flow as it is, runs the change, then draws everything again. */
function edit(fn) {
  remember();
  fn();
  render();
}
function remember() {
  past.push(JSON.stringify(flow));
  if (past.length > 50) past.shift();
  touched();
}
function touched() { dirty = true; wrong = null; renderTop(); }

function newStep(type, x, y) {
  if (flow.steps.length >= MAX_STEPS) { show(new ApiError('too_many')); return null; }
  let n = 1;
  while (stepById(`s${n}`)) n += 1;
  const base = { id: `s${n}`, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) };
  if (type === 'condition') return { ...base, type, rule: { test: 'hours', from: 8, to: 18, days: [1, 2, 3, 4, 5, 6] }, yes: 'ai', no: 'ai' };
  if (type === 'question') return { ...base, type, text: '', save_as: '', next: 'ai' };
  if (type === 'form') return { ...base, type, form_id: forms[0].id, text: '', next: 'ai' };
  if (type === 'catalogue') return { ...base, type, text: t.catalogueDefault, next: 'ai' };
  return { ...base, text: '', options: [] };
}
function addStep(type, x, y, connect) {
  if (type === 'form' && !forms.length) { show(new ApiError('no_form')); return; }
  const step = newStep(type, x, y);
  if (!step) return;
  edit(() => { flow.steps.push(step); connect?.(step.id); selected = step.id; });
  showSide('panel');
  $('panel').querySelector('textarea, select')?.focus();
}
function removeStep(id) {
  edit(() => {
    flow.steps = flow.steps.filter((s) => s.id !== id);
    for (const s of flow.steps) for (const p of portsOf(s)) if (p.get() === id) p.set('ai');
    selected = START;
  });
}
/** The first block is the one the Start block leads to. */
function setFirst(id) { flow.steps.sort((a, b) => (b.id === id) - (a.id === id)); }

// ---------------------------------------------------------------- drawing
function render() {
  renderTop();
  renderBoard();
  renderPanel();
}
function renderTop() {
  $('title').textContent = flow.name || t.newName;
  $('state').textContent = dirty ? t.dirty : isActive ? t.on : t.off;
  $('state').className = dirty || !isActive ? 'tag alert' : 'tag';
  $('switch').hidden = !flowId || dirty;
  $('switch').textContent = isActive ? t.turnOff : t.turnOn;
  $('undo').disabled = !past.length;
}

function describe(s) {
  if (kind(s) === 'form') return [forms.find((f) => f.id === s.form_id)?.name ?? '…', s.text].filter(Boolean).join(' : ');
  if (kind(s) !== 'condition') return s.text;
  const r = s.rule;
  return t.rule[r.test](r, r.test === 'hours' ? r.days.map((d) => t.days[d - 1]).join(' ') : labelName(r.label_id));
}
function portRow(id, port, index) {
  const row = el('div', 'port-row');
  const next = port.get();
  const joined = isStep(next);
  const dot = el('button', joined ? 'port used' : 'port');
  dot.type = 'button';
  dot.dataset.port = index;
  dot.tabIndex = -1; // with the keyboard, the panel's lists do the same
  dot.setAttribute('aria-label', `${port.name}: ${t.goTo}`);
  dot.addEventListener('pointerdown', (event) => dragLine(event, id, port));
  row.append(el('span', 'port-name', port.name), el('span', 'port-end', joined ? '' : t.ends[next] ?? ''), dot);
  return row;
}
const startPort = () => ({ name: t.after, get: () => flow.steps[0]?.id, set: setFirst });

function renderBlock(id, type, text, x, y, ports) {
  const block = el('div', 'block');
  block.dataset.id = id;
  block.tabIndex = 0;
  block.setAttribute('role', 'group');
  block.setAttribute('aria-label', `${t.types[type]}. ${text}`);
  block.classList.toggle('selected', id === selected);
  block.classList.toggle('wrong', id === wrong);
  block.style.left = `${x}px`;
  block.style.top = `${y}px`;
  const head = el('div', 'block-head');
  head.append(el('span', `icon ${type}`, ICONS[type]), el('span', '', t.types[type]));
  block.append(head, el('p', 'block-text', text), ...ports.map((p, i) => portRow(id, p, i)));
  head.addEventListener('pointerdown', (event) => dragBlock(event, id, block));
  block.addEventListener('click', () => select(id));
  block.addEventListener('keydown', (event) => blockKey(event, id));
  return block;
}
function renderBoard() {
  const focused = document.activeElement?.closest?.('.block')?.dataset.id;
  for (const b of $('sheet').querySelectorAll('.block')) b.remove();
  $('sheet').append(
    renderBlock(START, START, [flow.keywords, flow.on_first_message ? `(${t.first})` : ''].filter((x) => x.trim()).join(' '), 20, 20, [startPort()]),
    ...flow.steps.map((s) => renderBlock(s.id, kind(s), describe(s), s.x, s.y, portsOf(s)))
  );
  drawLines();
  if (focused) blockNode(focused)?.focus({ preventScroll: true });
}
const blockNode = (id) => $('sheet').querySelector(`.block[data-id="${id}"]`);

/** Position on the sheet, whatever the scrolling. */
function onSheet(event) {
  const box = $('sheet').getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}
function portPoint(id, index) {
  const block = blockNode(id);
  const row = block.querySelectorAll('.port-row')[index];
  return { x: block.offsetLeft + block.offsetWidth, y: block.offsetTop + row.offsetTop + row.offsetHeight / 2 };
}
function curve(a, b) {
  const bend = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`;
}
const svg = (tag, attrs) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};
function drawLines(loose) {
  const out = [];
  const line = (from, to) => out.push(svg('path', { d: curve(from, to) }), svg('circle', { cx: to.x, cy: to.y, r: 4 }));
  const all = [[START, [startPort()]], ...flow.steps.map((s) => [s.id, portsOf(s)])];
  for (const [id, ports] of all) {
    ports.forEach((p, i) => {
      const target = blockNode(p.get());
      if (target) line(portPoint(id, i), { x: target.offsetLeft, y: target.offsetTop + 20 });
    });
  }
  if (loose) line(loose.from, loose.to);
  $('lines').replaceChildren(...out);
  $('sheet').style.width = `${Math.max(0, ...flow.steps.map((s) => s.x)) + WIDTH + 200}px`;
  $('sheet').style.height = `${Math.max(0, ...flow.steps.map((s) => s.y)) + 500}px`;
}

/** Puts blocks in columns, following the lines from the start. */
function arrange() {
  const column = new Map();
  let row = flow.steps.slice(0, 1).map((s) => s.id);
  for (let depth = 0; row.length; depth += 1) {
    for (const id of row) column.set(id, depth);
    row = [...new Set(row.flatMap((id) => portsOf(stepById(id)).map((p) => p.get())))].filter((id) => isStep(id) && !column.has(id));
  }
  const last = Math.max(-1, ...column.values()) + 1;
  const bottom = [];
  for (const s of flow.steps) {
    const c = column.get(s.id) ?? last; // not joined to anything yet
    s.x = 20 + (WIDTH + 70) * (c + 1);
    s.y = bottom[c] ?? 20;
    bottom[c] = s.y + (blockNode(s.id)?.offsetHeight ?? 160) + 30;
  }
}

// ---------------------------------------------------------------- dragging (mouse, pen and finger)
/** Follows one pointer until it is released. `end` gets the last event, or null when the drag was interrupted. */
function follow(event, move, end) {
  if (event.button > 0) return;
  event.preventDefault();
  const start = { x: event.clientX, y: event.clientY };
  let moved = false;
  const onMove = (e) => {
    if (e.pointerId !== event.pointerId) return;
    if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
    moved = true;
    move(e);
  };
  const stop = (e) => {
    if (e.pointerId !== event.pointerId) return;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', stop);
    document.removeEventListener('pointercancel', stop);
    end(e.type === 'pointerup' ? e : null, moved);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);
}
const overBoard = (event) => $('board').contains(document.elementFromPoint(event.clientX, event.clientY));

function dragBlock(event, id, block) {
  const step = stepById(id);
  if (!step) return; // the Start block stays in its corner
  const grab = onSheet(event);
  const from = { x: step.x, y: step.y };
  let saved = false;
  follow(event, (e) => {
    if (!saved) { remember(); saved = true; }
    const at = onSheet(e);
    step.x = Math.max(0, Math.round(from.x + at.x - grab.x));
    step.y = Math.max(0, Math.round(from.y + at.y - grab.y));
    block.style.left = `${step.x}px`;
    block.style.top = `${step.y}px`;
    drawLines();
  }, () => { block.focus({ preventScroll: true }); });
}
function dragLine(event, id, port) {
  const from = portPoint(id, Number(event.currentTarget.dataset.port));
  const under = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('.block');
  const mark = (node) => { for (const b of $('sheet').querySelectorAll('.block')) b.classList.toggle('target', b === node && b.dataset.id !== START); };
  follow(event, (e) => { mark(under(e)); drawLines({ from, to: onSheet(e) }); }, (e, moved) => {
    mark(null);
    drawLines();
    if (!e || !moved) return;
    const target = under(e)?.dataset.id;
    if (target && target !== START) edit(() => port.set(target));
    else if (!target && overBoard(e)) { const at = onSheet(e); addStep('message', at.x, at.y - 20, port.set); }
  });
}
function renderPalette() {
  $('palette').replaceChildren(...['message', 'question', 'form', ...(catalogue ? ['catalogue'] : []), 'condition'].map((type) => {
    const node = el('button');
    node.type = 'button';
    node.title = t.add(t.types[type]);
    node.append(el('span', `icon ${type}`, ICONS[type]), el('span', '', t.types[type]));
    let dragged = false;
    node.addEventListener('pointerdown', (event) => {
      dragged = false;
      let ghost = null;
      follow(event, (e) => {
        if (!ghost) { ghost = node.cloneNode(true); ghost.classList.add('ghost'); $('page').append(ghost); }
        ghost.style.left = `${e.clientX - 30}px`;
        ghost.style.top = `${e.clientY - 15}px`;
      }, (e, moved) => {
        ghost?.remove();
        dragged = moved;
        if (e && moved && overBoard(e)) { const at = onSheet(e); addStep(type, at.x - 30, at.y - 15); }
      });
    });
    node.addEventListener('click', () => {
      if (dragged) { dragged = false; return; }
      const b = $('board');
      addStep(type, b.scrollLeft + Math.max(20, b.clientWidth / 2 - WIDTH / 2) + (flow.steps.length % 5) * 24, b.scrollTop + 60 + (flow.steps.length % 5) * 24);
    });
    return node;
  }));
}
function blockKey(event, id) {
  if (event.target !== event.currentTarget) return;
  const step = stepById(id);
  const by = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
  if (event.key === 'Enter') { event.preventDefault(); select(id); $('panel').querySelector('input, textarea, select')?.focus(); }
  else if (step && event.key === 'Delete') removeStep(id);
  else if (step && by) { event.preventDefault(); edit(() => { step.x = Math.max(0, step.x + by[0]); step.y = Math.max(0, step.y + by[1]); }); }
}

// ---------------------------------------------------------------- the panel of the selected block
function select(id) {
  showSide('panel');
  if (id === selected && $('panel').childElementCount) return;
  selected = id;
  for (const b of $('sheet').querySelectorAll('.block')) b.classList.toggle('selected', b.dataset.id === id);
  renderPanel();
}
function field(name, control, className = '') {
  const label = el('label', className);
  label.append(el('span', '', name), control);
  return label;
}
/**
 * An input tied to a value. Typing changes the block on the page at once, but not the panel, so the cursor stays put;
 * one stay in a field is one step of Undo.
 */
function input(tag, value, set, attrs = {}) {
  const node = el(tag);
  Object.assign(node, attrs);
  if (node.type === 'checkbox') node.checked = value; else node.value = value;
  let kept = false;
  node.addEventListener('focus', () => { kept = false; });
  node.addEventListener('input', () => {
    if (!kept) { remember(); kept = true; }
    set(node.type === 'checkbox' ? node.checked : node.value);
    touched();
    renderBoard();
  });
  return node;
}
/** A list that changes what the panel shows. */
function choice(list, value, set) {
  const node = el('select');
  options(node, list);
  node.value = value;
  node.addEventListener('change', () => edit(() => set(node.value)));
  return node;
}
function targetChoice(from, port, waits) {
  const named = flow.steps.filter((s) => s.id !== from).map((s) => [s.id, `${t.types[kind(s)]} : ${(describe(s) || '…').slice(0, 30)}`]);
  return choice([['ai', waits ? t.endAfter : t.ends.ai], ['staff', t.ends.staff], ...named], port.get(), port.set);
}

function renderPanel() {
  const step = stepById(selected);
  const type = step ? kind(step) : START;
  const parts = [el('h2', '', t.types[type])];
  if (!step) parts.push(...startPanel());
  else if (type === 'condition') parts.push(...conditionPanel(step));
  else if (type === 'form') parts.push(...formPanel(step));
  else if (type === 'catalogue') parts.push(field(t.catalogueText, input('textarea', step.text, (v) => { step.text = v; }, { rows: 4, maxLength: 1024 })), field(t.after, targetChoice(step.id, portsOf(step)[0])));
  else parts.push(...messagePanel(step, type));
  if (step) parts.push(button(t.remove, 'link', () => removeStep(step.id)));
  $('panel').replaceChildren(...parts);
}
function startPanel() {
  const check = (name, key) => field(name, input('input', flow[key], (v) => { flow[key] = v; }, { type: 'checkbox' }), 'check');
  const boxes = [check(t.anywhere, 'match_anywhere'), check(t.first, 'on_first_message')];
  for (const b of boxes) b.prepend(b.lastChild); // the box before its text
  return [
    field(t.name, input('input', flow.name, (v) => { flow.name = v; }, { maxLength: 80 })),
    field(t.keywords, input('input', flow.keywords, (v) => { flow.keywords = v; }, { maxLength: 1000 })),
    ...boxes, ...numberChoice(), el('p', 'hint', t.hint)
  ];
}
/** Which number the chatbot is for. Only shown to a client with several. */
function numberChoice() {
  const gone = flow.phone_number_id && !numbers.some((n) => n.phone_number_id === flow.phone_number_id);
  if (numbers.length < 2 && !gone) return [];
  const list = [['', t.everyNumber], ...numbers.map((n) => [n.phone_number_id, numberName(n)]), ...(gone ? [[flow.phone_number_id, t.numberOff]] : [])];
  return [field(t.onNumber, choice(list, flow.phone_number_id ?? '', (v) => { flow.phone_number_id = v || null; })), el('p', 'hint', t.onNumberHelp)];
}
function messagePanel(step, type) {
  const text = input('textarea', step.text, (v) => { step.text = v; }, { rows: 5, maxLength: 1024 });
  const inserts = el('div', 'inserts');
  inserts.append(el('span', 'hint', t.insert), ...[['name', t.customerName], ...fieldNames().filter((f) => f !== step.save_as).map((f) => [f, f])].map(([key, name]) => button(name, '', () => {
    text.focus();
    text.setRangeText(`{{${key}}}`, text.selectionStart, text.selectionEnd, 'end');
    text.dispatchEvent(new Event('input'));
  })));
  const out = [field(type === 'question' ? t.question : t.text, text), inserts];
  if (type === 'question') {
    out.push(field(t.saveAs, input('input', step.save_as, (v) => { step.save_as = v; }, { maxLength: 40 })), el('p', 'hint', t.saveAsHelp));
  } else {
    out.push(el('strong', '', t.options), el('p', 'hint', t.optionsHelp));
    portsOf(step).forEach((port, i) => {
      const o = step.options[i];
      if (!o) return;
      const row = el('div', 'option');
      const title = input('input', o.title, (v) => { o.title = v; }, { maxLength: 20, placeholder: t.option });
      title.setAttribute('aria-label', t.option);
      const to = targetChoice(step.id, port);
      to.setAttribute('aria-label', t.goTo);
      const remove = button('×', 'link', () => edit(() => step.options.splice(i, 1)));
      remove.setAttribute('aria-label', t.removeOption);
      row.append(title, to, remove);
      out.push(row);
    });
    if (step.options.length < 10) out.push(button(t.addOption, '', () => {
      edit(() => step.options.push({ title: '', next: step.options.length ? 'ai' : step.next ?? 'ai' }));
      [...$('panel').querySelectorAll('.option input')].at(-1).focus();
    }));
  }
  if (!step.options?.length) out.push(field(t.after, targetChoice(step.id, portsOf(step)[0], type === 'message')));
  if (labels.length) out.push(field(t.label, choice([['', t.noLabel], ...labels.map((l) => [l.id, l.name])], step.label_id ?? '', (v) => { step.label_id = v || undefined; })));
  return out;
}
function formPanel(step) {
  const out = [
    forms.length ? field(t.form, choice(forms.map((f) => [f.id, f.name]), step.form_id, (v) => { step.form_id = v; })) : el('p', 'hint', t.needForm),
    field(t.formText, input('textarea', step.text ?? '', (v) => { step.text = v; }, { rows: 3, maxLength: 1024 })),
    field(t.afterForm, targetChoice(step.id, portsOf(step)[0]))
  ];
  if (labels.length) out.push(field(t.label, choice([['', t.noLabel], ...labels.map((l) => [l.id, l.name])], step.label_id ?? '', (v) => { step.label_id = v || undefined; })));
  return out;
}
function conditionPanel(step) {
  const r = step.rule;
  const fresh = {
    field_is: () => ({ test: 'field_is', field: fieldNames()[0] ?? '', value: '' }), field_known: () => ({ test: 'field_known', field: fieldNames()[0] ?? '' }),
    label: () => ({ test: 'label', label_id: labels[0]?.id }), hours: () => ({ test: 'hours', from: 8, to: 18, days: [1, 2, 3, 4, 5, 6] })
  };
  const out = [field(t.test, choice(Object.entries(t.tests), r.test, (v) => { step.rule = fresh[v](); }))];
  if (r.test === 'field_is' || r.test === 'field_known') out.push(field(t.field, choice([...new Set([r.field, ...fieldNames()])].map((f) => [f, f || t.choose]), r.field, (v) => { r.field = v; })));
  if (r.test === 'field_is') out.push(field(t.value, input('input', r.value, (v) => { r.value = v; }, { maxLength: 200 })));
  if (r.test === 'label') out.push(labels.length ? field(t.label, choice(labels.map((l) => [l.id, l.name]), r.label_id, (v) => { r.label_id = v; })) : el('p', 'hint', t.needLabel));
  if (r.test === 'hours') {
    const hours = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => [String(from + i), t.hour(from + i)]);
    const days = el('div', 'days');
    t.days.forEach((name, i) => {
      const box = field(name, input('input', r.days.includes(i + 1), (on) => { r.days = on ? [...r.days, i + 1].sort() : r.days.filter((d) => d !== i + 1); }, { type: 'checkbox' }), 'check');
      box.prepend(box.lastChild);
      days.append(box);
    });
    out.push(field(t.from, choice(hours(0, 23), String(r.from), (v) => { r.from = Number(v); if (r.to <= r.from) r.to = r.from + 1; })),
      field(t.to, choice(hours(r.from + 1, 24), String(r.to), (v) => { r.to = Number(v); })), days, el('p', 'hint', t.cameroon));
  }
  const [yes, no] = portsOf(step);
  out.push(field(t.yes, targetChoice(step.id, yes)), field(t.no, targetChoice(step.id, no)));
  return out;
}

// ---------------------------------------------------------------- saving
const forServer = () => ({ ...flow, keywords: flow.keywords.split(/[,;]/) });
/** Shows the block the server refused, next to the message. */
function pointAt(err) {
  if (err.code !== 'flow_no_start' && err.code !== 'flow_stop_word' && err.code !== 'flow_number' && err.code !== 'bad_request' && !err.step) return;
  wrong = err.step ?? START;
  selected = wrong;
  showSide('panel');
  render();
  blockNode(wrong)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const attempt = (node, fn) => busy(node, async () => { try { await fn(); } catch (err) { pointAt(err); throw err; } });

$('save').addEventListener('click', () => attempt($('save'), async () => {
  const sent = JSON.stringify(flow);
  if (flowId) await api('PUT', `/flows/${flowId}`, forServer());
  else {
    flowId = (await api('POST', '/flows', { ...forServer(), is_active: false })).id;
    history.replaceState(null, '', `/builder?flow=${flowId}`);
  }
  dirty = JSON.stringify(flow) !== sent; // changed again while saving
  wrong = null;
  render();
  success(isActive ? t.saved : t.savedOff);
}));
$('switch').addEventListener('click', () => busy($('switch'), async () => {
  await api('POST', `/flows/${flowId}/active`, { on: !isActive });
  isActive = !isActive;
  renderTop();
  success(t.saved);
}));
$('undo').addEventListener('click', () => {
  flow = JSON.parse(past.pop());
  if (selected !== START && !stepById(selected)) selected = START;
  touched();
  render();
});
$('arrange').addEventListener('click', () => edit(arrange));
$('panel').addEventListener('submit', (event) => event.preventDefault());
window.addEventListener('beforeunload', (event) => { if (dirty) event.preventDefault(); });

// ---------------------------------------------------------------- phone preview
let talk = null;
function showSide(id) {
  for (const b of $('side-tabs').children) { b.setAttribute('aria-pressed', String(b.dataset.side === id)); $(b.dataset.side).hidden = b.dataset.side !== id; }
}
for (const b of $('side-tabs').children) b.addEventListener('click', () => { showSide(b.dataset.side); if (b.dataset.side === 'phone' && !talk) restart(); });

function bubble(className, text) {
  const node = el('p', className, text);
  $('chat').append(node);
  $('chat').scrollTop = $('chat').scrollHeight;
  return node;
}
function restart() {
  talk = { fields: {}, labels: [], first: true };
  $('chat').replaceChildren();
  bubble('note', t.tryStart);
  $('say').elements.text.value = flow.keywords.split(/[,;]/)[0].trim();
}
async function say(text, option) {
  for (const b of $('chat').querySelectorAll('.tap')) b.disabled = true;
  const r = await api('POST', '/flows/try', { flow: forServer(), text, option, step: talk.step, fields: talk.fields, labels: talk.labels, first: talk.first, filled: option === 'filled' });
  bubble('bubble me', text);
  if (r.save) { talk.fields[r.save.field] = r.save.value; bubble('note', t.trySaved(r.save.field, r.save.value)); }
  talk = { ...talk, first: false, step: r.messages.at(-1)?.step, labels: [...talk.labels, ...r.labels] };
  for (const m of r.messages) {
    bubble('bubble', m.text);
    m.options.forEach((title, i) => $('chat').append(button(title, 'tap', (event) => attempt(event.target, () => say(title, i)))));
    if (m.form) $('chat').append(button(`${m.form} · ${t.tryForm}`, 'tap', (event) => attempt(event.target, () => say(m.form, 'filled'))));
  }
  for (const id of r.labels) bubble('note', `${t.label} : ${labelName(id)}`);
  if (r.staff) bubble('note', t.tryStaff);
  if (r.ai) bubble('note', t.tryAi);
  $('chat').scrollTop = $('chat').scrollHeight;
}
$('restart').addEventListener('click', restart);
$('say').addEventListener('submit', (event) => {
  event.preventDefault();
  const box = event.target.elements.text;
  attempt(event.target.querySelector('button'), async () => { await say(box.value.trim()); box.value = ''; });
});

// ---------------------------------------------------------------- start
function applyLanguage(next) {
  useLanguage(next, T);
  $('phone-name').textContent = businessName;
  $('say').elements.text.placeholder = t.tryPlaceholder;
  $('say').elements.text.setAttribute('aria-label', t.tryPlaceholder);
  renderPalette();
  render();
}
$('lang').addEventListener('click', () => {
  applyLanguage(lang === 'fr' ? 'en' : 'fr');
  if (talk) restart();
  api('POST', '/me/language', { language: lang }).catch(() => {});
});
(async () => {
  const me = await api('GET', '/me');
  if (me.role === 'agent') return location.assign('/inbox');
  lang = me.language === 'en' ? 'en' : 'fr';
  businessName = me.business_name;
  const [setup, { flows }] = await Promise.all([api('GET', '/setup'), api('GET', '/automation')]);
  labels = setup.labels;
  forms = setup.forms;
  numbers = setup.numbers.filter((n) => n.is_active);
  catalogue = setup.catalogue;
  otherFields = [...new Set(flows.flatMap((f) => f.steps.map((s) => s.save_as)).filter(Boolean))];
  const found = flows.find((f) => f.id === flowId);
  if (flowId && !found) { flowId = null; history.replaceState(null, '', '/builder'); }
  if (found) {
    isActive = found.is_active;
    flow = { name: found.name, keywords: found.keywords.join(', '), match_anywhere: found.match_anywhere, on_first_message: found.on_first_message, phone_number_id: found.phone_number_id, steps: found.steps };
  } else {
    flow.steps = [{ id: 's1', x: 320, y: 20, text: '', options: [] }];
  }
  const placed = flow.steps.every((s) => Number.isFinite(s.x));
  if (!placed) for (const s of flow.steps) Object.assign(s, { x: 0, y: 0 });
  $('page').hidden = false;
  applyLanguage(lang);
  if (!placed) { arrange(); render(); } // ready-made menus have no positions yet
  return null;
})().catch((err) => { useLanguage(lang, T); $('page').hidden = false; show(err); });
