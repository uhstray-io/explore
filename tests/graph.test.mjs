import test from 'node:test';
import assert from 'node:assert/strict';
import { constellationLayout, canvasLayout, closePairs, minimumSpacing, connectionPath, presentation, kindOf, workStateOf, nodeKinds, workLabels, overviewView, focusedView, detailLevel, fitView, toScreen, toWorld, viewRect, centredView, openingView, legibleOverviewScale, captionText, captionLength, captionClashes, canvasStep } from '../skills/explore/assets/graph.js';

// UX-18 (#246): arrows walk the tree on the canvas, skipping folded ideas.
test('arrow keys on the canvas reach the parent, first child, siblings and root, and skip folded ideas', () => {
  const map = { rootId: 'r', nodes: [{ id: 'r' }, { id: 'a', parentId: 'r' }, { id: 'b', parentId: 'r' }, { id: 'c', parentId: 'r' }, { id: 'a1', parentId: 'a' }, { id: 'a2', parentId: 'a' }, { id: 'a1x', parentId: 'a1' }] };
  const all = new Set(map.nodes.map(node => node.id)), step = (id, key, shown = all) => canvasStep(map, shown, id, key);
  assert.equal(step('a1', 'ArrowUp'), 'a'); assert.equal(step('r', 'ArrowUp'), null);
  assert.equal(step('a', 'ArrowDown'), 'a1'); assert.equal(step('b', 'ArrowDown'), null);
  assert.equal(step('b', 'ArrowLeft'), 'a'); assert.equal(step('b', 'ArrowRight'), 'c');
  assert.equal(step('a', 'ArrowLeft'), null); assert.equal(step('c', 'ArrowRight'), null);
  assert.equal(step('a1x', 'Home'), 'r'); assert.equal(step('r', 'Home'), null);
  assert.equal(step('a', 'Enter'), null);
  const folded = new Set(['r', 'a', 'c', 'a1x']); // b and a's children hidden (a1x shown only to test the ancestor walk)
  assert.equal(step('a', 'ArrowRight', folded), 'c', 'a hidden sibling is skipped');
  assert.equal(step('a', 'ArrowDown', folded), null, 'a folded idea has no child to go to');
  assert.equal(step('a1x', 'ArrowUp', folded), 'a', 'a hidden parent gives way to the nearest shown ancestor');
  const loop = { rootId: 'x', nodes: [{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }] };
  assert.equal(canvasStep(loop, new Set(['x']), 'x', 'ArrowUp'), null, 'a loop of parents ends');
});

// UX-1 (#233): every idea is captioned; a long title is cut with an ellipsis, and overlapping captions give way.
test('a caption keeps a short title and cuts a long one to 28 characters with an ellipsis', () => {
  assert.equal(captionText('What should stay on the device?'), 'What should stay on the dev…');
  assert.equal([...captionText('What should stay on the device?')].length, captionLength);
  assert.equal(captionText('A one-week pilot'), 'A one-week pilot');
  assert.equal(captionText('x'.repeat(28)), 'x'.repeat(28));
  assert.equal([...captionText('🧭'.repeat(40))].length, 28, 'cut by characters, never inside one');
});

test('caption clashes: the idea nearer the selection keeps its caption, and no caption covers another idea', () => {
  const box = (left, top, width = 100, height = 20) => ({ left, top, right: left + width, bottom: top + height });
  const items = [
    { id: 'selected', rank: -1, circle: { x: 50, y: 0, r: 20 }, caption: box(0, 30) },
    { id: 'near', rank: 1, circle: { x: 120, y: 0, r: 20 }, caption: box(70, 30) }, // overlaps the selected caption
    { id: 'far', rank: 5, circle: { x: 400, y: 0, r: 20 }, caption: box(350, 30) },
    { id: 'covering', rank: 2, circle: { x: 400, y: 200, r: 20 }, caption: box(360, -10, 40, 15) }, // covers far's circle
    { id: 'touching', rank: 3, circle: { x: 700, y: 0, r: 20 }, caption: box(600, 0, 80, 20) }, // ends 0 px from its circle's edge
    { id: 'off', rank: 0, circle: { x: 900, y: 0, r: 20 }, caption: null },
  ];
  assert.deepEqual([...captionClashes(items)].sort(), ['covering', 'near']);
  // Whatever is kept, no two kept captions overlap and none covers another idea's circle.
  const kept = items.filter(item => item.caption && !captionClashes(items).has(item.id));
  for (const a of kept) for (const b of kept) if (a !== b) assert.ok(!(a.caption.left < b.caption.right && b.caption.left < a.caption.right && a.caption.top < b.caption.bottom && b.caption.top < a.caption.bottom));
  assert.deepEqual([...captionClashes([{ ...items[1], rank: -2 }, items[0]])], ['selected'], 'rank decides who keeps it');
  // #155: the selected idea is drawn above its neighbours, so its caption shows even over another idea's circle.
  const over = { id: 'below', rank: 1, circle: { x: 50, y: 40, r: 20 }, caption: box(0, 300) };
  assert.deepEqual([...captionClashes([{ ...items[0], raised: true }, over])], []);
  assert.deepEqual([...captionClashes([items[0], over])], ['selected'], 'unraised, it gives way as before');
});

