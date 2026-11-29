// Helpers for the constellation canvas: an idea's connections during a drag, and which captions show. No DOM lookups
// of their own: callers pass the elements, so tests can use plain objects.
import { canvasStep, captionClashes, connectionPath } from './graph.js';

// The canvas's keyboard (UX-18, #246). It is one Tab stop: only one idea has tabindex 0 (canvasTabStop). For a key pressed on
// an idea, without Alt (Alt and the arrows move it), Ctrl or ⌘: undefined when the key is not the canvas's; otherwise
// the idea to choose and focus (Enter and Space choose the focused idea), or null when an arrow leads nowhere.
const stepKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home']);
export function canvasKeyTarget(event, map, shown) {
  const id = event.target.closest?.('.node')?.dataset.node;
  if (!id || event.altKey || event.ctrlKey || event.metaKey) return undefined;
  if (event.key === 'Enter' || event.key === ' ') return id;
  return stepKeys.has(event.key) ? canvasStep(map, shown, id, event.key) : undefined;
}

// The idea with that Tab stop: the selected idea when it is shown, otherwise the root, otherwise the first shown idea,
// so the canvas stays reachable with nothing chosen or while history shows a step without the selection.
export function canvasTabStop(map, shown, selected) {
  if (selected && shown.has(selected)) return selected;
  if (shown.has(map.rootId)) return map.rootId;
  return map.nodes.find(node => shown.has(node.id))?.id ?? null;
}

// The branch accent a card or connection takes, as a class (app.css).
const accents = ['accent-0', 'accent-1', 'accent-2'];
export const accentClass = (domains, id) => accents[(domains?.[id] ?? 0) % accents.length] ?? accents[0];
// Moves each idea card to its position. The cards are written without a style attribute, which the page's policy
// refuses (SEC-15, #192); setting the position through the element's style after insertion is allowed.
export function placeCards(cards, positions) {
  for (const card of cards) {
    const at = positions[card.dataset.node]; if (!at) continue;
    card.style.left = `${at.x}px`; card.style.top = `${at.y}px`;
  }
}

// The connections drawn to or from an idea, among the canvas's paths (#231). Read once when a drag starts.
export const connectionsOf = (paths, nodeId) => [...paths].filter(path => path.dataset.from === nodeId || path.dataset.to === nodeId);
// Moves those connections' ends to the ideas' current positions, and nothing else: during a drag only the dragged
// idea's connections change, so redrawing every connection on each pointer move was wasted work.
export function redrawConnections(paths, positions) {
  for (const path of paths) {
    const from = positions[path.dataset.from], to = positions[path.dataset.to];
    if (from && to) path.setAttribute('d', connectionPath(from, to));
  }
}

// When captions are measured (#233): once for each scale, selection and detail level, given as `key`. A canvas that is
// not laid out (the outline is showing) has nothing to measure, so that pass places nothing and records no key, and the
// next pass measures, even at the same key.
export function captionPasses(place) {
  let done = null;
  return {
    run(key, laidOut) { if (!laidOut) { done = null; return; } done = key; place(); },
    due: key => key !== done,
  };
}

// Marks the idea cards whose caption would overlap another caption or idea (#233) with `caption-clash`, measured as
// laid out on screen. The selected idea always keeps its caption, drawn above its neighbours (#155); then the ideas
// nearest to it keep theirs. Far out only the root's caption shows, and it always shows.
export function hideClashingCaptions(cards, { selected, positions, far }) {
  cards = [...cards];
  if (far) { for (const card of cards) card.classList.remove('caption-clash'); return; }
  const origin = positions[selected] ?? { x: 0, y: 0 };
  const items = cards.map((card, index) => {
    const id = card.dataset.node, ring = card.getBoundingClientRect(), caption = card.querySelector('.node-caption');
    const box = caption?.getClientRects().length ? caption.getBoundingClientRect() : null;
    const at = positions[id] ?? origin;
    return { id, card, circle: { x: ring.left + ring.width / 2, y: ring.top + ring.height / 2, r: ring.width / 2 },
      caption: box && box.width ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null,
      rank: id === selected ? -1 : Math.hypot(at.x - origin.x, at.y - origin.y) + index * 1e-9, raised: id === selected };
  });
  const hidden = captionClashes(items);
  for (const item of items) item.card.classList.toggle('caption-clash', hidden.has(item.id));
}
