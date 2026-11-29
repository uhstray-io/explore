import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exampleMap, exampleView, examplePointers, exampleIds, exampleBar, exampleBarHtml, pointersSeen } from '../skills/explore/assets/example-map.js';
import { readOnlyNote } from '../skills/explore/assets/history.js';
import { presentation } from '../skills/explore/assets/graph.js';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { serverFixture, apiClient } from './helpers/server.mjs';
import { browserToken } from './helpers/browser.mjs';
import { testDirectory } from './helpers/temp.mjs';
import { Store } from '../skills/explore/scripts/store.mjs';

// PRODUCT-24 (#367): the example map is a read-only fixture in the browser; nothing is saved.
const memoryStorage = () => { const items = new Map(); return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)), removeItem: key => items.delete(key) }; };

test('opening the example writes nothing: the route that saved it is gone and ideas/ stays empty', async () => {
  const { app, workspace, close } = await serverFixture({}, 'example-');
  try {
    const user = apiClient(app, await browserToken(app));
    assert.equal((await user.call('/demo', {})).status, 404);
    assert.deepEqual((await user.call('/maps')).body.maps, []);
    assert.deepEqual((await readdir(path.join(workspace, 'ideas')).catch(() => [])).filter(name => name.startsWith('map-')), [], 'no map under ideas/');
  } finally { await close(); }
  const source = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  const from = source.indexOf('function openExample('), open = source.slice(from, source.indexOf('\n}', from));
  assert.ok(from > 0);
  assert.doesNotMatch(open, /api\(/, 'the app builds the example in the tab and never asks the server');
  // One predicate turns off every feature that reads the server's copy, Map tools (and so its palette rows) included.
  assert.match(source, /const savedMap = \(\) => \(state\.example \? null : state\.map\);/);
  assert.match(source, /mapToolsLauncher\(\{ \$, map: \(\) => \(savedMap\(\) \? state\.visibleMap : null\) \}\)/);
  assert.match(source, /historyPanel\(\{[^}]*savedMap \}\)/);
});

test('the example shows each moment of the loop once, and is a valid map', () => {
  const map = exampleMap(), node = id => map.nodes.find(entry => entry.id === id);
  assert.deepEqual(validateMap(map).errors, []);
  assert.equal(node(exampleIds.question).status, 'awaiting-answer'); assert.equal(node(exampleIds.question).questions[0].answer, null);
  assert.equal(presentation(node(exampleIds.suggested)).label, 'Unexplored');
  assert.equal(node(exampleIds.finding).status, 'explored'); assert.equal(node(exampleIds.finding).reviewState, 'unreviewed'); assert.equal(node(exampleIds.finding).sources.length, 1);
  assert.equal(node(exampleIds.flagged).stale, true);
  assert.ok(exampleView().nodes.every(entry => entry.completed === false && entry.hasFindings === (entry.status === 'explored')), 'shaped like a map the server sends');
});

test('the example is read-only with a note that says nothing is saved', () => {
  assert.match(readOnlyNote({ historyStep: 0, versionPreview: null, example: true }), /nothing here is saved/);
  assert.equal(readOnlyNote({ historyStep: null, example: false }), '');
});

test('the banner offers Start your own, and the three pointers show in order on the first look only', () => {
  const previous = globalThis.localStorage; globalThis.localStorage = memoryStorage();
  try {
    const bar = { hidden: true, innerHTML: '', querySelector: () => null }, chosen = []; let started = 0;
    const example = exampleBar({ bar, select: id => chosen.push(id), startOwn: () => { started++; } });
    example.show();
    assert.equal(bar.hidden, false); assert.match(bar.innerHTML, /Example — nothing here is saved\./); assert.match(bar.innerHTML, /data-example-start>Start your own/);
    for (const [index, pointer] of examplePointers.entries()) {
      assert.match(bar.innerHTML, new RegExp(pointer.text.replace(/[.?]/g, '\\$&'))); assert.equal(chosen.at(-1), pointer.nodeId, 'the pointer chooses the idea it describes');
      assert.equal(pointersSeen(), index); example.clicks['data-example-pointer']();
    }
    assert.doesNotMatch(bar.innerHTML, /data-example-pointer/, 'all three were dismissed');
    example.show(); assert.doesNotMatch(bar.innerHTML, /data-example-pointer/, 'and they stay dismissed in this browser');
    example.clicks['data-example-start'](); assert.equal(started, 1);
    example.hide(); assert.equal(bar.hidden, true);
  } finally { globalThis.localStorage = previous; }
  assert.equal(pointersSeen(), 0, 'without storage the pointers start again, and nothing breaks');
  assert.match(exampleBarHtml(0), /data-example-pointer>Got it/);
});

test('saved example maps from before stay ordinary maps', async () => {
  // A map in the shape the removed Store.demo() saved: `demo: true`, revision 0, and an `example-created` event.
  const workspace = await testDirectory('example-saved-'), ideas = path.join(workspace, 'ideas');
  const created = await new Store(ideas).create({ title: 'An app that works offline', idea: 'A shared field notebook.' });
  const file = path.join(ideas, created.id, 'map.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  const first = saved.history[0];
  Object.assign(saved, { demo: true, revision: 0, jobs: [], history: [{ ...first, type: 'example-created', detail: 'Illustrative content, not agent research.' }] });
  saved.nodes[0].status = 'explored';
  await writeFile(file, JSON.stringify(saved, null, 2));
  const store = new Store(ideas);
  const listed = (await store.list()).find(entry => entry.id === created.id);
  assert.equal(listed.demo, true, 'listed as an example map');
  const map = await store.get(created.id);
  assert.equal(map.demo, true); assert.equal(map.history.at(-1).type, 'example-created');
  assert.deepEqual(validateMap(saved).errors, []);
  const rail = await readFile(new URL('../skills/explore/assets/rail.js', import.meta.url), 'utf8');
  assert.match(rail, /map\.demo \? 'Example map'/, 'the rail still labels them');
});
