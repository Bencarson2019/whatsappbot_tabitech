// Shared by the public pages: language, use cases menu, and the sample conversation in the phone.
import { USE_CASES } from './use-cases.js';

const $ = (id) => document.getElementById(id);
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Nothing is stored in the browser: the choice travels in the address (?lang=en).
const asked = new URLSearchParams(location.search).get('lang');
export let lang = ['fr', 'en'].includes(asked) ? asked : (navigator.language.startsWith('en') ? 'en' : 'fr');
const onLanguage = [];
export function whenLanguage(fn) { onLanguage.push(fn); fn(); }

export function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function icon(useCase) {
  const span = element('span', { className: 'icon' });
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24">${useCase.icon}</svg>`; // fixed drawings from use-cases.js
  return span;
}

const caseLink = (c) => element('a', { href: `/demo?lang=${lang}#${c.id}` }, icon(c),
  element('span', {}, element('strong', { textContent: c[lang].name }), element('small', { textContent: c[lang].line })));
const fill = (list) => list?.replaceChildren(...USE_CASES.map((c) => element('li', {}, caseLink(c))));

function setLanguage(next) {
  lang = next;
  document.documentElement.lang = lang;
  const url = new URL(location.href);
  url.searchParams.set('lang', lang);
  history.replaceState(null, '', url);
  for (const a of document.querySelectorAll('a[href="/"], a[href^="/?"], a[href^="/demo"], a[href^="/help"]')) {
    const target = new URL(a.href);
    target.searchParams.set('lang', lang);
    a.setAttribute('href', target.pathname + target.search + target.hash);
  }
  fill($('menu-list'));
  fill($('cases'));
  for (const fn of onLanguage) fn();
}

const LABELS = {
  fr: { v: 'Note vocale', b: 'Assistant', s: 'Votre équipe', h: 'L’assistant s’arrête, votre équipe prend la suite', typing: 'écrit…' },
  en: { v: 'Voice note', b: 'Assistant', s: 'Your team', h: 'The assistant stops, your team takes over', typing: 'typing…' }
};
const SIDE = { c: 'in', v: 'in', b: 'out bot', s: 'out team', h: 'handover' };

// French puts a space inside numbers and before ? ! : ; which must not end a line.
const unbroken = (text) => text.replace(/(\d) (?=\d{3}|FCFA|h\b)| (?=[?!:;])/g, '$1\u00a0');

function line([kind, text]) {
  const li = element('li', { className: SIDE[kind] });
  if (kind === 'h') { li.textContent = LABELS[lang].h; return li; }
  if (LABELS[lang][kind]) li.append(element('small', { textContent: LABELS[lang][kind] }));
  li.append(element('span', { textContent: unbroken(text) }));
  return li;
}

let timer;
// Plays one conversation in #chat. With `all`, or when the visitor prefers no motion, it is shown at once.
export function play(useCase, { all = false } = {}) {
  clearTimeout(timer);
  const box = $('chat');
  const { who, chat } = useCase[lang];
  $('who').textContent = who;
  box.replaceChildren();
  if (all || reducedMotion) {
    box.append(...chat.map(line));
    box.scrollTop = all ? box.scrollHeight : 0;
    return;
  }
  let i = 0;
  const add = (node) => { box.append(node); box.scrollTop = box.scrollHeight; };
  const next = () => {
    if (i === chat.length) return;
    const message = chat[i++];
    const written = message[0] === 'b' || message[0] === 's';
    const show = () => { add(line(message)); timer = setTimeout(next, 700 + (message[1] || '').length * 14); };
    if (!written) { show(); return; }
    const typing = element('li', { className: `${SIDE[message[0]]} typing`, textContent: LABELS[lang].typing });
    add(typing);
    timer = setTimeout(() => { typing.remove(); show(); }, 1100);
  };
  next();
}

$('lang').addEventListener('click', () => setLanguage(lang === 'fr' ? 'en' : 'fr'));
const menu = $('menu');
document.addEventListener('click', (event) => {
  if (!menu.contains(event.target) || event.target.closest('#menu-list a')) menu.open = false;
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.open) { menu.open = false; menu.firstElementChild.focus(); }
});

setLanguage(lang);
if ($('cases')) whenLanguage(() => play(USE_CASES.find((c) => c.id === 'shop')));
