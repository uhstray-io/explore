// @ts-nocheck
import { escapeHtml as esc } from './html.js';
import { clickMap } from './clicks.js';
// Work that arrived queued in a pulled or merged map (SEC-5). The server marks it `queuedElsewhere`; nothing hands it to
// an agent until the user chooses Run here, which only records it in this copy's ledger.
const shownAtOnce = 5;
// Queued in another copy, and of a kind this version can run (work from a newer version waits for that version).
export const isQueuedElsewhere = job => job?.status === 'queued' && !!job.queuedElsewhere && !job.unsupported;
export const queuedElsewhere = map => (map?.jobs ?? []).filter(isQueuedElsewhere);
// The Run here button for one job; its ID is escaped because it comes from the map file.
const runHereButton = (job, { primary = false } = {}) => `<button type="button" class="${primary ? 'primary' : 'secondary'}" data-run-here="${esc(job.id)}">Run here</button>`;
// The bar above the canvas: one row per job, at most five at a time, each named by its type and its idea.
export function elsewhereBarHtml(map, { live = true } = {}) {
  const jobs = live ? queuedElsewhere(map) : [];
  if (!jobs.length) return '';
  const titleOf = id => map.nodes.find(node => node.id === id)?.title;
  const rows = jobs.slice(0, shownAtOnce).map(job => {
    const title = job.nodeId ? titleOf(job.nodeId) : null;
    return `<div class="elsewhere-row"><p><strong>Queued in another copy</strong> · ${esc(job.label || 'Work')}${title ? `: ${esc(title)}` : ''}</p>${runHereButton(job)}</div>`;
  }).join('');
  const more = jobs.length > shownAtOnce ? `<p class="elsewhere-more">${jobs.length - shownAtOnce} more after these.</p>` : '';
  return rows + more;
}
// Fills the bar element, touching the page only when its content changes.
export function renderElsewhereBar(bar, map, { live } = {}) {
  const html = elsewhereBarHtml(map, { live });
  if (bar.innerHTML !== html) bar.innerHTML = html;
  bar.hidden = !html;
}
// For an idea's branch investigation in the inspector: the note to show instead of the usual queued one (null when the
// work is this copy's), and the Run here button for its actions.
export function inspectorElsewhere(job) {
  if (!isQueuedElsewhere(job)) return { note: null, action: '' };
  return { note: 'Queued in another copy. It runs here only when you choose Run here.', action: runHereButton(job, { primary: true }) };
}
// A click on any Run here button. Returns true when it handled the click.
export async function runHereClick(event, { act, toast, agentListening }) {
  const button = event.target.closest('[data-run-here]');
  if (!button) return false;
  button.disabled = true;
  if (await act(null, 'run-here', { jobId: button.dataset.runHere })) toast(agentListening() ? 'Your agent will pick this up next.' : 'Queued here. Connect your agent to start it.');
  button.disabled = false;
  return true;
}
// The page's click route for Run here (UICODE-22).
export const runHereClicks = app => clickMap(['data-run-here'], event => runHereClick(event, app));
