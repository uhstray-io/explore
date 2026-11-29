// @ts-nocheck
import { presentation } from './graph.js';
import { cssQuote } from './dialog-focus.js';
import { writeHtml } from './dialogs.js';
import { impactFilter } from './impact.js';
import { openDiscussionsFilter } from './discussions.js';
import { mapOverview, progressChips } from './workspace-view.js';
import { escapeHtml as esc } from './html.js';
import { plural } from './text.js';

// The overview above the canvas (UICODE-9): the progress buttons, More filters, and the list a filter opens, with the
// ideas outside it dimmed on the canvas and in the outline. `state` is the app's: state.filter is the open filter.
// `nextQuestion()`, `moreFilters()` and `outline()` are the panels it writes into; `hideFinder()` closes Find an idea's
// results when a filter opens. `document` is the page's.
export function overviewPanel({ $, state, nextQuestion, moreFilters, outline, hideFinder, document = globalThis.document }) {
  function render() {
    if (!state.visibleMap) return;
    const filters = [...(state.historyStep === null ? [impactFilter(state.visibleMap)] : []), openDiscussionsFilter(state.visibleMap, { me: state.contributor })];
    const overview = mapOverview(state.visibleMap, { filters }), focusedFilter = document.activeElement?.dataset.filter;
    const focusedIdea = $('#overview-list').contains(document.activeElement) ? document.activeElement.dataset.focusNode : null;
    const html = progressChips(overview.groups, state.filter).map(group => `<button type="button" data-filter="${group.id}" data-command="filter" data-command-label="Show: ${group.label}"`
      + ` aria-expanded="${state.filter === group.id}" aria-controls="overview-panel"><span>${group.label}</span><strong>${group.nodes.length}</strong></button>`).join('');
    writeHtml($('#overview-filters'), html); // Compared with what was written, not innerHTML read back (#153).
    if (focusedFilter) $(`[data-filter="${cssQuote(focusedFilter)}"]`)?.focus({ preventScroll: true });
    moreFilters().render(overview.groups.filter(group => group.kind !== 'progress'), state.filter);
    const group = overview.groups.find(item => item.id === state.filter);
    $('#overview-panel').hidden = !group;
    const shown = group ? new Set(group.nodes.map(node => node.id)) : null, context = new Set(group?.context); // Kept visible, quieter (D4).
    for (const card of document.querySelectorAll('.node')) {
      card.classList.toggle('filter-muted', !!shown && !shown.has(card.dataset.node) && !context.has(card.dataset.node));
      card.classList.toggle('filter-context', context.has(card.dataset.node));
    }
    outline().dim(shown, context);
    if (!group) return;
    $('#overview-title').textContent = `${group.label} (${group.nodes.length})`;
    $('#overview-explanation').textContent = state.historyStep === null ? 'Choose an idea to inspect it. Opening this list never starts work.' : 'Today’s state of ideas visible at this growth step.';
    const item = node => `<button type="button" class="overview-idea" data-focus-node="${esc(node.id)}"><strong>${esc(node.title)}</strong>`
      + `<small>${esc(presentation(node).label)}${group.note?.(node) ?? ''}</small>`
      + `${group.lines(node).map(line => `<span>${esc(line.text)}</span>${line.detail ? `<span class="overview-detail">${esc(line.detail)}</span>` : ''}`).join('')}</button>`;
    const list = group.nodes.length ? group.nodes.map(item).join('') : `<p class="overview-empty">${esc(group.empty)}</p>`;
    // Live only: the suggested next question leads "Needs your answer", and flagged findings can be reviewed one at a time.
    const lead = state.historyStep !== null ? '' : group.id === 'answer' ? nextQuestion().html(state.map)
      : group.id === 'stale' && group.nodes.length ? `<button type="button" class="secondary review-all" data-review-start="">Review flagged (${group.nodes.length})</button>` : '';
    const quieter = context.size ? `<p class="form-note">Also shown, more faintly: ${plural(context.size, 'idea')} on dependency chains between these.</p>` : '';
    if (state.overviewList !== lead + list + quieter) $('#overview-list').innerHTML = state.overviewList = lead + list + quieter; // Never compare with innerHTML read back.
    if (focusedIdea) ([...$('#overview-list').querySelectorAll('[data-focus-node]')].find(button => button.dataset.focusNode === focusedIdea) || filterControl(state.filter))?.focus({ preventScroll: true });
  }
  // The control that opened a filter: its progress button, or More filters.
  const filterControl = filter => $(`#overview-filters [data-filter="${cssQuote(filter ?? '')}"]`) ?? $('#more-filters');
  function close() {
    if (!state.filter) return;
    state.filter = null; render();
  }
  function open(filter) { state.filter = filter; hideFinder(); render(); }
  // Closing returns focus to the control that opened the list.
  const closeToControl = () => { const filter = state.filter; close(); filterControl(filter)?.focus(); };
  $('#overview-filters').addEventListener('click', event => {
    const button = event.target.closest('[data-filter]'); if (!button) return;
    open(state.filter === button.dataset.filter ? null : button.dataset.filter);
  });
  $('#overview-filters').addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && state.filter) { event.preventDefault(); $('#overview-list button')?.focus(); }
  });
  $('#close-overview').addEventListener('click', closeToControl);
  $('#overview-panel').addEventListener('keydown', event => { if (event.key === 'Escape') closeToControl(); });
  return { render, open, close };
}
