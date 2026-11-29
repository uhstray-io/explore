// @ts-nocheck
export const workLabels = { suggested: 'Unexplored', queued: 'Queued', running: 'Researching', 'awaiting-answer': 'Needs your answer', explored: 'Explored', interrupted: 'Ready to retry' };

// What review says about an idea's findings, or '' when nothing has been decided.
export function reviewWord(node) {
  return node.stale ? 'needs review' : node.reviewState === 'accepted' ? 'accepted' : node.reviewState === 'cleared' ? 'no longer relevant' : '';
}
// The kinds an idea can be. A map read from someone else's copy may carry any other value, which shows as `unknown`.
export const nodeKinds = ['idea', 'question', 'research', 'decision', 'risk', 'hypothesis'];
export const kindOf = node => (nodeKinds.includes(node?.kind) ? node.kind : 'unknown');
export const workStateOf = node => (typeof node?.status === 'string' && Object.hasOwn(workLabels, node.status) ? node.status : 'unknown');
export function presentation(node) {
  const status = workStateOf(node), work = status === 'unknown' ? 'unknown' : workLabels[status];
  return { label: [work, reviewWord(node)].filter(Boolean).join(' · '), lit: node.status === 'explored' && !node.stale };
}
// Ideas in reading order: depth-first from the root with children in map order, then any not under the root: each
// idea whose parent is gone with its own children, then any left (a loop of parents). Each comes with its depth (0
// for the root, and for an idea outside its tree).
export function treeOrder(map) {
  const children = new Map(), out = [], seen = new Set();
  for (const node of map.nodes) { if (!children.has(node.parentId)) children.set(node.parentId, []); children.get(node.parentId).push(node); }
  // A stack rather than recursion, so a map thousands of ideas deep is still walked.
  const walk = start => {
    const stack = [[start, 0]];
    while (stack.length) {
      const [node, depth] = stack.pop();
      if (seen.has(node.id)) continue;
      seen.add(node.id); out.push({ node, depth });
      const below = children.get(node.id) ?? [];
      for (let index = below.length - 1; index >= 0; index--) stack.push([below[index], depth + 1]);
    }
  };
  const ids = new Set(map.nodes.map(node => node.id));
  for (const node of map.nodes) if (node.id === map.rootId) walk(node);
  for (const node of map.nodes) if (!ids.has(node.parentId)) walk(node);
  for (const node of map.nodes) walk(node);
  return out;
}
// What an idea is a what-if alternative of (E3): the original's id and the question it answers differently. The only
// reader of the field: map.json may come from someone else, so only a well-formed record naming another idea counts.
export function alternativeOf(node) {
  const value = node?.alternativeOf;
  return value && typeof value === 'object' && typeof value.nodeId === 'string' && typeof value.questionId === 'string' && value.nodeId !== node.id ? value : null;
}
// The links along which a change spreads, by the idea it starts from: to its `contains` children, and from a
// prerequisite to each idea linked as depending on it. Each is { to, dependency }, sorted by `to`.
export function changeLinks(map) {
  const links = new Map(), add = (from, to, dependency) => { if (!links.has(from)) links.set(from, []); links.get(from).push({ to, dependency }); };
  const byId = new Map(map.nodes.map(node => [node.id, node]));
  // A what-if alternative is a snapshot of its original, so a change to the original never reaches it.
  for (const edge of map.edges ?? []) { if (edge.type === 'contains') { if (alternativeOf(byId.get(edge.to))?.nodeId !== edge.from) add(edge.from, edge.to, false); } else if (edge.type === 'depends_on') add(edge.to, edge.from, true); }
  for (const list of links.values()) list.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return links;
}
// The one walk a change takes from `starts`: breadth-first along changeLinks, nearest first with ties by ID, each idea
// once and never a start. Yields [id, { from, dependency }], the link the idea was first reached by. It passes through
// IDs missing from the map, which a Git merge or a hand edit can leave behind, so callers that show ideas drop those.
// `dependencies` false keeps to `contains` links. The Store's review flags and impact (D4) both walk this, so they agree.
export function* changeWalk(map, starts, { links = changeLinks(map), dependencies = true } = {}) {
  const queue = [...new Set(starts)], seen = new Set(queue);
  for (let at = 0; at < queue.length; at++) {
    for (const link of links.get(queue[at]) ?? []) {
      if (seen.has(link.to) || (link.dependency && !dependencies)) continue;
      seen.add(link.to); queue.push(link.to);
      yield [link.to, { from: queue[at], dependency: link.dependency }];
    }
  }
}
// What builds on these ideas: their `contains` descendants and, transitively, ideas linked as depending on them.
// Includes the ideas themselves.
export function downstreamOf(map, nodeIds) {
  const starts = [].concat(nodeIds), affected = new Set(starts);
  for (const [id] of changeWalk(map, starts)) affected.add(id);
  return affected;
}
// One idea or several and everything below them, by parent, as a Set of IDs. IDs not in the map are skipped, so the
// Set is empty when none of the ideas is in the map.
export function branchIds(map, nodeIds) {
  const children = new Map();
  for (const node of map.nodes) { if (!children.has(node.parentId)) children.set(node.parentId, []); children.get(node.parentId).push(node.id); }
  const starts = new Set([].concat(nodeIds)), ids = new Set(map.nodes.filter(node => starts.has(node.id)).map(node => node.id));
  for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child); // A Set visits what is added while iterating.
  return ids;
}

