import { connectionPath, presentation, kindOf, workStateOf, captionText } from './graph.js';
import { accentClass } from './canvas.js';
import { outcomeLabel, outcomeMarkHtml } from './hypothesis.js';
import { hiddenLabel } from './folds.js';
import { glyphs } from './glyphs.js';
import { escapeHtml as esc } from './html.js';

// The canvas's ideas and connections (UICODE-9, UICODE-11). `view` holds what they show:
//   map          the visible map (a growth step or saved version while History is open)
//   rootId       the open map's root, drawn as the root and its children as major ideas
//   shown, hiddenBelow   which ideas the folds show, and how many each one hides (folds.js)
//   positions, domains   where each idea sits, and its branch colour (canvasLayout in graph.js)
//   selected, tabStop    the chosen idea, and the one the Tab key reaches (canvas.js)

// What one idea's button shows: its own classes, Tab stop, accessible name, whether it is the chosen one, and the
// markup inside it. Classes others add in place (a filter's, a caption clash) are not among these.
export function nodeParts(n, view) {
  const hidden = view.hiddenBelow.get(n.id);
  const root = n.id === view.rootId, status = presentation(n), major = root || n.parentId === view.rootId, caption = captionText(n.title);
  const classes = ['node', accentClass(view.domains, n.id), kindOf(n), workStateOf(n), root && 'root', major && 'major', status.lit && 'lit',
    n.stale && 'stale', n.reviewState === 'accepted' && 'accepted', n.id === view.selected && 'selected', caption !== n.title && 'caption-cut'].filter(Boolean);
  const label = `${n.title}, ${status.label}${outcomeLabel(n)}${hidden ? `, ${hiddenLabel(hidden)}` : ''}`;
  const badge = n.stale ? '!' : n.status === 'awaiting-answer' ? '?' : n.reviewState === 'accepted' ? '✓' : '';
  const inner = `<span class="node-symbol" aria-hidden="true">${glyphs[kindOf(n)]}</span>${outcomeMarkHtml(n)}<span class="node-badge" aria-hidden="true">${badge}</span>`
    + `${hidden ? `<span class="node-hidden" aria-hidden="true">+${hidden.total}</span>` : ''}<span class="node-tooltip">${esc(n.title)} · ${esc(status.label)}</span>`
    + `<span class="node-caption"><span class="caption-title">${esc(caption)}</span><span class="caption-state">${esc(status.label)}</span></span>`;
  return { classes, tabIndex: n.id === view.tabStop ? 0 : -1, label, current: n.id === view.selected, inner };
}

// One idea's button as markup.
export function nodeHtml(n, view) {
  const parts = nodeParts(n, view);
  return `<button class="${parts.classes.join(' ')}" data-node="${esc(n.id)}" tabindex="${parts.tabIndex}" aria-label="${esc(parts.label)}"${parts.current ? ' aria-current="true"' : ''}>${parts.inner}</button>`;
}

const shownNodes = view => view.map.nodes.filter(n => view.shown.has(n.id));
// Every shown idea's button, in map order.
export const nodesHtml = view => shownNodes(view).map(n => nodeHtml(n, view)).join('');

// What one connection draws, or null when an end has no place. `key` names it among the map's connections.
export function edgeParts(e, view, target) {
  const a = view.positions[e.from], b = view.positions[e.to]; if (!a || !b) return null;
  return { className: `edge ${accentClass(view.domains, e.to)} ${e.type === 'contains' ? '' : 'semantic'} ${presentation(target).lit ? 'lit' : ''}`,
    from: e.from, to: e.to, d: connectionPath(a, b), title: e.type.replaceAll('_', ' ') };
}
// Every connection between two shown ideas that both have a place, with its key: its ends and type, numbered when the
// same pair is linked the same way twice.
function shownEdges(view) {
  const nodes = new Map(view.map.nodes.map(node => [node.id, node])), seen = new Map(), edges = [];
  for (const e of view.map.edges) {
    if (!view.shown.has(e.from) || !view.shown.has(e.to)) continue;
    const parts = edgeParts(e, view, nodes.get(e.to)); if (!parts) continue;
    const base = `${e.from}|${e.to}|${e.type}`, count = seen.get(base) ?? 0; seen.set(base, count + 1);
    edges.push({ key: count ? `${base}|${count}` : base, ...parts });
  }
  return edges;
}
export function edgesHtml(view) {
  return shownEdges(view).map(e => `<path class="${e.className}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${e.d}"><title>${esc(e.title)}</title></path>`).join('');
}

