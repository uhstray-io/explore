import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { historySteps } from '../skills/explore/assets/history.js';
import { historyPanel, historyStepWords, additionsOnly } from '../skills/explore/assets/history-panel.js';
import { resetMapView } from '../skills/explore/assets/app-state.js';

// One History panel (#361): saved versions, and before them the growth steps from before the first version.
const node = (id, parentId = 'root') => ({ id, parentId: id === 'root' ? null : parentId, kind: 'idea', title: `Idea ${id}`, summary: '', status: 'explored', reviewState: 'unreviewed', questions: [], sources: [] });
const contains = (from, to) => ({ from, to, type: 'contains' });
function grownMap() {
  return { id: 'map-1', title: 'Field notes', revision: 9, rootId: 'root', nodes: ['root', 'a', 'b', 'c'].map(id => node(id)), edges: [contains('root', 'a'), contains('root', 'b'), contains('root', 'c')], jobs: [],
    growth: { version: 1, batches: [
      { sequence: 1, at: '2026-01-01T10:00:00.000Z', nodeIds: ['root'], edges: [] },
      { sequence: 2, at: '2026-01-02T10:00:00.000Z', nodeIds: ['a'], edges: [contains('root', 'a')] },
      { sequence: 3, at: '2026-01-03T10:00:00.000Z', nodeIds: ['b'], edges: [contains('root', 'b')] },
      { sequence: 4, at: '2026-03-01T10:00:00.000Z', nodeIds: ['c'], edges: [contains('root', 'c')] }, // After the first version: the versions show it.
    ] } };
}
// Newest first, as the server lists them.
const versions = () => [
  { id: 'v2', at: '2026-03-02T10:00:00.000Z', labels: ['result'], revision: 8 },
  { id: 'v1', at: '2026-02-01T10:00:00.000Z', labels: ['answered'], author: 'Ana <b>', revision: 5 },
];

test('a map with three growth batches before its first version and two versions has five steps, the first three additions only', () => {
  const steps = historySteps(grownMap(), versions());
  assert.deepEqual(steps.map(step => step.kind), ['growth', 'growth', 'growth', 'version', 'version']);
  assert.deepEqual(steps.slice(3).map(step => step.version.id), ['v1', 'v2'], 'versions oldest first');
  for (const step of steps.slice(0, 3)) assert.ok(historyStepWords(step).startsWith(additionsOnly), historyStepWords(step));
  assert.equal(historyStepWords(steps[1]), `${additionsOnly} · 2 ideas · 1 connection`);
  assert.equal(historyStepWords(steps[3]), 'Answer saved · Ana <b>'); assert.equal(historyStepWords(steps[4]), 'Agent result');
});

test('a map with no versions (format 1, like the owner\'s) shows its growth steps, and undated additions stay unknown', () => {
  const map = grownMap();
  assert.deepEqual(historySteps(map, []).map(step => step.kind), ['growth', 'growth', 'growth', 'growth']);
  map.nodes.push(node('legacy')); // No batch and no date: its own step, with no date.
  const steps = historySteps(map, versions());
  const unknown = steps.filter(step => step.kind === 'growth').at(-1);
  assert.equal(unknown.at, null, 'the unknown step keeps no date'); assert.match(historyStepWords(unknown), / · dates unknown$/);
  assert.equal(steps.length, 6);
});

