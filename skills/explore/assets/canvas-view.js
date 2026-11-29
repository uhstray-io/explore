import { connectionPath, presentation, kindOf, workStateOf, captionText } from './graph.js';
import { accentClass } from './canvas.js';
import { outcomeLabel, outcomeMarkHtml } from './hypothesis.js';
import { hiddenLabel } from './folds.js';
import { glyphs } from './glyphs.js';
import { escapeHtml as esc } from './html.js';

// The canvas's ideas and connections as markup (UICODE-9). Pure: `view` holds what they show.
//   map          the visible map (a growth step or saved version while History is open)
//   rootId       the open map's root, drawn as the root and its children as major ideas
//   shown, hiddenBelow   which ideas the folds show, and how many each one hides (folds.js)
//   positions, domains   where each idea sits, and its branch colour (canvasLayout in graph.js)
//   selected, tabStop    the chosen idea, and the one the Tab key reaches (canvas.js)

// One idea's button.
export function nodeHtml(n, view) {
  const hidden = view.hiddenBelow.get(n.id);
  const root = n.id === view.rootId, status = presentation(n), major = root || n.parentId === view.rootId, caption = captionText(n.title);
  const classes = ['node', accentClass(view.domains, n.id), kindOf(n), workStateOf(n), root ? 'root' : '', major ? 'major' : '', status.lit ? 'lit' : '',
    n.stale ? 'stale' : '', n.reviewState === 'accepted' ? 'accepted' : '', n.id === view.selected ? 'selected' : '', caption === n.title ? '' : 'caption-cut'];
  const label = `${esc(n.title)}, ${esc(status.label)}${outcomeLabel(n)}${hidden ? `, ${hiddenLabel(hidden)}` : ''}`;
  const badge = n.stale ? '!' : n.status === 'awaiting-answer' ? '?' : n.reviewState === 'accepted' ? '✓' : '';
  return `<button class="${classes.join(' ')}" data-node="${esc(n.id)}" tabindex="${n.id === view.tabStop ? 0 : -1}" aria-label="${label}"${n.id === view.selected ? ' aria-current="true"' : ''}>`
    + `<span class="node-symbol" aria-hidden="true">${glyphs[kindOf(n)]}</span>${outcomeMarkHtml(n)}<span class="node-badge" aria-hidden="true">${badge}</span>`
    + `${hidden ? `<span class="node-hidden" aria-hidden="true">+${hidden.total}</span>` : ''}<span class="node-tooltip">${esc(n.title)} · ${esc(status.label)}</span>`
    + `<span class="node-caption"><span class="caption-title">${esc(caption)}</span><span class="caption-state">${esc(status.label)}</span></span></button>`;
}

// Every shown idea's button, in map order.
export function nodesHtml(view) {
  return view.map.nodes.filter(n => view.shown.has(n.id)).map(n => nodeHtml(n, view)).join('');
}

// Every connection between two shown ideas that both have a place.
export function edgesHtml(view) {
  const nodes = new Map(view.map.nodes.map(node => [node.id, node]));
  return view.map.edges.filter(e => view.shown.has(e.from) && view.shown.has(e.to)).map(e => {
    const a = view.positions[e.from], b = view.positions[e.to]; if (!a || !b) return '';
    const target = nodes.get(e.to);
    return `<path class="edge ${accentClass(view.domains, e.to)} ${e.type === 'contains' ? '' : 'semantic'} ${presentation(target).lit ? 'lit' : ''}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${connectionPath(a, b)}"><title>${esc(e.type.replaceAll('_', ' '))}</title></path>`;
  }).join('');
}
