import { plural } from './text.js';
import { escapeHtml as esc } from './html.js';

// The Usage dialog (#350): which features the saved maps have used, from each map's recorded events and jobs. Nothing
// is sent anywhere and nothing changes. Features never used come last, under "Not used in this workspace".
export function usageHtml(stats) {
  const { maps, features, unused } = stats;
  const notes = [maps.archivedLeftOut ? `${plural(maps.archivedLeftOut, 'archived map')} left out.` : '',
    ...[['Left out because they cannot be read', maps.excluded.filter(entry => entry.problem !== 'unexpected-shape')], ['Left out because they hold data that cannot be counted', maps.excluded.filter(entry => entry.problem === 'unexpected-shape')]]
      .map(([words, list]) => (list.length ? `${words}: ${list.map(entry => esc(entry.id)).join(', ')}.` : '')),
    maps.excludedMore ? `And ${plural(maps.excludedMore, 'more map')} left out.` : ''].filter(Boolean).join(' ');
  const parts = [`<p class="form-note">Which features ${plural(maps.counted, 'saved map')} ${maps.counted === 1 ? 'has' : 'have'} used, from what each map records. Nothing here is sent anywhere or changes a map.${notes ? ` ${notes}` : ''}</p>`];
  if (!maps.counted) return parts.join('');
  const other = row => (row.types ? `<details class="usage-other"><summary>Types without a feature</summary>`
    + `<ul>${row.types.map(type => `<li>${esc(type.type)} · ${type.uses}</li>`).join('')}</ul>`
    + `${row.moreTypes ? `<p class="form-note">And ${plural(row.moreTypes, 'more type')}.</p>` : ''}</details>` : '');
  parts.push(features.length ? `<table class="usage-table usage-features"><thead><tr><th scope="col">Feature</th><th scope="col">Maps</th><th scope="col">Uses</th><th scope="col">Last used</th></tr></thead>`
    + `<tbody>${features.map(row => `<tr><th scope="row">${esc(row.feature)}${other(row)}</th><td>${row.maps} of ${maps.counted}</td><td>${row.uses}</td>`
      + `<td>${row.lastUsed ? esc(row.lastUsed.slice(0, 10)) : 'unknown'}</td></tr>`).join('')}</tbody></table>`
    : '<p class="form-note">No feature has been used yet.</p>');
  if (unused.length) parts.push('<h3 class="section-label">Not used in this workspace</h3>', `<p class="usage-unused">${unused.map(esc).join(' · ')}</p>`);
  return parts.join('');
}

// The dialog in the page: opens from the rail and reloads when archived maps are included.
export function usageDialog({ api }) {
  const $ = selector => document.querySelector(selector), dialog = $('#usage-dialog'), body = $('#usage-body'), archived = $('#usage-archived'), status = $('#usage-status');
  let request = 0;
  async function load() {
    const mine = ++request; body.setAttribute('aria-busy', 'true'); status.textContent = 'Counting…';
    try {
      const stats = await api(`/stats?archived=${archived.checked ? 'include' : 'exclude'}`);
      if (mine !== request) return; // A newer load replaced this one.
      body.innerHTML = usageHtml(stats); status.textContent = `Counted ${plural(stats.maps.counted, 'map')}.`;
    } catch (error) { if (mine === request) { body.innerHTML = ''; status.textContent = error.message; } }
    finally { if (mine === request) body.removeAttribute('aria-busy'); }
  }
  archived.addEventListener('change', load);
  return () => { body.innerHTML = ''; dialog.showModal(); load(); };
}
