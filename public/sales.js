// The Sales tab of the automation page: the client's catalogue, how their customers pay them, and the orders.
// Loaded after shared.js and automation.js, whose helpers it uses.
Object.assign(T.fr, {
  sales: 'Ventes', catalogueTitle: 'Catalogue WhatsApp', catalogueOn: 'Mon numéro a un catalogue WhatsApp',
  catalogueHelp: "Créez d'abord le catalogue dans le Gestionnaire WhatsApp de Meta et reliez-le à votre numéro. Ensuite, envoyez-le depuis une conversation (bouton ▤) ou avec un bloc de votre chatbot. Les commandes des clients arrivent ici.",
  payTitle: 'Comment vos clients vous paient', payHelp: "L'argent va directement sur votre compte. Il ne passe jamais par Tabitech.",
  provider: 'Mode de paiement', providers: { none: 'Un collègue indique comment payer', manual: 'Envoyer mes consignes (ex. numéro Mobile Money)', tranzak: 'Lien de paiement Tranzak (votre compte)' },
  instructions: 'Vos consignes de paiement', appId: 'App ID Tranzak', appKey: 'Clé secrète Tranzak (app key)',
  keyHelp: 'La clé est enregistrée chiffrée et ne sera plus jamais affichée. Laissez vide pour garder la clé actuelle.', keySaved: 'Clé enregistrée',
  onlineOff: "Les liens de paiement ne sont pas encore activés sur ce serveur.", ownerOnly: 'Seul le propriétaire du compte peut changer ces réglages.',
  adsTitle: 'Publicités', adsHelp: 'Les clients qui vous ont écrit en touchant une publicité « Envoyer un message » sur Facebook ou Instagram.', unnamedAd: '(sans titre)', seeAd: 'Voir la publicité', adCounts: (n, p) => `${n} client(s), dont ${p} ayant payé`,
  ordersTitle: 'Commandes et demandes de paiement', olderOrders: 'Plus anciennes', order: (n) => `N° ${n}`,
  status: { new: 'Nouvelle', awaiting_payment: 'En attente du paiement', paid: 'Payée', cancelled: 'Annulée' },
  markPaid: 'Marquer comme payée', cancelOrder: 'Annuler', resend: 'Renvoyer le paiement', resent: 'Envoyé.', openChat: 'Voir la conversation',
  cancelNote: 'Un lien déjà envoyé peut encore être payé : vérifiez votre compte avant de livrer ou rembourser.'
});
Object.assign(T.en, {
  sales: 'Sales', catalogueTitle: 'WhatsApp catalogue', catalogueOn: 'My number has a WhatsApp catalogue',
  catalogueHelp: "First create the catalogue in Meta's WhatsApp Manager and connect it to your number. Then send it from a conversation (▤ button) or with a block of your chatbot. Customers' orders arrive here.",
  payTitle: 'How your customers pay you', payHelp: 'The money goes straight to your account. It never passes through Tabitech.',
  provider: 'Way of paying', providers: { none: 'A colleague says how to pay', manual: 'Send my instructions (e.g. Mobile Money number)', tranzak: 'Tranzak payment link (your account)' },
  instructions: 'Your payment instructions', appId: 'Tranzak App ID', appKey: 'Tranzak secret key (app key)',
  keyHelp: 'The key is stored encrypted and is never shown again. Leave empty to keep the current one.', keySaved: 'Key saved',
  onlineOff: 'Payment links are not switched on for this server yet.', ownerOnly: 'Only the account owner can change these settings.',
  adsTitle: 'Ads', adsHelp: 'Customers who wrote to you by tapping a "Send message" ad on Facebook or Instagram.', unnamedAd: '(no title)', seeAd: 'See the ad', adCounts: (n, p) => `${n} customer(s), ${p} of them paid`,
  ordersTitle: 'Orders and payment requests', olderOrders: 'Older', order: (n) => `No. ${n}`,
  status: { new: 'New', awaiting_payment: 'Waiting for payment', paid: 'Paid', cancelled: 'Cancelled' },
  markPaid: 'Mark as paid', cancelOrder: 'Cancel', resend: 'Send payment again', resent: 'Sent.', openChat: 'Open the conversation',
  cancelNote: 'A link already sent can still be paid: check your account before delivering or refunding.'
});
Object.assign(T.fr.errors, {
  need_instructions: 'Écrivez vos consignes de paiement.', need_keys: "Entrez l'App ID et la clé secrète.", online_off: T.fr.onlineOff,
  window_closed: 'Le dernier message du client date de plus de 24 heures : WhatsApp ne permet pas d’écrire.', assigned_elsewhere: 'Un collègue a cette conversation.'
});
Object.assign(T.en.errors, {
  need_instructions: 'Write your payment instructions.', need_keys: 'Enter the App ID and the secret key.', online_off: T.en.onlineOff,
  window_closed: "The customer's last message is over 24 hours old: WhatsApp does not allow writing to them.", assigned_elsewhere: 'A colleague has this conversation.'
});

