import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { connectionsOf, redrawConnections, hideClashingCaptions, captionPasses, canvasKeyTarget, canvasTabStop } from '../skills/explore/assets/canvas.js';
import { canvasCamera } from '../skills/explore/assets/canvas-camera.js';
import { canvasRenderer } from '../skills/explore/assets/canvas-view.js';
import { selection } from '../skills/explore/assets/selection.js';
import { elementById, innerHtmlById, declared } from './helpers/markup.mjs';

const fakePath = (from, to) => ({ dataset: { from, to }, d: 'unchanged', setAttribute(name, value) { assert.equal(name, 'd'); this.d = value; } });

test('a drag redraws only the dragged idea’s connections (#231)', () => {
  const paths = [fakePath('root', 'a'), fakePath('a', 'b'), fakePath('root', 'c'), fakePath('c', 'a'), fakePath('c', 'd')];
  const moving = connectionsOf(paths, 'a');
  assert.deepEqual(moving.map(path => `${path.dataset.from}-${path.dataset.to}`), ['root-a', 'a-b', 'c-a']);
  const positions = { root: { x: 0, y: 0 }, a: { x: 10, y: 20 }, b: { x: 5, y: 5 }, c: { x: -3, y: 4 }, d: { x: 1, y: 1 } };
  redrawConnections(moving, positions);
  assert.deepEqual(paths.map(path => path.d), ['M 0 0 L 10 20', 'M 10 20 L 5 5', 'unchanged', 'M -3 4 L 10 20', 'unchanged']);
});