// The least distance the layout leaves between two ideas' centres (more beside the root). Exports scale by it.
export const minimumSpacing = 58;
// Calls visit(a, b) for every pair of points with a < b that may lie closer than `range` on both axes, in a fixed
// order (by a, then by cell row by row, then by b), so the relaxation stays deterministic. A grid of `range`-sized
// cells, built from the points as they are when the walk starts, finds them in time linear in the map's size instead
// of comparing every pair (#215). Points that visit moves keep the cells they started in, so visit checks the
// distance itself.
export function closePairs(points, range, visit) {
  const count = points.length, xs = new Float64Array(count), ys = new Float64Array(count);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let index = 0; index < count; index++) {
    const x = xs[index] = Math.floor(points[index].x / range), y = ys[index] = Math.floor(points[index].y / range);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  // Cells are numbered row by row with a spare border, so every neighbour of an occupied cell has a number. A map
  // spread too thin for one array of cells (a saved outlier far away) keeps its cells in a Map instead.
  const width = right - left + 3, cellCount = width * (bottom - top + 3);
  const cellOf = index => (xs[index] - left + 1) + (ys[index] - top + 1) * width;
  const dense = cellCount <= 16 * count + 1024, heads = dense ? new Int32Array(cellCount).fill(-1) : new Map(), next = new Int32Array(count);
  // Each cell is a linked list of its points; adding them in reverse keeps every list in ascending index order.
  for (let index = count - 1; index >= 0; index--) {
    const cell = cellOf(index);
    if (dense) { next[index] = heads[cell]; heads[cell] = index; } else { next[index] = heads.get(cell) ?? -1; heads.set(cell, index); }
  }
  for (let a = 0; a < count; a++) {
    const centre = cellOf(a);
    for (let dy = -width; dy <= width; dy += width) for (let dx = -1; dx <= 1; dx++) {
      const cell = centre + dy + dx;
      for (let b = dense ? heads[cell] : heads.get(cell) ?? -1; b >= 0; b = next[b]) if (b > a) visit(a, b);
    }
  }
}
// One small integer per placement cell, so a lookup builds no string. Cells 32,768 apart share a number, which only
// adds far-away points to the distance check.
const cellKey = (x, y) => ((x & 0x7fff) << 15) | (y & 0x7fff);
// The turns a placement ring of `count` tries makes from its direction, as [cos, sin] pairs: 0, then alternately one
// step either side, out to the far side of the ring. Computed once per ring size.
const turnTables = new Map();
function ringTurns(count) {
  if (!turnTables.has(count)) {
    const table = new Float64Array(count * 2);
    for (let attempt = 0; attempt < count; attempt++) {
      const turn = Math.ceil(attempt / 2) * (attempt % 2 ? 1 : -1) * Math.PI * 2 / count;
      table[attempt * 2] = Math.cos(turn); table[attempt * 2 + 1] = Math.sin(turn);
    }
    turnTables.set(count, table);
  }
  return turnTables.get(count);
}
// Saved coordinates are absolute centers. Layout never writes, activates, or edits nodes.
// `previous` is the automatic positions an earlier layout of the same map gave (#216). Every idea it has keeps its
// place exactly, and only new ideas are placed and relaxed, around the others, so a result that adds suggestions does
// not reshuffle the map being looked at. Without it the layout is computed from scratch and is the same every time,
// which exports, the viewer and a freshly opened map rely on; so reopening a map can show a different arrangement once.
export function constellationLayout(map, { previous = null } = {}) {
  const nodes = new Map(map.nodes.map(node => [node.id, node]));
  const children = new Map(map.nodes.map(node => [node.id, []]));
  for (const node of map.nodes) children.get(node.parentId)?.push(node);
  const positions = {}, domains = {}, occupied = new Map();
  const root = nodes.get(map.rootId) || map.nodes[0];
  if (!root) return { positions, domains };
  const kept = id => (previous && Number.isFinite(previous[id]?.x) && Number.isFinite(previous[id]?.y) ? { x: previous[id].x, y: previous[id].y } : null);
  // Place each branch near its parent, independent of the total number of leaves.
  // A spatial grid keeps nodes apart without spreading every edge across the map.
  const gap = 84;
  const key = (x, y) => cellKey(Math.floor(x / gap), Math.floor(y / gap));
  function available(px, py) {
    const cx = Math.floor(px / gap), cy = Math.floor(py / gap);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
      const list = occupied.get(cellKey(x, y));
      if (list) for (const other of list) {
        const dx = px - other.x, dy = py - other.y;
        if (dx * dx + dy * dy < gap * gap) return false;
      }
    }
    return true;
  }
  function occupy(point) {
    const cell = key(point.x, point.y);
    if (!occupied.has(cell)) occupied.set(cell, []);
    occupied.get(cell).push(point);
  }
  function reserve(id, point, domain) {
    positions[id] = point; domains[id] = domain;
    if (!kept(id)) occupy(point); // Kept places are all taken before any idea is placed.
  }
  for (const node of map.nodes) { const point = kept(node.id); if (point) occupy(point); }
  // Each ring tries points evenly spread all the way round it. Places only ever fill up, so a ring where every try
  // failed for one child is full for its later siblings too, bar a sliver between tries: the next sibling starts one
  // ring inside the ring its sibling was placed on. Without this, a dense map of thousands spends most of its layout
  // re-trying full rings (#215).
  const firstOpenRing = new WeakMap();
  function nearby(parent, angle, index) {
    const direction = angle + Math.sin(index * 2.4) * .12, along = Math.cos(direction), across = Math.sin(direction);
    for (let ring = firstOpenRing.get(parent) ?? 0; ; ring++) {
      const radius = 112 + ring * 38, turns = ringTurns(24 + ring * 6);
      // Each try turns the direction by turns[attempt], as a rotation, so the search computes no sine or cosine.
      for (let attempt = 0; attempt < turns.length; attempt += 2) {
        const cos = along * turns[attempt] - across * turns[attempt + 1], sin = across * turns[attempt] + along * turns[attempt + 1];
        const x = parent.x + cos * radius, y = parent.y + sin * radius;
        if (available(x, y)) { firstOpenRing.set(parent, Math.max(0, ring - 1)); return { x, y }; }
      }
    }
  }
  const queue = [];
  function component(node, domain) {
    if (positions[node.id]) return;
    reserve(node.id, kept(node.id) ?? (queue.length ? nearby({ x: 0, y: 0 }, .5, queue.length) : { x: 0, y: 0 }), domain);
    queue.push(node);
    for (let cursor = queue.length - 1; cursor < queue.length; cursor++) {
      const parent = queue[cursor], point = positions[parent.id];
      const origin = positions[parent.parentId] || { x: point.x - 1, y: point.y };
      const outward = Math.atan2(point.y - origin.y, point.x - origin.x);
      const list = children.get(parent.id);
      list.forEach((child, index) => {
        if (positions[child.id]) return;
        const angle = parent.id === root.id ? -1.2 + index * 2.399963 : outward + (index - (list.length - 1) / 2) * .9;
        reserve(child.id, kept(child.id) ?? nearby(point, angle, queue.length), parent.id === root.id ? index : domains[parent.id]);
        queue.push(child);
      });
    }
  }
  component(root, 0);
  // Imported/disconnected nodes remain visible even if their parent is absent.
  for (const node of map.nodes) component(node, queue.length);
  // Relax crowded branches locally: short connections and readable node spacing
  // matter more than matching a symmetric ring. This runs once per topology.
  const points = map.nodes.map(node => positions[node.id]);
  // The root never moves, and with `previous` neither does any idea it has.
  const fixed = map.nodes.map(node => node.id === root.id || !!kept(node.id));
  const indices = new Map(map.nodes.map((node, index) => [node.id, index]));
  const springs = map.nodes.filter(node => indices.has(node.parentId)).map(node => [indices.get(node.id), indices.get(node.parentId)]);
  const offsetX = new Float64Array(points.length), offsetY = new Float64Array(points.length);
  const relax = !fixed.every(Boolean);
  for (let step = 0; relax && step < 120; step++) {
    offsetX.fill(0); offsetY.fill(0);
    for (const [a, b] of springs) {
      const dx = points[b].x - points[a].x, dy = points[b].y - points[a].y;
      const distance = Math.hypot(dx, dy) || 1;
      const pull = (distance - 112) / distance * .07;
      offsetX[a] += dx * pull; offsetY[a] += dy * pull;
      offsetX[b] -= dx * pull; offsetY[b] -= dy * pull;
    }
    closePairs(points, 72, (a, b) => {
      const dx = points[b].x - points[a].x, dy = points[b].y - points[a].y;
      if (Math.abs(dx) >= 72 || Math.abs(dy) >= 72) return;
      const distance = Math.hypot(dx, dy) || 1;
      if (distance >= 72) return;
      const push = (72 - distance) / distance * .65;
      offsetX[a] -= dx * push; offsetY[a] -= dy * push;
      offsetX[b] += dx * push; offsetY[b] += dy * push;
    });
    points.forEach((point, index) => {
      if (fixed[index]) return;
      point.x += Math.max(-18, Math.min(18, offsetX[index]));
      point.y += Math.max(-18, Math.min(18, offsetY[index]));
    });
  }
  // Finish by separating circles; manual placements below always remain authoritative.
  for (let step = 0; relax && step < 35; step++) {
    closePairs(points, 72, (a, b) => {
      const dx = points[b].x - points[a].x, dy = points[b].y - points[a].y;
      const clearance = (map.nodes[a].id === root.id || map.nodes[b].id === root.id) ? minimumSpacing + 10 : minimumSpacing;
      if (Math.abs(dx) >= clearance || Math.abs(dy) >= clearance) return;
      const distance = Math.hypot(dx, dy) || 1;
      if (distance >= clearance) return;
      const push = (clearance - distance) / distance * .52;
      const aFixed = fixed[a], bFixed = fixed[b];
      if (!aFixed) { points[a].x -= dx * push * (bFixed ? 2 : 1); points[a].y -= dy * push * (bFixed ? 2 : 1); }
      if (!bFixed) { points[b].x += dx * push * (aFixed ? 2 : 1); points[b].y += dy * push * (aFixed ? 2 : 1); }
    });
  }
  for (const node of map.nodes) {
    const saved = map.view?.positions?.[node.id];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) positions[node.id] = { x: saved.x, y: saved.y };
  }
  return { positions, domains };
}

