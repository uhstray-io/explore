import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { isAgentAction } from '../skills/explore/scripts/job-types.mjs';
import { shortcutFor, canvasCommands, resetQuestion } from '../skills/explore/assets/canvas-commands.js';
import { ideaEditorItems, renameEditorHtml, canRename, closeSavedEditor } from '../skills/explore/assets/idea-editors.js';
import { versionLabel } from '../skills/explore/assets/versions-view.js';
import { testRoot } from './helpers/temp.mjs';

// #164 (owner decisions): a suggested idea can be renamed in place, an explored one cannot; Reset layout clears every
// saved position for everyone, after a confirmation that says so; the canvas has keys for zoom, fit, focus and undo.
// Illustrative maps only.
async function fixture() {
  await mkdir(testRoot, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(testRoot, 'authoring-')), 'ideas'));
  let map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  const packet = await store.claim('test', map.id);
  map = await store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'Sync matters.', body: 'Fixture.', suggestions: [{ title: 'Conflcit handling', body: 'Typo in the title.' }] });
  return { store, map, act: async input => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input }) };
}

test('a suggested idea is renamed and the rename is a version; an explored idea keeps its title', async () => {
  const { store, map, act } = await fixture(), suggested = map.nodes[1];
  const before = (await store.versions.list(map.id)).versions.length;
  const renamed = await act({ type: 'rename', nodeId: suggested.id, title: '  Conflict handling  ' });
  assert.equal(renamed.nodes[1].title, 'Conflict handling'); assert.equal(renamed.nodes[1].status, 'suggested', 'nothing starts');
  const versions = (await store.versions.list(map.id)).versions;
  assert.equal(versions.length, before + 1);
  assert.match(versionLabel(versions.find(version => version.labels.includes('renamed'))), /^Idea renamed/);
  await assert.rejects(act({ type: 'rename', nodeId: suggested.id, title: 'Conflict handling' }), /unchanged/);
  await assert.rejects(act({ type: 'rename', nodeId: map.rootId, title: 'Another title' }), /Only a suggested idea nobody has explored can be renamed/);
  await assert.rejects(act({ type: 'rename', nodeId: suggested.id, title: '' }), /Title/);
  assert.equal(isAgentAction({ type: 'rename' }), false, 'the user renames, in the browser');
});

test('Reset layout clears every saved position without recording a version, and says when there is nothing to reset', async () => {
  const { store, map, act } = await fixture();
  await act({ type: 'position', nodeId: map.rootId, x: 40, y: 50 }); await act({ type: 'position', nodeId: map.nodes[1].id, x: 90, y: 10 });
  const before = (await store.versions.list(map.id)).versions.length;
  const reset = await act({ type: 'reset-layout' });
  assert.deepEqual(reset.view.positions, {});
  assert.deepEqual(JSON.parse(await readFile(store.file(map.id), 'utf8')).view.positions, {}, 'saved in map.json, so a pull brings it');
  assert.equal((await store.versions.list(map.id)).versions.length, before, 'moving ideas records no version');
  await assert.rejects(act({ type: 'reset-layout' }), /already automatic/);
  assert.equal(isAgentAction({ type: 'reset-layout' }), false);
});

test('the keys: + = - 0 f F2 and Ctrl or ⌘ Z, never while typing, in a dialog or with Alt', () => {
  const press = (key, extra = {}) => shortcutFor({ key, target: { tagName: 'BUTTON' }, ...extra });
  assert.deepEqual(['+', '=', '-', '0', 'f', 'F', 'F2', 'x', 'constructor', 'Enter'].map(key => press(key)),
    ['zoom-in', 'zoom-in', 'zoom-out', 'fit-map', 'focus-selected', 'focus-selected', 'rename', null, null, null]);
  assert.equal(press('z', { ctrlKey: true }), 'undo'); assert.equal(press('Z', { metaKey: true }), 'undo');
  assert.equal(press('z', { ctrlKey: true, shiftKey: true }), null, 'redo is not offered');
  assert.equal(press('0', { ctrlKey: true }), null, 'Ctrl+0 stays the browser\'s');
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(press('f', { target: { tagName } }), null);
  assert.equal(press('f', { target: { tagName: 'DIV', isContentEditable: true } }), null);
  assert.equal(shortcutFor({ key: 'f', target: {} }, { dialogOpen: true }), null);
  assert.equal(press('-', { altKey: true }), null);
});