// A fake page: elements by selector, with listeners, attributes, text and focus.
function fakePage() {
  const elements = new Map(), focused = [];
  const element = selector => {
    if (!elements.has(selector)) {
      const handlers = {};
      elements.set(selector, { selector, hidden: true, disabled: false, textContent: '', value: '', max: '', innerHTML: '', dataset: {}, attributes: {},
        setAttribute(name, value) { this.attributes[name] = value; }, addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
        fire(type, event = {}) { return Promise.all((handlers[type] || []).map(fn => fn(event))); }, focus() { focused.push(selector); } });
    }
    return elements.get(selector);
  };
  return { $: element, focused };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function panel({ list = versions(), held = null } = {}) {
  const io = fakePage(), calls = [], actions = [], toasts = [];
  const state = { map: grownMap(), contributor: 'Ana <b>', historyStep: null, historySource: null, versionPreview: null, versionChoice: null };
  const api = async (path, body) => {
    calls.push(body ? ['POST', path] : path);
    if (path.endsWith('/versions')) {
      if (held?.hold) await new Promise(resolve => held.release.push(resolve)); // The test lets it answer.
      return { versions: structuredClone(list), earlierMissing: false };
    }
    const id = decodeURIComponent(path.split('/').at(-1)), version = list.find(item => item.id === id), map = grownMap();
    map.nodes = map.nodes.filter(item => id === 'v2' || item.id !== 'c');
    return { version, map, revision: 9, counts: { nodesAdded: 0, nodesRemoved: 1, nodesChanged: 0, linksAdded: 0, linksRemoved: 1 }, reopened: [] };
  };
  let view;
  view = historyPanel({ $: io.$, state, api, act: async (...args) => { actions.push(args); return true; }, toast: message => toasts.push(message), redraw: () => view.render(), busy: () => false,
    timers: { set: fn => { fn(); return 1; }, clear() {} } });
  return { io, state, view, calls, actions, toasts, click: dataset => io.$('#history-panel').fire('click', { target: { closest: () => ({ dataset }) } }) };
}

test('History opens on the newest step, previews versions and growth read-only, and browsing never writes or queues work', async () => {
  const { io, state, calls, actions } = panel();
  await io.$('#show-history').fire('click'); await tick();
  assert.equal(io.$('#history-panel').hidden, false); assert.equal(io.$('#show-history').attributes['aria-expanded'], 'true');
  assert.equal(state.versionPreview.version.id, 'v2', 'the newest version is previewed');
  assert.match(io.$('#history-description').textContent, /^Step 5 of 5 · Agent result$/); assert.equal(io.$('#history-slider').max, '4');
  assert.match(io.$('#history-version').innerHTML, /Restore this version/); assert.match(io.$('#history-version').innerHTML, /Name this version/);
  await io.$('#history-slider').fire('input', { target: { value: '1' } });
  assert.equal(state.versionPreview, null); assert.equal(state.historyStep, 1, 'a growth step shows that growth step');
  assert.equal(state.historySource.revision, 9, 'growth uses the live map\'s content'); assert.equal(io.$('#history-version').innerHTML, '', 'nothing to restore on a growth step');
  assert.match(io.$('#history-description').textContent, new RegExp(`^Step 2 of 5 · ${additionsOnly}`));
  await io.$('#history-next').fire('click'); await io.$('#history-next').fire('click'); await tick();
  assert.equal(state.versionPreview.version.id, 'v1'); assert.equal(io.$('#history-slider').value, '3');
  assert.deepEqual(actions, [], 'browsing never acts');
  assert.ok(calls.every(call => typeof call === 'string'), 'only reads'); assert.deepEqual(calls, ['/maps/map-1/versions', '/maps/map-1/versions/v2', '/maps/map-1/versions/v1']);
});

test('History escapes a version\'s name and author (#226)', async () => {
  const bad = '<img src=x onerror=alert(1)>';
  const { io } = panel({ list: [{ id: 'v2', at: '2026-03-02T10:00:00.000Z', labels: ['result'], revision: 8, name: `x" onmouseover="${bad}`, author: bad }] });
  await io.$('#show-history').fire('click'); await tick();
  const html = io.$('#history-version').innerHTML;
  assert.ok(!html.includes('<img') && !html.includes('" onmouseover="'), html);
  assert.match(html, /value="x&quot; onmouseover=&quot;&lt;img/);
});

test('Escape, Close or Return to live close History, with or without a preview, and focus the History button', async () => {
  const { io, state } = panel();
  await io.$('#show-history').fire('click'); await tick();
  await io.$('#history-panel').fire('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(io.$('#history-panel').hidden, true); assert.equal(io.focused.at(-1), '#show-history');
  assert.equal(state.historyStep, null); assert.equal(state.versionPreview, null); assert.equal(state.historySource, null);
  await io.$('#show-history').fire('click'); await tick();
  await io.$('#history-slider').fire('input', { target: { value: '0' } }); // A growth step: no version previewed.
  await io.$('#return-live').fire('click');
  assert.equal(io.$('#history-panel').hidden, true); assert.equal(io.focused.at(-1), '#show-history'); assert.equal(state.historyStep, null);
  await io.$('#show-history').fire('click'); await tick();
  io.focused.length = 0; await io.$('#show-history').fire('click');
  assert.equal(io.$('#history-panel').hidden, true, 'the button closes it too'); assert.deepEqual(io.focused, ['#show-history']);
  const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.equal(page.match(/id="show-history"/g).length, 1); assert.doesNotMatch(page, /id="(show-versions|versions-panel)"|Growth history/, 'one History button and one panel');
});

test('Undo names the change in plain words, previews it, and Undo or Restore are the only writes', async () => {
  const { io, state, actions, toasts, click } = panel({ list: [...versions(), { id: 'v0', at: '2026-01-20T10:00:00.000Z', labels: ['activated'], revision: 4 }] });
  await io.$('#show-history').fire('click'); await tick();
  assert.match(io.$('#history-undo').innerHTML, /Undo last change: Answer saved/);
  await click({ versionUndo: '' }); await tick();
  assert.equal(state.versionChoice.undo.undoing.id, 'v1'); assert.equal(io.$('#history-undo').innerHTML, '', 'no second Undo while one is shown');
  const shown = io.$('#history-version').innerHTML;
  assert.match(shown, /Undo “Answer saved”/); assert.match(shown, /Ana &lt;b&gt;/); assert.doesNotMatch(shown, /Ana <b>/, 'names are literal text');
  assert.match(shown, /removes 1 idea/); assert.match(shown, /data-version-restore>Undo</); assert.doesNotMatch(shown, /\banswered\b|\bresult\b/, 'internal event names never show');
  assert.equal(io.$('#history-slider').value, '3', 'the slider moved to the version Undo restores');
  await click({ versionRestore: '' });
  assert.deepEqual(actions, [[null, 'restore-version', { version: 'v0', expectedRevision: 9, undo: true }]]);
  assert.equal(toasts.at(-1), 'Undone. History keeps the change you undid.'); assert.equal(io.$('#history-panel').hidden, true);
});

test('History reopened while a save\'s reload runs waits for that reload and shows its step, not a stale label over a live canvas', async () => {
  const held = { hold: false, release: [] };
  const { io, state, view } = panel({ held });
  await io.$('#show-history').fire('click'); await tick();
  await io.$('#history-slider').fire('input', { target: { value: '1' } }); // A growth step: no version is previewed.
  held.hold = true; state.map = { ...state.map, revision: 10 }; view.mapChanged(); // A save: the versions are listed again.
  assert.equal(held.release.length, 1, 'the reload is running');
  await io.$('#show-history').fire('click'); // Close…
  const opening = io.$('#show-history').fire('click'); await tick(); // …and open again before the reload answers.
  assert.equal(io.$('#history-description').textContent, 'Loading history…');
  assert.equal(held.release.length, 1, 'no second request: it waits for the one running');
  held.release.shift()(); await opening; await tick();
  assert.match(io.$('#history-description').textContent, /^Step 5 of 5 · Agent result$/);
  assert.equal(state.versionPreview?.version.id, 'v2', 'the step the label names is the one shown');
});

test('reset forgets the open map\'s history, leaving the map clears its preview, and History is enabled only while a map is open', async () => {
  const { io, state, view, calls } = panel();
  await io.$('#show-history').fire('click'); await tick();
  assert.equal(io.$('#show-history').disabled, false);
  view.reset(); resetMapView(state); state.map = null; view.render(); // As leaving a map does.
  assert.equal(view.isOpen(), false); assert.equal(io.$('#history-panel').hidden, true);
  assert.equal(state.versionPreview, null); assert.equal(state.versionChoice, null); assert.equal(state.historySource, null); assert.equal(state.historyStep, null);
  assert.equal(io.$('#show-history').disabled, true, 'no map: nothing to show');
  calls.length = 0; await io.$('#show-history').fire('click'); await tick();
  assert.deepEqual(calls, [], 'a click with no map does nothing'); assert.equal(view.isOpen(), false);
  state.map = grownMap(); view.render();
  assert.equal(io.$('#show-history').disabled, false, 'a map with nothing saved yet still opens History');
});

test('the default timers work as a browser runs them, so opening a map can reset History', () => {
  // A browser refuses clearTimeout and setTimeout called as another object's methods ("Illegal invocation"), which
  // stopped every map from opening; Node does not, so this stands in for the browser.
  const { clearTimeout: clear, setTimeout: set } = globalThis;
  const strict = native => function (...args) { if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation'); return native(...args); };
  globalThis.clearTimeout = strict(clear); globalThis.setTimeout = strict(set);
  try {
    const io = fakePage(), state = { map: grownMap(), historyStep: null, historySource: null, versionPreview: null, versionChoice: null };
    const view = historyPanel({ $: io.$, state, api: async () => ({ versions: [] }), act: async () => true, toast() {}, redraw() {}, busy: () => false });
    assert.doesNotThrow(() => view.reset());
  } finally { globalThis.clearTimeout = clear; globalThis.setTimeout = set; }
});