// The automatic layout the canvas shows for `map`, ignoring saved positions, which the canvas lays over it. `last` is
// what this returned for the live map the time before. The same map keeps every idea where it was and places only
// new ones (#216); another map, or History's view of the past (`history`), is laid out from scratch.
export function canvasLayout(map, last, { history = false } = {}) {
  const previous = !history && last?.mapId === map.id ? last.positions : null;
  return { mapId: map.id, ...constellationLayout({ ...map, view: null }, { previous }) };
}

export function connectionPath(from, to) {
  return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
}

// A view is { x, y, scale }: a map point p shows on screen at (x + p.x * scale, y + p.y * scale).
export const toScreen = (view, p) => ({ x: view.x + p.x * view.scale, y: view.y + p.y * view.scale });
export const toWorld = (view, p) => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale });
// The view that shows every point inside `area` ({ width, height } on screen), centred and at most `maxScale`.
// `pad` widens the points' box in map units (room for captions); `margin` keeps screen space free around it.
export function fitView(positions, area, { pad = {}, margin = { x: 0, y: 0 }, maxScale = Infinity } = {}) {
  const points = Object.values(positions);
  if (!points.length) return { scale: Math.min(1, maxScale), x: area.width / 2, y: area.height / 2 };
  const left = Math.min(...points.map(p => p.x)) - (pad.left ?? 0), top = Math.min(...points.map(p => p.y)) - (pad.top ?? 0);
  const width = Math.max(...points.map(p => p.x)) + (pad.right ?? 0) - left, height = Math.max(...points.map(p => p.y)) + (pad.bottom ?? 0) - top;
  const scale = Math.min(maxScale, Math.max(1, area.width - margin.x) / Math.max(1, width), Math.max(1, area.height - margin.y) / Math.max(1, height));
  return { scale, x: (area.width - width * scale) / 2 - left * scale, y: (area.height - height * scale) / 2 - top * scale };
}
// Fit map: every idea with room for its caption, never zoomed in past 115%.
export const overviewView = (positions, viewport) => fitView(positions, viewport, { pad: { left: 115, top: 60, right: 115, bottom: 110 }, margin: { x: 48, y: 40 }, maxScale: 1.15 });
// How a map opens (UX-34): the whole map when it fits at 60% or more, where ideas stay legible; otherwise the view
// centred on the chosen idea, `centred()`. Resolves { view, overview }.
export const legibleOverviewScale = 0.6;
export const openingView = (overview, centred) => overview.scale >= legibleOverviewScale ? { view: overview, overview: true } : { view: centred(), overview: false };

