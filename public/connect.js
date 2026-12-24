// Links the client's own WhatsApp number (owners only) through Meta's signup window. Uses the inbox session (HttpOnly
// cookie, never read here). Meta's window gives this page a short-lived code; the access key itself only ever exists on
// the server.
const T = {
  fr: {
    inbox: 'Messagerie', title: 'Vos numéros WhatsApp', connect: 'Connecter mon numéro WhatsApp', again: 'Ajouter un numéro ou se reconnecter',
    connectTitle: 'Connecter votre numéro', againTitle: 'Reconnecter ou ajouter un numéro', loading: 'Chargement…', working: 'Connexion en cours. Ne fermez pas cette page…',
    before: 'Avant de commencer, préparez :', needFacebook: "Un compte Facebook qui gère votre entreprise. Si votre entreprise n'est pas encore sur Meta, vous pourrez la créer en chemin.",
    needNumber: "Le numéro de téléphone du bot, avec le téléphone à portée de main pour recevoir un code. Ce numéro ne doit pas être utilisé dans l'application WhatsApp ou WhatsApp Business.",
    needCard: 'Une carte bancaire pour les frais de messages de Meta, à ajouter à la fin.',
    windowHelp: "Une fenêtre de Meta s'ouvre. Nous ne voyons jamais votre mot de passe Facebook ni votre carte.",
    off: "La connexion en ligne n'est pas encore disponible. Contactez Tabitech : WhatsApp +237 675 611 846.",
    used: (n, max) => `Votre formule comprend ${max} numéros, sans supplément. Vous en utilisez ${n}.`, full: 'Pour en ajouter un, passez à une formule supérieure ou contactez Tabitech.', reconnect: 'Se reconnecter à Meta',
    sameAccount: "Vos numéros doivent être dans le même compte WhatsApp Business chez Meta. Meta en accepte 2 au début, puis 20 une fois votre entreprise vérifiée.",
    addByTabitech: 'Pour ajouter un numéro, contactez Tabitech : WhatsApp +237 675 611 846.',
    numberName: 'Nom du numéro (ex. : Ventes)', save: 'Enregistrer', main: 'Principal', makeMain: 'Choisir comme numéro principal', mainHelp: "Le numéro principal est proposé en premier pour vos campagnes. Le bot répond toujours depuis le numéro auquel le client a écrit.", changed: 'Enregistré.',
    cardTitle: 'Dernière étape : votre carte chez Meta', cardHelp: 'Ajoutez un moyen de paiement à votre compte WhatsApp. Sans carte, Meta peut arrêter les réponses du bot. Si la carte est déjà enregistrée, il n’y a rien à faire.',
    cardLink: 'Ouvrir WhatsApp Manager', testHelp: "Pour essayer, écrivez à votre numéro depuis un autre téléphone. Le bot répond et la conversation s'affiche dans la messagerie.",
    state: { ready: 'Connecté', unfinished: 'À terminer', lost: 'Accès perdu', unknown: 'État inconnu', managed: 'Installé par Tabitech' },
    stateHelp: {
      unfinished: "Le numéro est enregistré, mais Meta ne l'a pas encore activé.", lost: "Meta ne nous donne plus accès à ce compte : le bot ne peut plus répondre. Reconnectez-vous ci-dessous.",
      unknown: "Meta ne répond pas pour le moment. Actualisez la page dans quelques minutes."
    },
    finish: 'Terminer', pin: 'Code PIN à 6 chiffres', expires: (d) => `Meta demande de renouveler cet accès avant le ${d}. Reconnectez-vous ci-dessous avant cette date, sinon le bot s'arrêtera.`,
    ready: 'Votre numéro est connecté.',
    problem: {
      unfinished: 'Votre numéro est enregistré, mais une étape manque. Appuyez sur « Terminer ».',
      needs_pin: "Ce numéro a déjà un code PIN de vérification en deux étapes. Saisissez-le ci-dessous. Oublié ? Changez-le dans WhatsApp Manager, à la page du numéro.",
      wrong_pin: "Ce code PIN n'est pas le bon. Vérifiez-le : après plusieurs erreurs, Meta bloque les essais.",
      not_verified: "Meta n'a pas encore vérifié ce numéro. Reconnectez-vous ci-dessous et saisissez le code reçu par SMS ou par appel.",
      wait: 'Meta demande de patienter. Réessayez dans quelques minutes.', blocked_72h: 'Trop d’essais : Meta bloque ce numéro pendant 72 heures. Réessayez ensuite.'
    },
    errors: {
      canceled: "La fenêtre a été fermée avant la fin. Rien n'a été changé.", no_number: "Aucun numéro n'a été choisi dans la fenêtre de Meta. Recommencez et ajoutez votre numéro.",
      blocked: "La fenêtre de Meta n'a pas pu être chargée. Désactivez le bloqueur de publicités pour cette page, puis actualisez.",
      incomplete: "Meta n'a pas transmis le numéro. Recommencez et choisissez le même compte et le même numéro.",
      not_shared: "Ce numéro n'est pas dans le compte partagé avec nous. Recommencez et choisissez le bon compte.", taken: 'Ce numéro est déjà utilisé par un autre compte. Contactez Tabitech.',
      switched_off: 'Ce numéro a été désactivé par Tabitech. Contactez Tabitech.', other_account: 'Vous avez déjà un numéro dans un autre compte WhatsApp. Contactez Tabitech pour en changer.', number_limit: 'Votre formule ne comprend pas plus de numéros. Contactez Tabitech pour changer de formule.',
      signup_off: "La connexion en ligne n'est pas encore disponible. Contactez Tabitech.", forbidden: 'Seul le propriétaire peut faire cela.', rate: 'Trop de demandes. Patientez quelques minutes.',
      meta: 'Meta a refusé la demande ou ne répond pas. Réessayez.', network: 'Connexion perdue. Actualisez la page pour voir où vous en êtes.', other: 'Une erreur est survenue. Réessayez.'
    }
  },
  en: {
    inbox: 'Inbox', title: 'Your WhatsApp numbers', connect: 'Connect my WhatsApp number', again: 'Add a number or reconnect',
    connectTitle: 'Connect your number', againTitle: 'Reconnect or add a number', loading: 'Loading…', working: 'Connecting. Do not close this page…',
    before: 'Before you start, have ready:', needFacebook: 'A Facebook account that manages your business. If your business is not on Meta yet, you can create it on the way.',
    needNumber: 'The phone number for the bot, with the phone nearby to receive a code. This number must not be in use in the WhatsApp or WhatsApp Business app.',
    needCard: "A bank card for Meta's message fees, to add at the end.",
    windowHelp: 'A window from Meta opens. We never see your Facebook password or your card.',
    off: 'Connecting online is not available yet. Contact Tabitech: WhatsApp +237 675 611 846.',
    used: (n, max) => `Your plan includes ${max} numbers at no extra charge. You are using ${n}.`, full: 'To add one, move to a larger plan or contact Tabitech.', reconnect: 'Reconnect with Meta',
    sameAccount: 'Your numbers must be in the same WhatsApp Business account at Meta. Meta accepts 2 at first, then 20 once your business is verified.',
    addByTabitech: 'To add a number, contact Tabitech: WhatsApp +237 675 611 846.',
    numberName: 'Name of the number (e.g. Sales)', save: 'Save', main: 'Main', makeMain: 'Make this the main number', mainHelp: 'The main number is offered first for your campaigns. The bot always answers from the number the customer wrote to.', changed: 'Saved.',
    cardTitle: 'Last step: your card at Meta', cardHelp: "Add a payment method to your WhatsApp account. Without a card, Meta can stop the bot's replies. If your card is already there, there is nothing to do.",
    cardLink: 'Open WhatsApp Manager', testHelp: 'To try it, write to your number from another phone. The bot answers and the conversation appears in the inbox.',
    state: { ready: 'Connected', unfinished: 'Not finished', lost: 'Access lost', unknown: 'Status unknown', managed: 'Set up by Tabitech' },
    stateHelp: {
      unfinished: 'The number is saved, but Meta has not activated it yet.', lost: 'Meta no longer gives us access to this account, so the bot cannot answer. Reconnect below.',
      unknown: 'Meta is not answering right now. Refresh the page in a few minutes.'
    },
    finish: 'Finish', pin: '6-digit PIN', expires: (d) => `Meta asks you to renew this access before ${d}. Reconnect below before that date, or the bot will stop.`,
    ready: 'Your number is connected.',
    problem: {
      unfinished: 'Your number is saved, but one step is missing. Press "Finish".',
      needs_pin: 'This number already has a two-step verification PIN. Enter it below. Forgotten? Change it in WhatsApp Manager, on the page of the number.',
      wrong_pin: 'That PIN is not right. Check it: after several mistakes, Meta blocks further tries.',
      not_verified: 'Meta has not verified this number yet. Reconnect below and enter the code you get by SMS or call.',
      wait: 'Meta asks you to wait. Try again in a few minutes.', blocked_72h: 'Too many tries: Meta blocks this number for 72 hours. Try again after that.'
    },
    errors: {
      canceled: 'The window was closed before the end. Nothing was changed.', no_number: "No number was chosen in Meta's window. Start again and add your number.",
      blocked: "Meta's window could not be loaded. Turn off your ad blocker for this page, then refresh.",
      incomplete: 'Meta did not send us the number. Start again and choose the same account and number.',
      not_shared: 'This number is not in the account shared with us. Start again and choose the right account.', taken: 'This number is already used by another account. Contact Tabitech.',
      switched_off: 'This number was switched off by Tabitech. Contact Tabitech.', other_account: 'You already have a number in another WhatsApp account. Contact Tabitech to change it.', number_limit: 'Your plan does not include more numbers. Contact Tabitech to change plan.',
      signup_off: 'Connecting online is not available yet. Contact Tabitech.', forbidden: 'Only the owner can do this.', rate: 'Too many requests. Wait a few minutes.',
      meta: 'Meta refused the request or is not answering. Try again.', network: 'Connection lost. Refresh the page to see where you are.', other: 'Something went wrong. Please try again.'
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

let lang = 'fr';
let t = T.fr;
let data = null;
let sdkReady = false;
let working = false;
let session = null;        // what Meta's window said about the chosen account, while it is open
const problems = {};       // phone_number_id -> last answer to "Finish"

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
  if (!res.ok) throw new ApiError(res.status === 429 ? 'rate' : answer.error, answer.detail);
  return answer;
}
function show(err) {
  $('done').textContent = '';
  $('error').textContent = err ? [t.errors[err.code] ?? t.errors.other, err.detail].filter(Boolean).join(' ') : '';
}

function render() {
  t = T[lang];
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t[node.dataset.t];
  $('lang').textContent = lang === 'fr' ? 'English' : 'Français';
  if (!data) return;
  const { numbers, signup } = data;
  $('numbers').replaceChildren(...numbers.map((n) => {
    const li = el('li', 'card');
    const problem = problems[n.phone_number_id];
    const head = el('div', 'row');
    head.append(el('strong', '', [n.label, n.display_phone_number].filter(Boolean).join(' · ')));
    if (n.is_main && numbers.length > 1) head.append(el('span', 'tag', t.main));
    head.append(el('span', ['ready', 'managed'].includes(n.state) ? 'tag' : 'tag alert', t.state[n.state]));
    li.append(head);
    if (problem ? t.problem[problem] : t.stateHelp[n.state]) li.append(el('p', '', problem ? t.problem[problem] : t.stateHelp[n.state]));
    if (n.state === 'unfinished') li.append(finishForm(n, problem));
    if (numbers.length > 1) li.append(nameForm(n));
    return li;
  }));
  const full = numbers.length >= data.max_numbers;
  $('allowance').hidden = !numbers.length;
  $('allowance').replaceChildren(el('p', '', t.used(numbers.length, data.max_numbers)), el('p', 'hint', full ? t.full : signup ? t.sameAccount : t.addByTabitech));
  if (numbers.length > 1) $('allowance').append(el('p', 'hint', t.mainHelp));
  $('payment').hidden = !numbers.some((n) => n.state === 'ready');
  if (data.token_expires_at && numbers.length) {
    const date = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { dateStyle: 'long' }).format(new Date(data.token_expires_at));
    $('numbers').append(el('li', 'banner', t.expires(date)));
  }
  $('off').hidden = Boolean(signup) || numbers.length > 0;
  $('signup').hidden = !signup;
  $('signup-title').textContent = full ? t.reconnect : numbers.length ? t.againTitle : t.connectTitle;
  $('connect').textContent = working ? t.working : !sdkReady ? t.loading : full ? t.reconnect : numbers.length ? t.again : t.connect;
  $('connect').disabled = working || !sdkReady;
}
/** Name of a number, and which one is the main one. */
function nameForm(n) {
  const form = el('form', 'row');
  const label = el('label');
  const input = Object.assign(el('input'), { maxLength: 40, value: n.label ?? '', autocomplete: 'off' });
  label.append(el('span', '', t.numberName), input);
  form.append(label, el('button', '', t.save));
  const save = async (node, main) => {
    node.disabled = true;
    show(null);
    try {
      await api('POST', '/whatsapp/number', { phone_number_id: n.phone_number_id, label: input.value, main });
      data = await api('GET', '/whatsapp');
      render();
      $('done').textContent = t.changed;
    } catch (err) { show(err); node.disabled = false; }
  };
  if (!n.is_main) {
    const main = el('button', 'link', t.makeMain);
    main.type = 'button';
    main.addEventListener('click', () => save(main, true));
    form.append(main);
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); save(form.querySelector('button'), false); });
  return form;
}
function finishForm(n, problem) {
  const form = el('form', 'row');
  let pin = null;
  if (problem === 'needs_pin' || problem === 'wrong_pin') {
    const label = el('label');
    pin = el('input');
    Object.assign(pin, { inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6, required: true, autocomplete: 'off' });
    label.append(el('span', '', t.pin), pin);
    form.append(label);
  }
  const submit = el('button', 'primary', t.finish);
  form.append(submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    show(null);
    try {
      await settle(await api('POST', '/whatsapp/finish', { phone_number_id: n.phone_number_id, ...(pin ? { pin: pin.value } : {}) }));
    } catch (err) { show(err); submit.disabled = false; }
  });
  return form;
}
/** After "Connect" or "Finish": remembers what is missing and shows the state Meta gives now. */
async function settle({ phone_number_id: id, state }) {
  if (state === 'ready') delete problems[id];
  else problems[id] = state;
  data = await api('GET', '/whatsapp');
  if (state === 'ready') {
    // Meta can need a moment before it lists a new number as connected; its "yes" to the activation counts.
    for (const n of data.numbers) if (n.phone_number_id === id && n.state === 'unfinished') n.state = 'ready';
    $('done').textContent = t.ready;
  }
  render();
}