// What a redraw does to the ideas already drawn: which to add, which to update in place and which to remove.
export function canvasPatch(previousIds, view) {
  const before = new Set(previousIds), next = shownNodes(view).map(n => n.id), after = new Set(next);
  return { add: next.filter(id => !before.has(id)), update: next.filter(id => before.has(id)), remove: [...before].filter(id => !after.has(id)) };
}

// Draws the canvas into `nodes` (the ideas' container) and `edges` (the connections' SVG group), keeping each idea's
// button and each connection's path from one redraw to the next (#219). Only what changed is written, so a redraw
// that changes nothing creates and removes nothing, the researching pulse keeps running, and hover stays put.
// `document` is the page's, replaceable in tests.
export function canvasRenderer({ nodes, edges, document = globalThis.document }) {
  const cards = new Map(), paths = new Map();
  // Keeps `element` right after `previous` (or first), moving it only when it is not there already.
  const place = (container, element, previous) => {
    const expected = previous ? previous.nextSibling : container.firstChild;
    if (element !== expected) container.insertBefore(element, expected);
  };
  function renderNodes(view) {
    const { remove } = canvasPatch(cards.keys(), view);
    for (const id of remove) { cards.get(id).element.remove(); cards.delete(id); }
    let previous = null;
    for (const n of shownNodes(view)) {
      const parts = nodeParts(n, view);
      let card = cards.get(n.id);
      if (!card) {
        const element = document.createElement('button');
        element.dataset.node = n.id; element.className = parts.classes.join(' ');
        card = { element, classes: parts.classes, inner: null }; cards.set(n.id, card);
      }
      const { element } = card;
      // Classes: only this module's own; a filter's or a clash's, added in place by other code, are left alone.
      for (const name of card.classes) if (!parts.classes.includes(name)) element.classList.remove(name);
      for (const name of parts.classes) if (!element.classList.contains(name)) element.classList.add(name);
      card.classes = parts.classes;
      if (element.tabIndex !== parts.tabIndex) element.tabIndex = parts.tabIndex;
      if (element.getAttribute('aria-label') !== parts.label) element.setAttribute('aria-label', parts.label);
      if (parts.current && element.getAttribute('aria-current') !== 'true') element.setAttribute('aria-current', 'true');
      else if (!parts.current && element.hasAttribute('aria-current')) element.removeAttribute('aria-current');
      if (card.inner !== parts.inner) { element.innerHTML = parts.inner; card.inner = parts.inner; }
      // Positions go through the element's style, never a style attribute, which the page's policy refuses (SEC-15).
      // A drag moves its idea through the same style, so the element's own position is what is compared.
      const at = view.positions[n.id];
      if (at && element.style.left !== `${at.x}px`) element.style.left = `${at.x}px`;
      if (at && element.style.top !== `${at.y}px`) element.style.top = `${at.y}px`;
      place(nodes, element, previous); previous = element;
    }
  }
  function renderEdges(view) {
    const next = shownEdges(view), keys = new Set(next.map(e => e.key));
    for (const [key, path] of paths) if (!keys.has(key)) { path.element.remove(); paths.delete(key); }
    let previous = null;
    for (const e of next) {
      let path = paths.get(e.key);
      if (!path) {
        const element = document.createElementNS('http://www.w3.org/2000/svg', 'path'), title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        element.dataset.from = e.from; element.dataset.to = e.to; title.textContent = e.title; element.append(title);
        path = { element, className: null }; paths.set(e.key, path);
      }
      if (path.className !== e.className) { path.element.setAttribute('class', e.className); path.className = e.className; }
      // A drag redraws its idea's connections in place (canvas.js), so the path's own `d` is what is compared.
      if (path.element.getAttribute('d') !== e.d) path.element.setAttribute('d', e.d);
      place(edges, path.element, previous); previous = path.element;
    }
  }
  return { render(view) { renderNodes(view); renderEdges(view); }, renderEdges };
}