export function focusedView(point, viewport, scale = 1, neighbors = []) {
  scale = Math.max(1, Math.min(3, scale));
  if (neighbors.length) {
    const reachX = Math.max(60, ...neighbors.map(p => Math.abs(p.x - point.x) + 40));
    const reachY = Math.max(60, ...neighbors.map(p => Math.abs(p.y - point.y) + 40));
    scale = Math.min(scale, Math.max(1, viewport.width - 32) / (2 * reachX), Math.max(1, viewport.height - 32) / (2 * reachY));
  }
  return centredView(point, viewport, scale);
}
// The view that puts `point` in the middle of the viewport at `scale`, as it is.
export const centredView = (point, viewport, scale) => ({ scale, x: viewport.width / 2 - point.x * scale, y: viewport.height / 2 - point.y * scale });
// The part of the map a view shows, in map coordinates.
export const viewRect = (view, viewport) => ({ ...toWorld(view, { x: 0, y: 0 }), width: viewport.width / view.scale, height: viewport.height / view.scale });

// How much each idea shows at a zoom (Z10): 'far' (circles and colours), 'standard', 'near' (every title) or 'close'
// (titles and states). A level is reached at 0.45, 1.3 and 2.2 and left about 10% lower, so it never flickers.
export const detailLevels = ['far', 'standard', 'near', 'close'];
const detailSteps = [0.45, 1.3, 2.2];
export function detailLevel(scale, previous) {
  let level = detailLevels.indexOf(previous);
  if (level < 0) return detailLevels[detailSteps.filter(step => scale >= step).length];
  while (level < detailSteps.length && scale >= detailSteps[level]) level++;
  while (level > 0 && scale < detailSteps[level - 1] * 0.9) level--;
  return detailLevels[level];
}