let sales = null;
let ads = [];
let olderOrders = [];
let olderNext = null;

const francs = (o) => `${number(o.amount)} ${o.currency === 'XAF' ? 'FCFA' : o.currency}`;
async function loadSales() {
  [sales, { ads }] = await Promise.all([api('GET', '/sales'), api('GET', '/sales/ads')]);
  olderOrders = [];
  olderNext = sales.next;
  fillSettings();
  renderAds();
  renderOrders();
}
function renderAds() {
  fill('ad-list', ads.map((a) => {
    const li = card(a.headline || t.unnamedAd, null, [`${t.adCounts(number(a.customers), number(a.paid))} · ${when(a.last_at)}`]);
    if (a.url) li.append(Object.assign(el('a', 'button', t.seeAd), { href: a.url, target: '_blank', rel: 'noopener noreferrer' }));
    return li;
  }));
}
function fillSettings() {
  const f = $('sales-form').elements;
  const s = sales.settings;
  f.catalogue_on.checked = s.catalogue_on;
  options(f.provider, Object.entries(t.providers).filter(([k]) => k !== 'tranzak' || sales.online_payments || s.provider === k));
  f.provider.value = s.provider;
  f.instructions.value = s.instructions ?? '';
  f.app_id.value = s.app_id ?? '';
  f.app_key.value = '';
  $('sales-form').hidden = false;
  syncProvider();
}
function syncProvider() {
  const f = $('sales-form').elements;
  $('pay-instructions').hidden = f.provider.value !== 'manual';
  $('pay-tranzak').hidden = f.provider.value !== 'tranzak';
  f.app_key.placeholder = sales?.settings.has_key ? t.keySaved : '';
  for (const node of f) node.disabled = !sales?.can_edit;
  $('sales-form').title = sales?.can_edit ? '' : t.ownerOnly;
}

/** Does something with an order, then shows the list as it now is. */
const act = (node, fn, message) => busy(node, async () => {
  try { await fn(); } finally { await loadSales(); }
  success(message);
});
function orderCard(o) {
  const li = card(`${t.order(o.number)} · ${francs(o)}`, null, [`${t.status[o.status]} · ${when(o.created_at)} · ${o.profile_name ?? ''} ${o.wa_id ? `+${o.wa_id}` : ''}`]);
  if (o.items.length) {
    const list = el('ul', 'order-items');
    list.append(...o.items.map((i) => el('li', '', `${i.quantity} × ${i.name}`)));
    li.append(list);
  }
  if (o.note) li.append(el('p', 'pre', o.note));
  const chat = el('a', 'button', t.openChat);
  chat.href = `/inbox#chat=${o.contact_id}`;
  li.append(chat);
  if (o.status === 'new' || o.status === 'awaiting_payment') {
    const send = button(t.resend, '', () => act(send, () => api('POST', `/orders/${o.id}/send`, { client_ref: crypto.randomUUID() }).then((r) => {
      if (r.delivery_status && r.delivery_status !== 'sent') throw new ApiError('other');
    }), t.resent));
    li.append(send, sureButton(t.markPaid, async () => { await api('POST', `/orders/${o.id}/paid`); await loadSales(); success(t.saved); }),
      sureButton(t.cancelOrder, async () => { await api('POST', `/orders/${o.id}/cancel`); await loadSales(); success(t.saved); }));
    if (o.has_link) li.append(el('small', '', t.cancelNote));
  }
  return li;
}
function renderOrders() {
  fill('order-list', [...sales.orders, ...olderOrders].map(orderCard));
  $('older-orders').hidden = !olderNext;
}
$('older-orders').addEventListener('click', () => busy($('older-orders'), async () => {
  const page = await api('GET', `/sales?before=${olderNext}`);
  olderOrders.push(...page.orders);
  olderNext = page.next;
  renderOrders();
}));
$('sales-form').elements.provider.addEventListener('change', syncProvider);
$('sales-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.target.elements;
  act(event.target.querySelector('[type=submit]'), () => api('PUT', '/sales/settings', {
    catalogue_on: f.catalogue_on.checked, provider: f.provider.value, instructions: f.instructions.value, app_id: f.app_id.value, app_key: f.app_key.value
  }), t.saved);
});
document.querySelector('[data-tab="sales"]').addEventListener('click', () => loadSales().catch(show));
$('lang').addEventListener('click', () => { if (sales) { fillSettings(); renderAds(); renderOrders(); } });
