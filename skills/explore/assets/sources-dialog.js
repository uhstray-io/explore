import { sourceLibrary, sourcesHtml, matchingSources } from './sources.js';
import { mapToolDialog, writeHtml } from './dialogs.js';

// The source library dialog (K10), opened from Map tools. Choosing a citing idea closes it and focuses that idea.
// `map()` is the map shown, and `note()` the inspector's read-only note for growth history or a saved version ('' on
// the live map). `mapChanged()` redraws it when the map changes while it is open.
export function sourcesDialog({ esc, map, note, focusNode }) {
  const $ = selector => document.querySelector(selector), body = $('#sources-body'), filter = $('#sources-filter'), flagged = $('#sources-flagged');
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  let entries = [];
  const draw = () => {
    const options = { esc, query: filter.value, flaggedOnly: flagged.checked, note: note() };
    writeHtml(body, sourcesHtml(entries, options));
    $('#sources-count').textContent = entries.length ? `${count(matchingSources(entries, options).length, 'source', 'sources')} shown` : '';
  };
  const load = () => {
    const shown = map(); if (!shown) return false;
    entries = sourceLibrary(shown);
    const flaggedCount = entries.filter(entry => entry.flags.length).length;
    $('#sources-summary').textContent = `${count(entries.length, 'source', 'sources')} cited ${note() ? 'on the ideas shown' : 'across the map'}${flaggedCount ? ` · ${flaggedCount} flagged` : ''}. Your agent's reading of its sources, not a verification.`;
    draw();
    return true;
  };
  const { dialog, open, mapChanged } = mapToolDialog({ id: 'sources-dialog', opener: '#sources-open', render: load, onOpen: () => { filter.value = ''; flagged.checked = false; }, onShown: () => filter.focus() });
  filter.addEventListener('input', draw);
  flagged.addEventListener('change', draw);
  body.addEventListener('click', event => {
    const idea = event.target.closest('[data-focus-node]'); if (!idea) return;
    dialog.close(); focusNode(idea.dataset.focusNode);
  });
  return { open, mapChanged };
}
