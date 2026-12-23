import { USE_CASES } from './use-cases.js';
import { element, icon, lang, play, whenLanguage } from './site.js';

const $ = (id) => document.getElementById(id);
const current = () => USE_CASES.find((c) => `#${c.id}` === location.hash) || USE_CASES[0];

function show() {
  const useCase = current();
  const text = useCase[lang];
  $('chips').replaceChildren(...USE_CASES.map((c) => {
    const a = element('a', { href: `#${c.id}` }, icon(c), c[lang].name);
    if (c === useCase) a.setAttribute('aria-current', 'true');
    return element('li', {}, a);
  }));
  const chip = $('chips').querySelector('[aria-current]');
  $('chips').scrollLeft = chip.offsetLeft - $('chips').offsetLeft - 16; // on a phone the list is one row that scrolls
  $('case-name').textContent = text.name;
  $('case-bot').replaceChildren(...text.bot.map((point) => element('li', { textContent: point })));
  $('case-team').textContent = text.team;
  play(useCase);
}

$('chips').addEventListener('click', (event) => {
  const a = event.target.closest('a');
  if (!a) return;
  event.preventDefault(); // keeps the page where it is; the address still names the business
  history.replaceState(null, '', a.hash);
  show();
  $('chips').querySelector('[aria-current]').focus({ preventScroll: true });
});
$('replay').addEventListener('click', () => play(current()));
$('skip').addEventListener('click', () => play(current(), { all: true }));
addEventListener('hashchange', show);
whenLanguage(show);
