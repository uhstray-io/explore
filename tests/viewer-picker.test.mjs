import test from 'node:test';
import assert from 'node:assert/strict';
import { viewerPicker } from '../skills/explore/assets/viewer-picker.js';
import { fakeDom } from './helpers/fake-dom.mjs';

// The viewer picker controller (I4): nothing is chosen at first, and Download needs a preview of this exact
// selection, of this map, at its current revision. Illustrative maps only.
const idea = (id, parentId, title) => ({ id, parentId, title, kind: parentId ? 'research' : 'idea' });
const mapAt = revision => ({ id: 'map-1', revision, rootId: 'root', nodes: [idea('root', null, 'Root'), idea('a', 'root', 'Sync'), idea('b', 'a', 'Conflicts'), idea('c', 'root', 'Budget')] });
const reply = (revision, count) => ({ mapId: 'map-1', revision, count, html: '<html>file</html>', filename: 'notes.html', data: { heading: 'Notes', nodes: [{ title: 'Sync', kind: 'research', labels: ['Explored'], premise: 'P.', questions: [] }] } });

function setup({ api } = {}) {
  const dom = fakeDom(), changes = [], calls = [];
  const state = { map: mapAt(1) };
  const picker = viewerPicker({ api: api ?? (async (route, body) => { calls.push([route, body]); return reply(state.map.revision, body.nodes.length); }), map: () => state.map, onChange: () => changes.push(true) });
  const tree = dom.element('viewer-tree');
  const pick = id => tree.querySelectorAll('[data-viewer-pick]').find(input => input.dataset.viewerPick === id);
  const part = (id, which) => tree.querySelectorAll('[data-viewer-part]').find(input => input.dataset.id === id && input.dataset.viewerPart === which);
  const tick = (input, checked = true) => { input.checked = checked; return tree.fire('change', { target: input }); };
  return { dom, state, picker, changes, calls, tree, pick, part, tick, preview: dom.element('viewer-preview'), status: dom.element('export-status'), shown: dom.element('viewer-preview-text') };
}

test('nothing is chosen at first: Preview is off, there is nothing to download, and the list has one row per idea', () => {
  const io = setup();
  try {
    io.picker.show(true);
    assert.equal(io.dom.element('viewer-pick').hidden, false);
    assert.equal(io.tree.children.length, 4, 'one row per idea');
    assert.ok(io.tree.querySelectorAll('[data-viewer-pick]').every(input => !input.checked));
    assert.ok(io.tree.querySelectorAll('[data-viewer-part]').every(input => input.disabled), 'the parts wait for the idea');
    assert.equal(io.preview.disabled, true); assert.equal(io.picker.ready(), false);
    io.picker.show(false); assert.equal(io.dom.element('viewer-pick').hidden, true);
  } finally { io.dom.remove(); }
});

test('Download stays off until this exact selection is previewed, and any change to the selection or the revision clears the preview', async () => {
  const io = setup(), saved = [];
  try {
    io.picker.show(true);
    await io.tick(io.pick('a'));
    assert.equal(io.preview.disabled, false); assert.equal(io.picker.ready(), false, 'chosen is not previewed');
    io.picker.download((...args) => saved.push(args)); assert.deepEqual(saved, [], 'nothing is saved without a preview');
    assert.match(io.status.textContent, /Preview the file first/);
    await io.preview.fire('click');
    assert.deepEqual(io.calls, [['/maps/map-1/viewer', { expectedRevision: 1, nodes: [{ id: 'a', answers: true, findings: true }] }]]);
    assert.equal(io.picker.ready(), true); assert.equal(io.shown.hidden, false); assert.match(io.shown.textContent, /Sync — research · Explored/);
    assert.match(io.status.textContent, /1 idea\./);
    io.picker.download((...args) => saved.push(args));
    assert.deepEqual(saved, [['<html>file</html>', 'text/html;charset=utf-8', 'notes.html']]); assert.match(io.status.textContent, /^Downloaded notes\.html\./);
    // A different selection: the preview is gone.
    await io.tick(io.part('a', 'answers'), false);
    assert.equal(io.picker.ready(), false); assert.equal(io.shown.hidden, true);
    await io.preview.fire('click'); assert.equal(io.picker.ready(), true);
    assert.deepEqual(io.calls.at(-1)[1].nodes, [{ id: 'a', answers: false, findings: true }], 'the part choice is what is sent');
    // A newer revision of the map: the preview no longer describes it.
    io.state.map = mapAt(2); io.picker.mapChanged();
    assert.equal(io.picker.ready(), false); assert.match(io.status.textContent, /The map changed, so preview again/);
    assert.equal(io.tree.querySelectorAll('[data-viewer-pick]').find(input => input.dataset.viewerPick === 'a').checked, true, 'a newer revision of the same map keeps the choice');
  } finally { io.dom.remove(); }
});

test('Select this branch chooses the idea and everything below it, and another map starts with nothing chosen', async () => {
  const io = setup();
  try {
    io.picker.show(true);
    const branchButton = io.tree.children.map(row => row.children.find(child => child.dataset?.viewerBranch)).find(Boolean);
    assert.equal(branchButton.dataset.viewerBranch, 'root', 'the first idea with ideas below it');
    const parent = io.tree.children.map(row => row.children.find(child => child.dataset?.viewerBranch === 'a')).find(Boolean);
    await io.tree.fire('click', { target: parent });
    const chosen = io.tree.querySelectorAll('[data-viewer-pick]').filter(input => input.checked).map(input => input.dataset.viewerPick).sort();
    assert.deepEqual(chosen, ['a', 'b']); assert.equal(io.preview.disabled, false);
    io.state.map = { ...mapAt(1), id: 'map-2' }; io.picker.mapChanged();
    assert.ok(io.tree.querySelectorAll('[data-viewer-pick]').every(input => !input.checked), 'a different map keeps no choice');
    assert.equal(io.preview.disabled, true);
  } finally { io.dom.remove(); }
});

test('a reply that arrives after the selection or the map changed is dropped, and a failed preview says why', async () => {
  let release;
  const io = setup({ api: () => new Promise(resolve => { release = resolve; }) });
  try {
    io.picker.show(true);
    await io.tick(io.pick('a'));
    const pending = io.preview.fire('click');
    await io.tick(io.pick('c')); // The selection changes while the file is being made.
    release(reply(1, 1)); await pending;
    assert.equal(io.picker.ready(), false); assert.equal(io.shown.hidden, true); assert.match(io.status.textContent, /changed meanwhile/);
  } finally { io.dom.remove(); }
  const failing = setup({ api: async () => { throw new Error('The map moved on.'); } });
  try {
    failing.picker.show(true);
    await failing.tick(failing.pick('a')); await failing.preview.fire('click');
    assert.equal(failing.status.textContent, 'The map moved on.'); assert.equal(failing.picker.ready(), false);
    assert.ok(failing.changes.length >= 2, 'the export panel is told after every preview, so Download follows');
  } finally { failing.dom.remove(); }
});