test('caption clashes stay linear and exact on a crowded map', () => {
  const items = Array.from({ length: 2000 }, (_, index) => {
    const x = (index % 50) * 60, y = Math.floor(index / 50) * 60;
    return { id: String(index), rank: index, circle: { x, y, r: 20 }, caption: { left: x - 55, top: y + 28, right: x + 55, bottom: y + 44 } };
  });
  const started = performance.now(), hidden = captionClashes(items);
  assert.ok(performance.now() - started < 1000);
  const kept = items.filter(item => !hidden.has(item.id));
  assert.ok(kept.length > 0 && hidden.size > 0);
  for (const a of kept) for (const b of kept) if (a !== b) assert.ok(!(a.caption.left < b.caption.right && b.caption.left < a.caption.right && a.caption.top < b.caption.bottom && b.caption.top < a.caption.bottom), `${a.id} and ${b.id} overlap`);
});

test('saved maps lay out deterministically without moving saved nodes or modifying research', () => {
  const map = { rootId: 'root', nodes: [{ id: 'root', status: 'explored' }, { id: 'a', parentId: 'root', status: 'suggested' }, { id: 'b', parentId: 'root', status: 'queued' }], view: { positions: { a: { x: -123.5, y: 410 } } }, jobs: [{ nodeId: 'b', status: 'queued' }] };
  const before = JSON.stringify(map), graph = constellationLayout(map);
  assert.deepEqual(graph.positions.a, { x: -123.5, y: 410 });
  assert.deepEqual(constellationLayout(map), graph);
  assert.equal(JSON.stringify(map), before);
  map.nodes.push({ id: 'c', parentId: 'a', status: 'suggested' });
  const extended = constellationLayout(map);
  assert.deepEqual(extended.positions.a, graph.positions.a);
  assert.equal(extended.domains.c, extended.domains.a);
  assert.equal(Object.keys(extended.positions).length, 4);
});

test('a 2,000-idea map lays out the same way twice and keeps every idea apart (#215)', () => {
  const nodes = Array.from({ length: 2000 }, (_, index) => ({ id: `n${index}`, parentId: index ? `n${Math.floor((index - 1) / 4)}` : null }));
  const map = { rootId: 'n0', nodes, view: null }, first = constellationLayout(map);
  assert.deepEqual(constellationLayout(map), first);
  const points = nodes.slice(1).map(node => first.positions[node.id]);
  // Every pair, the slow way, to check the grid missed none.
  for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) {
    assert.ok(Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y) >= minimumSpacing - 1, `n${a + 1} and n${b + 1} overlap`);
  }
});

test('with the previous layout, a new idea is placed around the others and nothing else moves (#216)', () => {
  const nodes = Array.from({ length: 200 }, (_, index) => ({ id: `n${index}`, parentId: index ? `n${Math.floor((index - 1) / 4)}` : null }));
  const before = constellationLayout({ rootId: 'n0', nodes, view: null }).positions;
  const grown = { rootId: 'n0', nodes: [...nodes, { id: 'new', parentId: 'n3' }], view: null };
  const after = constellationLayout(grown, { previous: before });
  for (const node of nodes) assert.deepEqual(after.positions[node.id], before[node.id], node.id);
  for (const node of nodes) assert.ok(Math.hypot(after.positions.new.x - before[node.id].x, after.positions.new.y - before[node.id].y) >= minimumSpacing - 1, `new is too close to ${node.id}`);
  assert.equal(after.domains.new, after.domains.n3);
  // Without it, the layout is the from-scratch one, as before.
  assert.deepEqual(constellationLayout(grown), constellationLayout(grown));
  // Removing an idea moves none of the rest.
  const shrunk = constellationLayout({ rootId: 'n0', nodes: nodes.filter(node => node.id !== 'n150'), view: null }, { previous: before });
  for (const node of nodes) if (node.id !== 'n150') assert.deepEqual(shrunk.positions[node.id], before[node.id], node.id);
  // Saved positions still win over the previous layout.
  const saved = constellationLayout({ ...grown, view: { positions: { n5: { x: 9, y: 9 } } } }, { previous: before });
  assert.deepEqual(saved.positions.n5, { x: 9, y: 9 });
});