// Canvas captions (UX-1, #233). A caption shows at most `captionLength` characters, cut with an ellipsis; the full
// title is in the tooltip and the inspector.
export const captionLength = 28;
export function captionText(title) {
  const characters = [...String(title)];
  return characters.length > captionLength ? `${characters.slice(0, captionLength - 1).join('').trimEnd()}…` : String(title);
}
// Which captions to hide so that no two visible captions overlap and no caption covers another idea's circle. Saved
// positions are shared map content, so this hides captions and never moves ideas. `items` are
// [{ id, circle: { x, y, r }, caption: { left, top, right, bottom } or null when it is not shown, rank }], all in one
// coordinate space; a lower rank keeps its caption first (the selection, then ideas nearest to it). A `raised` item (the
// selected idea, drawn above its neighbours) always keeps its caption, even over another idea (#155). Returns a Set of
// ids. Shapes that only touch do not overlap. A grid of cells as large as the largest shape keeps it linear.
export function captionClashes(items) {
  const hidden = new Set();
  const boxOf = ({ circle }) => ({ left: circle.x - circle.r, top: circle.y - circle.r, right: circle.x + circle.r, bottom: circle.y + circle.r });
  let size = 1;
  for (const item of items) {
    size = Math.max(size, item.circle.r * 2);
    if (item.caption) size = Math.max(size, item.caption.right - item.caption.left, item.caption.bottom - item.caption.top);
  }
  const cellsOf = box => {
    const cells = [];
    for (let x = Math.floor(box.left / size); x <= Math.floor(box.right / size); x++) for (let y = Math.floor(box.top / size); y <= Math.floor(box.bottom / size); y++) cells.push(`${x},${y}`);
    return cells;
  };
  const circles = new Map(), kept = new Map();
  const add = (grid, box, value) => { for (const cell of cellsOf(box)) { if (!grid.has(cell)) grid.set(cell, []); grid.get(cell).push(value); } };
  const near = (grid, box) => new Set(cellsOf(box).flatMap(cell => grid.get(cell) ?? []));
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const coversCircle = (box, { x, y, r }) => Math.hypot(x - Math.max(box.left, Math.min(x, box.right)), y - Math.max(box.top, Math.min(y, box.bottom))) < r;
  for (const item of items) add(circles, boxOf(item), item);
  for (const item of [...items].sort((a, b) => a.rank - b.rank)) {
    const box = item.caption;
    if (!box) continue;
    const clash = !item.raised && ([...near(circles, box)].some(other => other !== item && coversCircle(box, other.circle)) || [...near(kept, box)].some(other => overlaps(box, other)));
    if (clash) hidden.add(item.id); else add(kept, box, box);
  }
  return hidden;
}