// #233: captions are measured as laid out; the selected idea keeps its caption, the farther of two clashing loses it.
test('clashing captions are hidden from the idea farther from the selection, and none far out', () => {
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const card = (node, ring, caption) => {
    const classes = new Set(['caption-clash']);
    return { dataset: { node }, classes, getBoundingClientRect: () => ring,
      classList: { remove: name => classes.delete(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      querySelector: () => ({ getClientRects: () => (caption ? [caption] : []), getBoundingClientRect: () => caption }) };
  };
  const cards = [card('root', rect(0, 0, 40, 40), rect(-30, 48, 100, 16)), card('a', rect(60, 0, 40, 40), rect(30, 48, 100, 16)),
    card('b', rect(300, 0, 40, 40), rect(270, 48, 100, 16)), card('c', rect(500, 0, 40, 40), null)];
  const positions = { root: { x: 0, y: 0 }, a: { x: 60, y: 0 }, b: { x: 300, y: 0 }, c: { x: 500, y: 0 } };
  hideClashingCaptions(cards, { selected: 'a', positions, far: false });
  assert.deepEqual(cards.map(item => item.classes.has('caption-clash')), [true, false, false, false]);
  hideClashingCaptions(cards, { selected: 'root', positions, far: false });
  assert.deepEqual(cards.map(item => item.classes.has('caption-clash')), [false, true, false, false]);
  hideClashingCaptions(cards, { selected: 'root', positions, far: true });
  assert.ok(cards.every(item => !item.classes.has('caption-clash')), 'far out, only the root is captioned, and it always is');
});

// #233: a pass while the outline hides the canvas measures nothing, so returning to the map at the same scale,
// selection and detail level still measures.
test('a caption pass on a hidden canvas places nothing, and the next pass at the same key measures', async () => {
  let placed = 0;
  const passes = captionPasses(() => { placed += 1; });
  assert.equal(passes.due('1|a|standard'), true);
  passes.run('1|a|standard', false);
  assert.equal(placed, 0, 'zero geometry: nothing measured');
  assert.equal(passes.due('1|a|standard'), true, 'the same key is still due');
  passes.run('1|a|standard', true);
  assert.equal(placed, 1); assert.equal(passes.due('1|a|standard'), false, 'measured once for this key');
  assert.equal(passes.due('2|a|standard'), true);
  // The camera's captions: a hidden canvas is not laid out, and once it shows again the same view is measured.
  let measured = 0;
  const canvas = { clientWidth: 0, clientHeight: 0 }, world = { dataset: {}, style: { setProperty() {} } };
  const page = { '#canvas': canvas, '#world': world, '#zoom-value': {}, get '#nodes'() { measured++; return { children: [] }; } };
  const camera = canvasCamera({ $: selector => page[selector], state: { map: {}, scale: 1, selected: 'a', positions: {} }, busy: () => false, minimap: () => ({ view() {} }), frame: () => 1 });
  camera.placeCaptions(); assert.equal(measured, 0, 'a hidden canvas is not laid out');
  canvas.clientWidth = 800; camera.placeCaptions(); assert.equal(measured, 1, 'back on the map, captions are measured again');
});

// The canvas's markup for a small map: the root, two ideas under it, one selected.
const canvasMap = { rootId: 'r', nodes: [{ id: 'r', title: 'Root', status: 'explored', questions: [] }, { id: 'a', parentId: 'r', title: 'A short one', status: 'suggested', questions: [] },
  { id: 'b', parentId: 'r', title: 'A title much too long to show whole under its idea on the canvas', status: 'awaiting-answer', questions: [] }],
edges: [{ from: 'r', to: 'a', type: 'contains' }, { from: 'r', to: 'b', type: 'contains' }, { from: 'a', to: 'b', type: 'depends_on' }] };
const canvasView = (extra = {}) => ({ map: canvasMap, rootId: 'r', shown: new Set(['r', 'a', 'b']), hiddenBelow: new Map(), domains: {},
  positions: { r: { x: 0, y: 0 }, a: { x: 100, y: 0 }, b: { x: 0, y: 100 } }, selected: 'a', tabStop: 'a', ...extra });
// The canvas drawn once into fake elements; its ideas' buttons and its connections' paths, in order.
const drawn = view => { const c = fakeCanvas(); c.renderer.render(view); return c; };

// #263: the tooltip repeats the title, so it shows only when the caption is cut, hidden by a clash or zoomed away.
test('a node whose whole caption shows has no tooltip', async () => {
  const css = await readFile(new URL('../skills/explore/assets/app.css', import.meta.url), 'utf8');
  assert.equal(declared(css, '#world:not([data-detail=far]) .node:not(.caption-cut):not(.caption-clash) .node-tooltip', 'display'), 'none');
  assert.equal(declared(css, '#world[data-detail=far] .node.root:not(.caption-cut) .node-tooltip', 'display'), 'none');
  assert.deepEqual(drawn(canvasView()).nodes.children.map(card => card.classes.has('caption-cut')), [false, false, true], 'a cut caption marks its node');
});


// #246: the canvas is one Tab stop, and its keys move the selection; Alt and the arrows still move an idea.
test('canvas keys: arrows and Home choose another idea, Enter and Space the focused one, Alt is left to moving', () => {
  const map = { rootId: 'r', nodes: [{ id: 'r' }, { id: 'a', parentId: 'r' }, { id: 'b', parentId: 'r' }] }, shown = new Set(['r', 'a', 'b']);
  const on = (id, key, extra = {}) => canvasKeyTarget({ key, target: { closest: () => ({ dataset: { node: id } }) }, ...extra }, map, shown);
  assert.equal(on('a', 'ArrowRight'), 'b'); assert.equal(on('a', 'ArrowUp'), 'r'); assert.equal(on('b', 'Home'), 'r');
  assert.equal(on('r', 'ArrowUp'), null, 'handled, nowhere to go');
  assert.equal(on('a', 'Enter'), 'a'); assert.equal(on('a', ' '), 'a');
  assert.equal(on('a', 'ArrowRight', { altKey: true }), undefined); assert.equal(on('a', 'ArrowRight', { ctrlKey: true }), undefined);
  assert.equal(on('a', 'Tab'), undefined);
  assert.equal(canvasKeyTarget({ key: 'ArrowRight', target: { closest: () => null } }, map, shown), undefined);
});

test('one idea is the Tab stop: the shown selection, else the root, else the first shown idea', async () => {
  const map = { rootId: 'r', nodes: [{ id: 'r' }, { id: 'a', parentId: 'r' }, { id: 'b', parentId: 'r' }] };
  assert.equal(canvasTabStop(map, new Set(['r', 'a', 'b']), 'a'), 'a');
  assert.equal(canvasTabStop(map, new Set(['r', 'a', 'b']), null), 'r', 'nothing chosen');
  assert.equal(canvasTabStop(map, new Set(['r', 'a']), 'b'), 'r', 'history shows a step without the selection');
  assert.equal(canvasTabStop(map, new Set(['a', 'b']), 'x'), 'a', 'a focused branch without the root');
  assert.equal(canvasTabStop(map, new Set(), null), null);
  assert.deepEqual(drawn(canvasView({ tabStop: 'b' })).nodes.children.map(card => card.tabIndex), [-1, -1, 0], 'a redraw gives the Tab stop alone tabIndex 0');
  // A new selection moves the Tab stop in place, as a redraw would.
  const c = drawn(canvasView()), cards = c.nodes.children;
  const state = { visibleMap: canvasMap, view: { shown: new Set(['r', 'a', 'b']) }, selected: 'a' };
  selection({ $: () => ({}), state, markCanvas: c.renderer.select, showAddress() {}, afterSelect() {} }).select('b');
  assert.deepEqual(cards.map(card => card.tabIndex), [-1, -1, 0], 'a redraw and a new selection agree');
  assert.deepEqual(cards.map(card => card.getAttribute('aria-current')), [null, null, 'true']);
  assert.deepEqual(cards.map(card => card.classes.has('selected')), [false, false, true]);
});

// #262: an idea is a button marked current when chosen, not a toggle; the canvas is a named group with a description.
test('the selected idea is aria-current, never pressed, and the canvas is a described group', async () => {
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  const cards = drawn(canvasView()).nodes.children;
  assert.deepEqual(cards.map(card => card.getAttribute('aria-current')), [null, 'true', null]);
  assert.ok(cards.every(card => !card.hasAttribute('aria-pressed')), 'no idea is a toggle');
  const canvas = elementById(html, 'canvas').attributes;
  assert.equal(canvas.get('role'), 'group'); assert.equal(canvas.get('aria-roledescription'), 'map'); assert.equal(canvas.get('aria-label'), 'Map canvas');
  assert.deepEqual(canvas.get('aria-describedby').split(/\s+/).sort(), ['canvas-instruction', 'canvas-keys']);
  assert.match(innerHtmlById(html, 'canvas-keys'), /^Up goes to the parent idea/);
  assert.equal(elementById(html, 'canvas-keys').attributes.get('class'), 'visually-hidden');
  assert.equal(elementById(html, 'canvas-instruction').tag, 'div');
});

// UICODE-11 (#219): the canvas keeps its buttons and paths from one redraw to the next.
// A container and elements with just what the renderer uses, counting what it creates, removes and rewrites.
function fakeCanvas() {
  const counts = { created: 0, removed: 0, inner: 0, moved: 0 };
  const container = () => {
    const box = { children: [], get firstChild() { return box.children[0] ?? null; },
      insertBefore(element, before) {
        if (element.parent) { element.parent.children.splice(element.parent.children.indexOf(element), 1); counts.moved++; }
        box.children.splice(before ? box.children.indexOf(before) : box.children.length, 0, element); element.parent = box;
      } };
    return box;
  };
  const element = () => {
    counts.created++;
    const classes = new Set(), attributes = new Map();
    let inner = '';
    const self = { parent: null, dataset: {}, style: {}, tabIndex: 0,
      get nextSibling() { const list = self.parent.children; return list[list.indexOf(self) + 1] ?? null; },
      set className(value) { classes.clear(); for (const name of value.split(' ').filter(Boolean)) classes.add(name); },
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      classes, getAttribute: name => attributes.get(name) ?? null, setAttribute: (name, value) => attributes.set(name, String(value)), hasAttribute: name => attributes.has(name), removeAttribute: name => attributes.delete(name),
      get innerHTML() { return inner; }, set innerHTML(value) { inner = value; counts.inner++; },
      append() {}, remove() { self.parent.children.splice(self.parent.children.indexOf(self), 1); self.parent = null; counts.removed++; } };
    return self;
  };
  const nodes = container(), edges = container();
  const renderer = canvasRenderer({ nodes, edges, document: { createElement: element, createElementNS: element } });
  return { counts, nodes, edges, renderer };
}

test('drawing the same map twice creates and removes nothing, and writes nothing inside the ideas again', () => {
  const c = fakeCanvas();
  c.renderer.render(canvasView());
  assert.equal(c.nodes.children.length, 3); assert.equal(c.edges.children.length, 3);
  assert.deepEqual(c.nodes.children.map(card => card.dataset.node), ['r', 'a', 'b']);
  assert.deepEqual({ ...c.nodes.children[1].style }, { left: '100px', top: '0px' });
  const first = { ...c.counts };
  c.renderer.render(canvasView());
  assert.deepEqual(c.counts, first, 'no element made, removed, moved or rewritten');
});

test('a changed idea is updated in place; classes others add in place stay; a hidden idea is removed', () => {
  const c = fakeCanvas();
  c.renderer.render(canvasView());
  const [root, a] = c.nodes.children;
  a.classList.add('caption-clash'); a.classList.add('filter-muted'); // Added in place by the caption pass and a filter.
  const renamed = { ...canvasMap, nodes: canvasMap.nodes.map(node => (node.id === 'a' ? { ...node, title: 'Renamed', status: 'running' } : node)) };
  c.renderer.render(canvasView({ map: renamed, selected: 'r', tabStop: 'r', positions: { r: { x: 0, y: 0 }, a: { x: 120, y: 0 }, b: { x: 0, y: 100 } } }));
  assert.equal(c.nodes.children[1], a, 'the same button');
  assert.match(a.innerHTML, /Renamed/); assert.equal(a.getAttribute('aria-label').startsWith('Renamed, '), true);
  assert.ok(a.classes.has('caption-clash') && a.classes.has('filter-muted'), 'others\' classes are left alone');
  assert.equal(a.classes.has('selected'), false); assert.equal(a.hasAttribute('aria-current'), false); assert.equal(a.tabIndex, -1);
  assert.ok(root.classes.has('selected')); assert.equal(root.getAttribute('aria-current'), 'true'); assert.equal(root.tabIndex, 0);
  assert.equal(a.style.left, '120px');
  const created = c.counts.created;
  c.renderer.render(canvasView({ shown: new Set(['r', 'b']) }));
  assert.deepEqual(c.nodes.children.map(card => card.dataset.node), ['r', 'b']); assert.equal(c.edges.children.length, 1);
  assert.equal(c.counts.created, created, 'hiding creates nothing');
  c.renderer.render(canvasView());
  assert.deepEqual(c.nodes.children.map(card => card.dataset.node), ['r', 'a', 'b'], 'a shown again idea takes its place in map order');
});

// The renderer is the one owner of the chosen idea's mark: a selection between redraws, then a redraw with another
// selection (opening the same map again, say), leaves one idea marked.
test('a selection between redraws and a later redraw leave only one idea selected', () => {
  const c = drawn(canvasView({ selected: 'a', tabStop: 'a' })), [root, a, b] = c.nodes.children;
  c.renderer.select('b', 'b');
  assert.deepEqual([root, a, b].map(card => card.classes.has('selected')), [false, false, true]);
  c.renderer.render(canvasView({ selected: 'r', tabStop: 'r' }));
  assert.deepEqual([root, a, b].map(card => card.classes.has('selected')), [true, false, false], 'only the root is selected');
  assert.deepEqual([root, a, b].map(card => card.getAttribute('aria-current')), ['true', null, null]);
  assert.deepEqual([root, a, b].map(card => card.tabIndex), [0, -1, -1]);
});

// A drag finds an idea's connections by the ends the renderer writes on each path (connectionsOf in canvas.js).
test('every connection on the canvas names its ends', () => {
  const c = drawn(canvasView());
  assert.deepEqual(c.edges.children.map(path => [path.dataset.from, path.dataset.to]), [['r', 'a'], ['r', 'b'], ['a', 'b']]);
  assert.deepEqual(connectionsOf(c.edges.children, 'a').map(path => path.dataset.to), ['a', 'b'], 'a drag of a moves both its connections');
  assert.equal(drawn(canvasView({ shown: new Set(['r', 'a']) })).edges.children.length, 1, 'only connections between shown ideas');
});