test('the canvas keeps the live map still, and lays out another map or History afresh (#216)', () => {
  const nodes = Array.from({ length: 50 }, (_, index) => ({ id: `n${index}`, parentId: index ? `n${Math.floor((index - 1) / 4)}` : null }));
  const map = { id: 'map-a', rootId: 'n0', nodes, view: { positions: { n1: { x: 1, y: 1 } } } };
  const first = canvasLayout(map, null), scratch = constellationLayout({ ...map, view: null });
  assert.deepEqual(first.positions, scratch.positions); // Saved positions are the canvas's to lay over it.
  const grown = { ...map, nodes: [...nodes, { id: 'new', parentId: 'n3' }] };
  const kept = canvasLayout(grown, first);
  for (const node of nodes) assert.deepEqual(kept.positions[node.id], first.positions[node.id]);
  const fresh = constellationLayout({ ...grown, view: null });
  assert.deepEqual(canvasLayout({ ...grown, id: 'map-b' }, first).positions, fresh.positions);
  assert.deepEqual(canvasLayout(grown, first, { history: true }).positions, fresh.positions);
});

test('closePairs finds every pair closer than its range, each once, in a fixed order', () => {
  const points = Array.from({ length: 300 }, (_, index) => ({ x: Math.sin(index * 7.1) * 400, y: Math.cos(index * 3.3) * 400 }));
  points.push({ x: 1e7, y: -1e7 }); // A far outlier makes the grid too sparse for one array of cells.
  for (const sample of [points.slice(0, 300), points]) {
    const found = [], seen = new Set();
    closePairs(sample, 72, (a, b) => { assert.ok(a < b); const key = `${a},${b}`; assert.ok(!seen.has(key)); seen.add(key); found.push(key); });
    for (let a = 0; a < sample.length; a++) for (let b = a + 1; b < sample.length; b++) {
      if (Math.abs(sample[a].x - sample[b].x) < 72 && Math.abs(sample[a].y - sample[b].y) < 72) assert.ok(seen.has(`${a},${b}`));
    }
    const again = []; closePairs(sample, 72, (a, b) => again.push(`${a},${b}`));
    assert.deepEqual(again, found);
  }
});

test('all node centers and relation endpoints remain finite for deep and disconnected maps', () => {
  const nodes = [{ id: 'root' }];
  for (let i = 0; i < 250; i++) nodes.push({ id: `n${i}`, parentId: i ? `n${i - 1}` : 'root' });
  nodes.push({ id: 'orphan', parentId: 'missing' });
  const graph = constellationLayout({ rootId: 'root', nodes });
  assert.equal(Object.keys(graph.positions).length, nodes.length);
  for (const point of Object.values(graph.positions)) assert(Number.isFinite(point.x) && Number.isFinite(point.y));
  const from = graph.positions.root, to = { x: -55, y: 102 };
  assert.equal(connectionPath(from, to), 'M 0 0 L -55 102');
  assert.equal(connectionPath(to, from), 'M -55 102 L 0 0');
});

test('research completion, acceptance, stale conclusions and active work remain distinct', () => {
  assert.equal(presentation({ status: 'explored', reviewState: 'unreviewed' }).label, 'Explored');
  assert.equal(presentation({ status: 'explored', reviewState: 'accepted' }).label, 'Explored · accepted');
  assert.deepEqual(presentation({ status: 'explored', reviewState: 'accepted', stale: true }), { label: 'Explored · needs review', lit: false });
  for (const status of ['suggested', 'queued', 'running', 'awaiting-answer', 'interrupted']) assert.equal(presentation({ status }).lit, false);
  assert.equal(presentation({ status: 'queued', reviewState: 'accepted' }).label, 'Queued · accepted');
});