// Arrow-key moves between ideas on the canvas (UX-18, #246): Up to the parent, Down to the first child, Left and Right
// to the previous and next sibling, in map order, Home to the root. Only ideas in `shown` (not folded away) are
// reached; a hidden parent is passed over for the nearest shown ancestor. Returns the idea's id, or null for none.
export function canvasStep(map, shown, currentId, key) {
  const nodes = new Map(map.nodes.map(node => [node.id, node])), current = nodes.get(currentId);
  if (key === 'Home') return shown.has(map.rootId) && map.rootId !== currentId ? map.rootId : null;
  if (!current) return null;
  if (key === 'ArrowUp') {
    const seen = new Set([current.id]);
    for (let parent = nodes.get(current.parentId); parent && !seen.has(parent.id); parent = nodes.get(parent.parentId)) {
      if (shown.has(parent.id)) return parent.id;
      seen.add(parent.id);
    }
    return null;
  }
  if (key === 'ArrowDown') return map.nodes.find(node => node.parentId === current.id && node.id !== current.id && shown.has(node.id))?.id ?? null;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const siblings = map.nodes.filter(node => node.parentId === current.parentId && (node === current || shown.has(node.id)));
    return siblings[siblings.indexOf(current) + (key === 'ArrowLeft' ? -1 : 1)]?.id ?? null;
  }
  return null;
}

// A finished branch: the server marks it complete, and an older map's explored idea counts too.
export const branchComplete = node => !!node.completed || node.status === 'explored';
