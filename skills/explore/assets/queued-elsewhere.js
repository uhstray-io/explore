// Work that arrived queued in a pulled or merged map (SEC-5). The server marks it `queuedElsewhere`; nothing hands it to
// an agent until the user chooses Run here, which only records it in this copy's ledger.
const shownAtOnce = 5;
export const queuedElsewhere = map => (map?.jobs ?? []).filter(job => job.status === 'queued' && job.queuedElsewhere && !job.unsupported);
// The Run here button for one job; its ID is escaped because it comes from the map file.
export const runHereButton = (job, { esc, primary = false }) => `<button type="button" class="${primary ? 'primary' : 'secondary'}" data-run-here="${esc(job.id)}">Run here</button>`;
// The bar above the canvas: one row per job, at most five at a time, each named by its type and its idea.
export function elsewhereBarHtml(map, { esc, live = true }) {
  const jobs = live ? queuedElsewhere(map) : [];
  if (!jobs.length) return '';
  const titleOf = id => map.nodes.find(node => node.id === id)?.title;
  const rows = jobs.slice(0, shownAtOnce).map(job => {
    const title = job.nodeId ? titleOf(job.nodeId) : null;
    return `<div class="elsewhere-row"><p><strong>Queued in another copy</strong> · ${esc(job.label || 'Work')}${title ? `: ${esc(title)}` : ''}</p>${runHereButton(job, { esc })}</div>`;
  }).join('');
  const more = jobs.length > shownAtOnce ? `<p class="elsewhere-more">${jobs.length - shownAtOnce} more after these.</p>` : '';
  return rows + more;
}