test('a kind or status outside the known ones is unknown, never the raw value (SEC-3)', () => {
  const hostile = '"><b class="sec-inj">INJ</b>';
  for (const kind of nodeKinds) assert.equal(kindOf({ kind }), kind);
  for (const status of Object.keys(workLabels)) assert.equal(workStateOf({ status }), status);
  for (const value of [hostile, 'constructor', '__proto__', 'toString', 7, null, undefined, ['idea']]) {
    assert.equal(kindOf({ kind: value }), 'unknown');
    assert.equal(workStateOf({ status: value }), 'unknown');
    assert.equal(presentation({ status: value }).label, 'unknown');
  }
  assert.equal(presentation({ status: hostile, reviewState: 'accepted' }).label, 'unknown · accepted');
});

test('overview contains every node even below five percent zoom, including saved outliers', () => {
  const positions = { root: { x: 0, y: 0 }, a: { x: -99000, y: 48000 }, b: { x: 92000, y: -72000 } };
  for (const viewport of [{ width: 867, height: 850 }, { width: 390, height: 220 }]) {
    const view = overviewView(positions, viewport);
    assert.ok(view.scale > 0 && view.scale < .05);
    for (const p of Object.values(positions)) {
      const x = p.x * view.scale + view.x, y = p.y * view.scale + view.y;
      assert.ok(x > 0 && x < viewport.width && y > 0 && y < viewport.height);
    }
    const focused = focusedView(positions.a, viewport, view.scale);
    assert.equal(focused.scale, 1);
    assert.equal(positions.a.x * focused.scale + focused.x, viewport.width / 2);
    assert.equal(positions.a.y * focused.scale + focused.y, viewport.height / 2);
  }
});

test('dense trees keep connected steps local and their neighborhood fits around the selected idea', () => {
  const nodes = Array.from({ length: 500 }, (_,index) => ({ id: `n${index}`, parentId: index ? `n${Math.floor((index - 1) / 4)}` : null }));
  const { positions } = constellationLayout({ rootId: 'n0', nodes });
  const distances = nodes.slice(1).map(node => Math.hypot(positions[node.id].x - positions[node.parentId].x, positions[node.id].y - positions[node.parentId].y)).sort((a,b) => a - b);
  assert.ok(distances[Math.floor(distances.length / 2)] < 180, 'Typical steps should remain local as the map grows');
  assert.ok(distances.at(-1) < 650, 'Dense branches must not stretch into multi-thousand-pixel connections');
  for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
    assert.ok(Math.hypot(positions[nodes[a].id].x - positions[nodes[b].id].x, positions[nodes[a].id].y - positions[nodes[b].id].y) > 50, 'Automatic circle nodes should not overlap');
  }
  for (const node of nodes) {
    const point = positions[node.id];
    const neighbors = nodes.filter(n => n.id === node.parentId || n.parentId === node.id).map(n => positions[n.id]);
    const view = focusedView(point, { width: 867, height: 486 }, 1, neighbors);
    assert.ok(Math.abs(point.x * view.scale + view.x - 433.5) < .001);
    assert.ok(Math.abs(point.y * view.scale + view.y - 243) < .001);
    for (const p of neighbors) {
      assert.ok(p.x * view.scale + view.x > 15 && p.x * view.scale + view.x < 852);
      assert.ok(p.y * view.scale + view.y > 15 && p.y * view.scale + view.y < 471);
    }
  }
});

// Zoom detail levels and the minimap (Z10, #68).
test('detail levels rise at 0.45, 1.3 and 2.2 and fall about 10% lower, so a boundary never flickers', () => {
  assert.deepEqual([0.05, 0.44, 0.45, 1, 1.29, 1.3, 2.19, 2.2, 3].map(scale => detailLevel(scale)), ['far', 'far', 'standard', 'standard', 'standard', 'near', 'near', 'close', 'close']);
  assert.equal(detailLevel(0.42, 'standard'), 'standard', 'just under the way up stays'); assert.equal(detailLevel(0.4, 'standard'), 'far');
  assert.equal(detailLevel(0.44, 'far'), 'far'); assert.equal(detailLevel(0.45, 'far'), 'standard');
  assert.equal(detailLevel(1.2, 'near'), 'near'); assert.equal(detailLevel(1.1, 'near'), 'standard');
  assert.equal(detailLevel(2, 'close'), 'close'); assert.equal(detailLevel(1.9, 'close'), 'near');
  assert.equal(detailLevel(3, 'far'), 'close', 'a jump crosses several levels'); assert.equal(detailLevel(0.1, 'close'), 'far');
  assert.equal(detailLevel(1, 'unknown'), 'standard');
});