// ---------------------------------------------------------------- Meta's window
const fromMeta = (origin) => {
  try {
    const { protocol, hostname } = new URL(origin);
    return protocol === 'https:' && (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'));
  } catch { return false; }
};
let onSession = () => {};
window.addEventListener('message', (event) => {
  if (!fromMeta(event.origin)) return;
  let message;
  try { message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
  if (message?.type !== 'WA_EMBEDDED_SIGNUP') return;
  const d = message.data ?? {};
  // Signup version 5 renames waba_id to messaging_account_ids; the ids are the same.
  session = { event: String(message.event), wabaId: d.waba_id ?? d.messaging_account_ids?.[0] ?? d.waba_ids?.[0], phoneNumberId: d.phone_number_id };
  onSession();
});

function loadSdk({ app_id: appId, version }) {
  window.fbAsyncInit = () => {
    window.FB.init({ appId, version, autoLogAppEvents: false, xfbml: false, cookie: false });
    sdkReady = true;
    render();
  };
  const script = document.createElement('script');
  script.src = `https://connect.facebook.net/${lang === 'en' ? 'en_US' : 'fr_FR'}/sdk.js`;
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.addEventListener('error', () => show(new ApiError('blocked')));
  document.head.append(script);
}

async function afterLogin(response) {
  const code = response?.authResponse?.code;
  try {
    if (!code) throw new ApiError('canceled');
    // The code and the chosen number arrive separately, in either order. The code is only good for 30 seconds.
    if (!session) await new Promise((resolve) => { onSession = resolve; setTimeout(resolve, 5000); });
    onSession = () => {};
    if (!session) throw new ApiError('incomplete');
    if (!session.phoneNumberId) throw new ApiError(session.event === 'CANCEL' ? 'canceled' : 'no_number');
    if (!session.wabaId) throw new ApiError('incomplete');
    await settle(await api('POST', '/whatsapp/connect', { code, waba_id: String(session.wabaId), phone_number_id: String(session.phoneNumberId) }));
  } catch (err) {
    if (!(err instanceof ApiError)) console.error(err);
    show(err);
  }
  working = false;
  render();
}
$('connect').addEventListener('click', () => {
  show(null);
  session = null;
  working = true;
  // Called directly in the click: browsers block a window that opens later. FB.login refuses an async callback.
  window.FB.login((response) => { afterLogin(response); }, {
    config_id: data.signup.config_id, response_type: 'code', override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: '3' }
  });
  render();
});

$('lang').addEventListener('click', () => {
  lang = lang === 'fr' ? 'en' : 'fr';
  show(null);
  render();
  api('POST', '/me/language', { language: lang }).catch(() => {});
});

// ---------------------------------------------------------------- start
(async () => {
  const me = await api('GET', '/me');
  if (me.role !== 'owner') return location.assign('/inbox');
  lang = me.language === 'en' ? 'en' : 'fr';
  $('business').textContent = me.business_name;
  $('page').hidden = false;
  render();
  data = await api('GET', '/whatsapp');
  render();
  if (data.signup) loadSdk(data.signup);
})().catch((err) => { $('page').hidden = false; render(); show(err); });
