import { listedMaps } from './rail.js';
import { escapeHtml as esc } from './html.js';

// The home screen (UX-13, UX-14). While the first list of maps loads it says so, busy, rather than showing the
// empty-workspace hero to someone whose maps are about to appear. Then a workspace with maps shows "Continue
// exploring": up to six of them, pinned first and then the most recently changed (the rail's order, shared by
// everyone through the repo), each opening its map. Only a workspace without maps shows the hero.
export const homeLimit = 6;

// The cards, from the server's map list: archived maps stay out unless work waits there; unreadable ones belong to
// the rail's Recover.
export function homeCards(maps) {
  return listedMaps(maps, 'exclude').filter(map => !map.unreadable).slice(0, homeLimit).map(map => ({
    id: map.id, title: map.title, ideas: map.count ?? 0, needAnswer: map.needsAnswer ?? 0, changedAt: map.changedAt ?? map.updatedAt ?? null, pinned: !!map.pinned, demo: !!map.demo }));
}
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const day = at => { const date = new Date(at); return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
export function homeHtml(cards) {
  return cards.map(card => {
    const details = [card.demo ? 'Example map' : plural(card.ideas, 'idea', 'ideas'), card.needAnswer ? `${card.needAnswer} ${card.needAnswer === 1 ? 'needs' : 'need'} your answer` : '', card.changedAt && day(card.changedAt) ? `Updated ${day(card.changedAt)}` : ''].filter(Boolean);
    return `<li><button type="button" class="home-card" data-map="${esc(card.id)}"><strong>${card.pinned ? '<span aria-hidden="true">★ </span>' : ''}${esc(card.title)}</strong><small>${details.map(esc).join(' · ')}</small>${card.pinned ? '<span class="visually-hidden">, pinned</span>' : ''}</button></li>`;
  }).join('');
}

// The three states in the page: `show(null)` while the list is unknown, `show(maps)` once it is known, `hide()` when a
// map opens. The cards are rewritten only when they change, so a poll never moves keyboard focus.
export function homeView({ $ }) {
  let written = null, visible = true;
  function show(maps) {
    visible = true;
    const cards = maps ? homeCards(maps) : null;
    $('#loading').classList.toggle('hidden', !!maps); $('#loading').setAttribute('aria-busy', String(!maps));
    $('#welcome').classList.toggle('hidden', !maps || cards.length > 0);
    $('#home').classList.toggle('hidden', !cards?.length);
    if (cards?.length) { const html = homeHtml(cards); if (html !== written) $('#home-maps').innerHTML = written = html; }
  }
  function hide() {
    visible = false;
    for (const id of ['#loading', '#welcome', '#home']) $(id).classList.add('hidden');
    $('#loading').setAttribute('aria-busy', 'false');
  }
  return { show, hide, shown: () => visible };
}
