// @ts-nocheck
import { presentation } from './graph.js';
import { ideaSearch } from './idea-search.js';
import { parseNodeReference } from './addresses.js';
import { escapeHtml as esc } from './html.js';
import { plural } from './text.js';

// Find an idea (UICODE-9): the search field above the canvas and its results. A pasted link to an idea offers to open
// it. `state` is the app's; `focusSelected()` is the ⌖ button. `document` is the page's.
export function nodeFinder({ $, state, focusSelected, document = globalThis.document }) {
  const field = $('#find-node'), results = $('#node-results');
  function search() {
    if (!state.map) return;
    const focusedIdea = results.contains(document.activeElement) ? document.activeElement.dataset.focusNode : null;
    const reference = parseNodeReference(field.value);
    if (reference) {
      results.innerHTML = `<p>A link to an idea</p><button type="button" data-open-reference="${esc(`${reference.mapId}/${reference.nodeId}`)}"><strong>Open referenced idea</strong></button>`;
      $('#find-status').textContent = 'A link to an idea'; results.hidden = false; return;
    }
    const matches = ideaSearch(state.visibleMap.nodes, field.value); // Title first; other fields say which matched (UX-12).
    // Announced by #find-status, a live region that stays on the page; a new role=status node may go unread (#158).
    const count = matches.length ? `${plural(matches.length, 'idea')}${matches.length > 12 ? ' · showing 12, type more to narrow' : ''}` : 'No matching ideas';
    $('#find-status').textContent = count;
    results.innerHTML = `<p>${count}</p>` + matches.slice(0, 12).map(({ node, field: matched }) => `<button type="button" data-focus-node="${esc(node.id)}"><strong>${esc(node.title)}</strong>`
      + `<small>${esc(presentation(node).label)}${matched === 'title' ? '' : ` · ${esc(matched)}`}${state.view.shown.has(node.id) ? '' : ' · In a hidden branch'}</small></button>`).join('');
    results.hidden = false;
    if (focusedIdea) ([...results.querySelectorAll('[data-focus-node]')].find(button => button.dataset.focusNode === focusedIdea) || field).focus({ preventScroll: true });
  }
  field.addEventListener('input', search);
  field.addEventListener('focus', search);
  field.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); results.hidden = true; }
    if (event.key === 'ArrowDown') { event.preventDefault(); $('#node-results button')?.focus(); }
    if (event.key === 'Enter') { event.preventDefault(); const first = $('#node-results button'); if (first && !results.hidden) first.click(); }
  });
  $('#node-finder').addEventListener('focusout', event => { if (!event.currentTarget.contains(event.relatedTarget)) results.hidden = true; });
  $('#node-finder').addEventListener('keydown', event => { if (event.key === 'Escape') { field.focus(); results.hidden = true; } });
  $('#focus-selected').addEventListener('click', focusSelected);
  return {
    search,
    hide() { results.hidden = true; },
    clear() { field.value = ''; results.hidden = true; },
    // The results follow the map while they show.
    refresh() { if (!results.hidden) search(); },
  };
}
