import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { connectionsOf, redrawConnections } from '../skills/explore/assets/canvas.js';

const fakePath = (from, to) => ({ dataset: { from, to }, d: 'unchanged', setAttribute(name, value) { assert.equal(name, 'd'); this.d = value; } });

test('a drag redraws only the dragged idea’s connections (#231)', () => {
  const paths = [fakePath('root', 'a'), fakePath('a', 'b'), fakePath('root', 'c'), fakePath('c', 'a'), fakePath('c', 'd')];
  const moving = connectionsOf(paths, 'a');
  assert.deepEqual(moving.map(path => `${path.dataset.from}-${path.dataset.to}`), ['root-a', 'a-b', 'c-a']);
  const positions = { root: { x: 0, y: 0 }, a: { x: 10, y: 20 }, b: { x: 5, y: 5 }, c: { x: -3, y: 4 }, d: { x: 1, y: 1 } };
  redrawConnections(moving, positions);
  assert.deepEqual(paths.map(path => path.d), ['M 0 0 L 10 20', 'M 10 20 L 5 5', 'unchanged', 'M -3 4 L 10 20', 'unchanged']);
});

test('every connection on the canvas names its ends', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /<path class="edge [^>]*data-from="\$\{esc\(e\.from\)\}" data-to="\$\{esc\(e\.to\)\}"/);
});