test('one fitting rule serves the canvas overview and the minimap: every idea fits, outliers included, and maps back', () => {
  const size = { width: 180, height: 120 }, minimap = { margin: { x: 16, y: 16 }, maxScale: 0.25 };
  const positions = { a: { x: 0, y: 0 }, b: { x: 1900, y: 700 }, far: { x: -99999, y: 99999 } };
  const view = fitView(positions, size, minimap);
  for (const point of Object.values(positions)) {
    const p = toScreen(view, point);
    assert.ok(p.x >= 0 && p.x <= size.width && p.y >= 0 && p.y <= size.height, `${JSON.stringify(point)} lands inside the minimap`);
    const back = toWorld(view, p);
    assert.ok(Math.abs(back.x - point.x) < 1e-6 && Math.abs(back.y - point.y) < 1e-6);
  }
  const small = fitView({ a: { x: 10, y: 20 } }, size, minimap);
  assert.deepEqual(toScreen(small, { x: 10, y: 20 }), { x: 90, y: 60 }, 'one idea sits in the middle'); assert.equal(small.scale, 0.25, 'a small map is not magnified');
  const empty = fitView({}, size, minimap);
  assert.deepEqual(toScreen(empty, { x: 0, y: 0 }), { x: 90, y: 60 }); assert.deepEqual(toWorld(empty, { x: 90, y: 60 }), { x: 0, y: 0 });
  assert.deepEqual(overviewView({}, { width: 800, height: 400 }), { scale: 1, x: 400, y: 200 }, 'an empty canvas overview is unchanged');
  const viewport = { width: 867, height: 486 }, corner = toWorld(view, { x: 0, y: 0 });
  assert.deepEqual(viewRect(view, viewport), { x: corner.x, y: corner.y, width: viewport.width / view.scale, height: viewport.height / view.scale }, 'the visible rectangle is the same transform read backwards');
});

test('a view centred on a point keeps its scale, and its visible rectangle is centred there', () => {
  const viewport = { width: 900, height: 500 };
  for (const scale of [0.05, 0.4, 1, 2.5]) {
    const point = { x: 340, y: -120 }, view = centredView(point, viewport, scale), rect = viewRect(view, viewport);
    assert.equal(view.scale, scale);
    assert.ok(Math.abs(rect.x + rect.width / 2 - point.x) < 1e-9 && Math.abs(rect.y + rect.height / 2 - point.y) < 1e-9);
    assert.ok(Math.abs(rect.width - viewport.width / scale) < 1e-9 && Math.abs(rect.height - viewport.height / scale) < 1e-9);
  }
  assert.deepEqual(viewRect({ x: 100, y: 50, scale: 2 }, viewport), { x: -50, y: -25, width: 450, height: 250 });
  assert.deepEqual(focusedView({ x: 10, y: 10 }, viewport, 0.5), centredView({ x: 10, y: 10 }, viewport, 1), 'focusing still zooms in to at least 100%');
});

test('a map opens fitted when the whole of it stays legible, otherwise centred on the chosen idea (UX-34)', () => {
  const laptop = { width: 900, height: 620 };
  const small = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`n${i}`, { x: (i % 3) * 340, y: Math.floor(i / 3) * 220 }]));
  const fitted = overviewView(small, laptop), centred = () => focusedView(small.n0, laptop, 1);
  assert.ok(fitted.scale >= legibleOverviewScale);
  assert.deepEqual(openingView(fitted, centred), { view: fitted, overview: true }, 'a 7-idea map shows every idea');
  const large = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`n${i}`, { x: (i % 20) * 340, y: Math.floor(i / 20) * 220 }]));
  const tiny = overviewView(large, laptop);
  assert.ok(tiny.scale < legibleOverviewScale);
  assert.deepEqual(openingView(tiny, () => focusedView(large.n42, laptop, 1)), { view: focusedView(large.n42, laptop, 1), overview: false }, 'a large map centres on the idea at 100%');
});
