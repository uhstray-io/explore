import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { servedAssets, assetsDirectory } from '../skills/explore/scripts/asset-graph.mjs';
import { accentClass } from '../skills/explore/assets/canvas.js';
import { canvasRenderer } from '../skills/explore/assets/canvas-view.js';
import { testRoot } from './helpers/temp.mjs';

// SEC-15 (#192): the app's policy allows no inline style, so markup a map value slipped into the page cannot draw an
// overlay. Each idea's position is set through the element's style after insertion, which the policy allows.
test('the served policy allows no inline style or script', async () => {
  await mkdir(testRoot, { recursive: true });
  const app = await startServer({ workspace: await mkdtemp(path.join(testRoot, 'style-policy-')), port: 0 });
  try {
    for (const route of ['/', '/app.js', '/api/maps']) {
      const policy = (await fetch(app.address + route)).headers.get('content-security-policy');
      assert.match(policy, /(^|; )style-src 'self';/, route); assert.match(policy, /(^|; )script-src 'self';/, route);
      assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/, route);
    }
  } finally { await app.close(); }
});

test('no served page or script writes a style attribute the policy would refuse', async () => {
  // The printable export writes its own document with its own policy, so its <style> element is not the page's.
  for (const name of servedAssets().filter(name => /\.(js|html)$/.test(name))) {
    const source = await readFile(path.join(assetsDirectory, name), 'utf8');
    assert.doesNotMatch(source, /\sstyle\s*=\s*["'`$]/, `${name} writes a style attribute`);
    assert.doesNotMatch(source, /setAttribute\(\s*['"]style['"]|\.cssText\s*=/, `${name} sets inline style text`);
  }
});

test('the canvas places its ideas through their style, never a style attribute, and accents are classes', () => {
  // Elements with just what the renderer uses; a style attribute written any other way would throw.
  const element = () => {
    const classes = new Set(), attributes = new Map();
    return { dataset: {}, style: {}, tabIndex: 0, nextSibling: null, innerHTML: '', className: '', append() {},
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      getAttribute: name => attributes.get(name) ?? null, hasAttribute: name => attributes.has(name), removeAttribute: name => attributes.delete(name),
      setAttribute: (name, value) => { assert.notEqual(name.toLowerCase(), 'style', 'no style attribute'); attributes.set(name, value); } };
  };
  const container = () => ({ children: [], firstChild: null, insertBefore(child) { this.children.push(child); } });
  const nodes = container(), map = { rootId: 'a', nodes: [{ id: 'a', title: 'A', status: 'explored', questions: [] }, { id: 'b', parentId: 'a', title: 'B', status: 'explored', questions: [] }], edges: [] };
  canvasRenderer({ nodes, edges: container(), document: { createElement: element, createElementNS: element } })
    .render({ map, rootId: 'a', shown: new Set(['a', 'b']), hiddenBelow: new Map(), domains: {}, positions: { a: { x: 12.5, y: -4 }, b: { x: 0, y: 30 } }, selected: null, tabStop: 'a' });
  assert.deepEqual(nodes.children.map(item => item.style), [{ left: '12.5px', top: '-4px' }, { left: '0px', top: '30px' }]);
  assert.deepEqual(['a', 'b', 'c', 'd'].map(id => accentClass({ a: 0, b: 1, c: 5 }, id)), ['accent-0', 'accent-1', 'accent-2', 'accent-0']);
});