test('a handled key is not passed on; Reset layout asks first, saying it affects everyone, and does nothing on No', async () => {
  const handlers = {}, document = { addEventListener: (type, run) => { handlers[type] = run; }, querySelector: () => null };
  const button = { disabled: false, addEventListener: (type, run) => { button.click = run; } }, ran = [], questions = [];
  let answer = false, resets = 0;
  canvasCommands({ document, live: () => true, run: name => { ran.push(name); return name !== 'rename'; }, button, confirm: text => { questions.push(text); return answer; }, reset: async () => { resets++; } });
  const key = (k, extra = {}) => { const event = { key: k, target: { tagName: 'BUTTON' }, prevented: false, preventDefault() { this.prevented = true; }, ...extra }; handlers.keydown(event); return event.prevented; };
  assert.equal(key('+'), true); assert.equal(key('F2'), false, 'a rename that cannot apply leaves F2 alone'); assert.equal(key('q'), false);
  assert.deepEqual(ran, ['zoom-in', 'rename']);
  await button.click(); assert.equal(resets, 0);
  answer = true; await button.click(); assert.equal(resets, 1); assert.equal(button.disabled, false);
  assert.match(questions[0], /for everyone who opens this map from the repository/); assert.equal(questions[0], resetQuestion);
});

test('Rename… is in the ⋯ menu of a suggested idea only, and its form opens under the title', () => {
  const suggested = { id: 'node-1', title: 'Conflcit', status: 'suggested', hasFindings: false };
  assert.match(ideaEditorItems(suggested, { live: true }).join(''), /data-open-editor="rename">Rename…</);
  for (const other of [{ ...suggested, status: 'explored', hasFindings: true }, { ...suggested, status: 'queued' }, { ...suggested, hasFindings: true }]) {
    assert.equal(canRename(other), false); assert.doesNotMatch(ideaEditorItems(other, { live: true }).join(''), /rename/);
  }
  assert.equal(ideaEditorItems(suggested, { live: false }).length, 0, 'not in history');
  assert.equal(renameEditorHtml(suggested, { shown: false }), '');
  const html = renameEditorHtml(suggested, { shown: true, drafts: { 'node-1-rename': 'Conflict <b>' } });
  assert.match(html, /<form id="rename-form" data-node-id="node-1">[\s\S]*<input id="rename-title" name="title" maxlength="100" required data-draft="node-1-rename" value="Conflict &lt;b&gt;">/);
  assert.match(html, /data-close-editor="rename"/);
});

test('a saved menu form closes even when the save already redrew it, and focus returns to the idea\'s ⋯ button', () => {
  const previous = globalThis.document, redrawn = { open: true }, menu = { focused: false, focus() { this.focused = true; } };
  globalThis.document = { querySelectorAll: selector => (selector === '#detail details[data-editor="rename"]' ? [redrawn] : []), querySelector: selector => (selector === '#detail [data-menu="node-1"]' ? menu : null) };
  try {
    const stale = { open: true }, state = { editors: { 'node-1:rename': true } };
    closeSavedEditor({ dataset: { nodeId: 'node-1' }, closest: () => ({ ...stale, dataset: { editor: 'rename' }, set open(value) { stale.open = value; } }) }, state);
    assert.equal(state.editors['node-1:rename'], false); assert.equal(redrawn.open, false, 'the form on the page now'); assert.equal(menu.focused, true);
  } finally { globalThis.document = previous; }
});
