import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { connectionsOf, redrawConnections, hideClashingCaptions, canvasKeyTarget } from '../skills/explore/assets/canvas.js';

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

// #263: the tooltip repeats the title, so it shows only when the caption is cut, hidden by a clash or zoomed away.
test('a node whose whole caption shows has no tooltip', async () => {
  const css = await readFile(new URL('../skills/explore/assets/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n#world:not\(\[data-detail=far\]\) \.node:not\(\.caption-cut\):not\(\.caption-clash\) \.node-tooltip\{display:none\}\n/);
  assert.match(css, /\n#world\[data-detail=far\] \.node\.root:not\(\.caption-cut\) \.node-tooltip\{display:none\}\n/);
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /\$\{caption === n\.title \? '' : 'caption-cut'\}/, 'a cut caption marks its node');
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

test('only the selected idea is a Tab stop, in the template and after a new selection', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /data-node="\$\{esc\(n\.id\)\}" tabindex="\$\{n\.id === state\.selected \? 0 : -1\}"/);
  assert.match(app, /card\.tabIndex = chosen \? 0 : -1;/);
});

// #262: an idea is a button marked current when chosen, not a toggle; the canvas is a named group with a description.
test('the selected idea is aria-current, never pressed, and the canvas is a described group', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  const template = app.slice(app.indexOf('`<button class="node '), app.indexOf('</button>`', app.indexOf('`<button class="node ')));
  assert.doesNotMatch(template, /aria-pressed/); assert.match(template, /\$\{n\.id === state\.selected \? ' aria-current="true"' : ''\}/);
  assert.match(app, /if \(chosen\) card\.setAttribute\('aria-current', 'true'\); else card\.removeAttribute\('aria-current'\);/);
  assert.doesNotMatch(app, /card\.setAttribute\('aria-pressed'/);
  assert.match(html, /<div id="canvas" class="canvas" role="group" aria-roledescription="map" aria-label="Constellation" aria-describedby="canvas-instruction canvas-keys">/);
  assert.match(html, /<p id="canvas-keys" class="visually-hidden">Up goes to the parent idea/);
  assert.match(html, /<div id="canvas-instruction" class="canvas-instruction">/);
});

test('every connection on the canvas names its ends', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /<path class="edge [^>]*data-from="\$\{esc\(e\.from\)\}" data-to="\$\{esc\(e\.to\)\}"/);
});
