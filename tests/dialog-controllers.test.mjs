import test from 'node:test';
import assert from 'node:assert/strict';
import { glossaryDialog } from '../skills/explore/assets/glossary-dialog.js';
import { railPanel } from '../skills/explore/assets/rail.js';
import { recoverDialog } from '../skills/explore/assets/recover-dialog.js';
import { usageDialog } from '../skills/explore/assets/usage-dialog.js';
import { exportPanel } from '../skills/explore/assets/export-dialog.js';
import { fakeDom, control } from './helpers/fake-dom.mjs';

// The dialog controllers: what each click sends to the app, and what the dialog does with the answer. Illustrative
// maps only. Each test installs its own fake document and removes it.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const settled = () => new Promise(resolve => setImmediate(resolve));

// ---- Glossary ----
const term = (id, status, extra = {}) => ({ id, term: `Term ${id}`, definition: `Meaning ${id}.`, status, origin: 'user', ...extra });
function glossarySetup({ acts = true } = {}) {
  const dom = fakeDom(), calls = [], toasts = [], state = { map: { id: 'map-1', glossary: [term('t1', 'agreed'), term('t2', 'proposed')] } };
  const dialog = glossaryDialog({ act: async (...args) => { calls.push(args); return acts; }, map: () => state.map, esc, toast: message => toasts.push(message) });
  const body = dom.element('glossary-body');
  const click = (dataset, tag = 'button') => body.fire('click', { target: control(dataset, null, tag) });
  return { dom, calls, toasts, state, dialog, body, click, shown: dom.element('glossary-dialog') };
}

test('the glossary dialog opens from Map tools, adds a term from the form, and keeps the form when the add is refused', async () => {
  const io = glossarySetup();
  try {
    io.dom.element('tools-dialog').open = true;
    await io.dom.element('glossary-open').fire('click');
    assert.equal(io.shown.open, true); assert.equal(io.dom.element('tools-dialog').open, false);
    assert.match(io.body.innerHTML, /Term t1/); assert.match(io.body.innerHTML, /Proposed by your agent/);
    io.dom.element('glossary-term').value = 'Crew'; io.dom.element('glossary-definition').value = 'Nine surveyors.';
    const prevented = [];
    await io.dom.element('glossary-add-form').fire('submit', { preventDefault: () => prevented.push(true) });
    assert.deepEqual(prevented, [true]); assert.deepEqual(io.calls, [[null, 'glossary-add', { term: 'Crew', definition: 'Nine surveyors.' }]]);
    assert.equal(io.dom.element('glossary-add-form').resets, 1); assert.ok(io.dom.focused.includes('#glossary-term')); assert.equal(io.toasts.length, 1);
  } finally { io.dom.remove(); }
  const refused = glossarySetup({ acts: false });
  try {
    await refused.dom.element('glossary-add-form').fire('submit', { preventDefault() {} });
    assert.equal(refused.dom.element('glossary-add-form').resets, undefined, 'a refused add keeps what was typed'); assert.deepEqual(refused.toasts, []);
  } finally { refused.dom.remove(); }
});

test('each glossary button sends its own action, and Edit opens the fields until Save or Cancel', async () => {
  const io = glossarySetup();
  try {
    await io.dom.element('glossary-open').fire('click');
    await io.click({ glossaryEdit: 't1' });
    assert.match(io.body.innerHTML, /id="glossary-edit-term"/); assert.ok(io.dom.focused.includes('input, textarea'));
    await io.click({ glossaryCancel: '' }); assert.doesNotMatch(io.body.innerHTML, /glossary-edit-term/);
    await io.click({ glossaryEdit: 't1' });
    io.dom.element('glossary-edit-term').value = 'Crew'; io.dom.element('glossary-edit-definition').value = 'Changed.';
    await io.click({ glossarySave: 't1' });
    assert.deepEqual(io.calls.at(-1), [null, 'glossary-edit', { termId: 't1', term: 'Crew', definition: 'Changed.' }]); assert.doesNotMatch(io.body.innerHTML, /glossary-edit-term/, 'saving closes the editor');
    await io.click({ glossaryRemove: 't1' }); assert.deepEqual(io.calls.at(-1), [null, 'glossary-remove', { termId: 't1' }]);
    await io.click({ glossaryAccept: 't2' }); assert.deepEqual(io.calls.at(-1), [null, 'glossary-accept', { termId: 't2' }]);
    await io.click({ glossaryDismiss: 't2' }); assert.deepEqual(io.calls.at(-1), [null, 'glossary-dismiss', { termId: 't2' }]);
    await io.click({ glossaryEditAccept: 't2' }); assert.match(io.body.innerHTML, /id="glossary-accept-definition"/);
    io.dom.element('glossary-accept-definition').value = 'My wording.';
    await io.click({ glossaryAcceptEdited: 't2' }); assert.deepEqual(io.calls.at(-1), [null, 'glossary-accept', { termId: 't2', definition: 'My wording.' }]);
    assert.equal(io.toasts.length, 5);
    assert.equal(await io.body.fire('click', { target: { closest: () => null } }).then(() => io.calls.length), 5, 'a click on no button does nothing');
  } finally { io.dom.remove(); }
});

test('the open glossary follows the map, except while the user is editing in it', async () => {
  const io = glossarySetup();
  try {
    await io.dom.element('glossary-open').fire('click');
    const writes = io.body.writes;
    io.state.map = { ...io.state.map, glossary: [term('t1', 'agreed'), term('t3', 'agreed')] }; io.dialog.mapChanged();
    assert.match(io.body.innerHTML, /Term t3/); assert.ok(io.body.writes > writes);
    await io.click({ glossaryEdit: 't1' });
    io.state.map = { ...io.state.map, glossary: [] }; io.dialog.mapChanged();
    assert.match(io.body.innerHTML, /glossary-edit-term/, 'an editor in progress is never redrawn away');
  } finally { io.dom.remove(); }
});

// ---- Map rail ----
const railMaps = () => [{ id: 'map-a', title: 'Alpha', count: 3, pinned: true }, { id: 'map-b', title: 'Beta', count: 1 }, { id: 'map-c', title: 'Gamma', count: 2, archived: true }, { id: 'map-x', unreadable: true, problem: 'broken' }];
function railSetup({ acts = true } = {}) {
  const dom = fakeDom(), calls = [], opened = [], recovered = [], state = { maps: railMaps(), replies: {} };
  globalThis.CSS = { escape: value => value };
  const list = dom.element('map-list'), search = dom.element('map-search'), box = dom.element('map-search-results');
  // The list answers the two lookups the panel makes: an open menu (none), and a map's ⋯ button.
  list.querySelector = selector => (selector.startsWith('[data-menu="rail-') ? (list.innerHTML.includes(selector.slice(1, -1)) ? { focus() { dom.focused.push(selector); } } : null) : null);
  const panel = railPanel({ esc, maps: () => state.maps, currentId: () => 'map-a', unreadableLabel: problem => `Problem: ${problem}`,
    act: async (...args) => { calls.push(args); if (acts) state.maps = state.maps.map(map => (map.id === args[0] && args[1].type === 'archive' ? { ...map, archived: args[1].archived } : map)); return acts; },
    api: async route => { calls.push(['api', route]); return state.replies[route] ?? { hits: [], nextOffset: null }; }, openReference: ref => opened.push(ref), recover: entry => recovered.push(entry) });
  const menu = Object.assign(control({}), { setAttribute() {}, hidden: false });
  const click = (dataset, extra = {}) => { const stopped = []; const target = control(dataset, { closest: selector => (selector === '.item-menu' ? menu : null) }); target.closest = function closest(selector) { return this.matches(selector) ? this : (selector === '.item-menu' ? menu : null); }; return list.fire('click', { target, stopPropagation: () => stopped.push(true), ...extra }).then(() => stopped); };
  return { dom, calls, opened, recovered, state, panel, list, search, box, menu, click };
}

test('the rail lists maps in the Store order, leaves archived ones to the Archived toggle, and does not rewrite an unchanged list', () => {
  const io = railSetup();
  try {
    io.panel.render();
    assert.match(io.list.innerHTML, /Alpha/); assert.match(io.list.innerHTML, /Beta/); assert.doesNotMatch(io.list.innerHTML, /Gamma/, 'archived maps are hidden');
    assert.match(io.list.innerHTML, /data-map-recover="map-x"/, 'a map that cannot be read always shows');
    const writes = io.list.writes; io.panel.render(); assert.equal(io.list.writes, writes, 'a poll that changes nothing leaves the list alone');
    const toggle = io.dom.element('archived-toggle');
    toggle.fire('click', { currentTarget: toggle });
    assert.equal(toggle.getAttribute('aria-pressed'), 'true'); assert.match(io.list.innerHTML, /Gamma/); assert.doesNotMatch(io.list.innerHTML, /Alpha/, 'only archived maps');
    toggle.fire('click', { currentTarget: toggle }); assert.equal(toggle.getAttribute('aria-pressed'), 'false'); assert.match(io.list.innerHTML, /Alpha/);
  } finally { io.dom.remove(); delete globalThis.CSS; }
});

test('Pin and Archive send their action for that map, close the menu, and keep focus on the map or fall back to search', async () => {
  const io = railSetup();
  try {
    io.panel.render();
    const stopped = await io.click({ mapPin: 'map-b', pinned: 'true' });
    assert.deepEqual(io.calls.at(-1), ['map-b', { type: 'pin', pinned: true }]); assert.equal(io.menu.hidden, true); assert.deepEqual(stopped, [true]);
    assert.ok(io.dom.focused.includes('[data-menu="rail-map-b"]'), 'focus returns to that map\'s ⋯ button');
    await io.click({ mapPin: 'map-a', pinned: 'false' }); assert.deepEqual(io.calls.at(-1), ['map-a', { type: 'pin', pinned: false }], 'Unpin');
    await io.click({ mapArchive: 'map-b', archived: 'true' });
    assert.deepEqual(io.calls.at(-1), ['map-b', { type: 'archive', archived: true }]);
    assert.equal(io.dom.focused.at(-1), '#map-search', 'an archived map left the list, so focus goes to search');
    const before = io.calls.length; await io.list.fire('click', { target: { closest: () => null } }); assert.equal(io.calls.length, before, 'a click elsewhere does nothing');
  } finally { io.dom.remove(); delete globalThis.CSS; }
});

test('Recover a version opens recovery for that map, with the problem only when the map cannot be read', async () => {
  const io = railSetup();
  try {
    io.panel.render();
    await io.click({ mapRecover: 'map-a' }); await io.click({ mapRecover: 'map-x' }); await io.click({ mapRecover: 'map-none' });
    assert.deepEqual(io.recovered, [{ id: 'map-a', title: 'Alpha', problem: null }, { id: 'map-x', title: undefined, problem: 'broken' }]);
  } finally { io.dom.remove(); delete globalThis.CSS; }
});

test('search waits for two characters and a pause, drops a reply for an older query, and opens a hit at its idea', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const io = railSetup();
  try {
    const hit = { mapId: 'map-a', mapTitle: 'Alpha', matches: [{ nodeId: 'n1', field: 'answer', excerpt: 'a match' }], more: 0 };
    io.state.replies['/search?query=sync'] = { hits: [hit], nextOffset: null };
    io.search.value = 's'; await io.search.fire('input'); t.mock.timers.tick(400);
    assert.equal(io.calls.filter(call => call[0] === 'api').length, 0, 'one character asks nothing'); assert.equal(io.box.hidden, true);
    io.search.value = 'sync'; await io.search.fire('input'); t.mock.timers.tick(100);
    assert.equal(io.calls.filter(call => call[0] === 'api').length, 0, 'not before the pause');
    t.mock.timers.tick(250); await settled();
    assert.deepEqual(io.calls.at(-1), ['api', '/search?query=sync']); assert.equal(io.box.hidden, false); assert.match(io.box.innerHTML, /a match/);
    // A reply for an older query is dropped.
    io.search.value = 'later'; await io.search.fire('input'); io.search.value = 'laterx'; t.mock.timers.tick(400); await settled();
    assert.match(io.box.innerHTML, /a match/, 'the box still shows the earlier results, not the stale reply');
    await io.box.fire('click', { target: control({ openReference: 'map-a/n1' }), stopPropagation() {} });
    assert.deepEqual(io.opened, [{ mapId: 'map-a', nodeId: 'n1' }]); assert.equal(io.search.value, ''); assert.equal(io.box.hidden, true);
  } finally { io.dom.remove(); delete globalThis.CSS; }
});

// ---- Recovery ----
const version = (id, extra = {}) => ({ id, revision: 3, at: '2026-11-01T10:00:00.000Z', author: 'Ada', ...extra });
function recoverSetup({ api } = {}) {
  const dom = fakeDom(), calls = [], opened = [], conflicts = [];
  const replies = { '/maps/map-1/versions': { versions: [version('v-1'), version('v-2', { problem: 'unsupported-version' })], unusable: [] } };
  const open = recoverDialog({ api: api ?? (async (route, body) => { calls.push([route, body]); const reply = replies[route]; if (reply instanceof Error) throw reply; return reply; }),
    esc, openMap: id => opened.push(id), refresh: async () => { calls.push(['refresh']); }, resolveConflict: map => conflicts.push(map) });
  const body = dom.element('recover-body'), status = dom.element('recover-status'), dialog = dom.element('recover-dialog');
  const click = (dataset, parent) => body.fire('click', { target: control(dataset, parent) });
  return { dom, calls, opened, conflicts, replies, open, body, status, dialog, click };
}

test('recovery opens with a loading note, lists usable versions with Preview and Copy, and says why the others cannot be used', async () => {
  const io = recoverSetup();
  try {
    const opening = io.open({ id: 'map-1', title: 'Notes', problem: null });
    assert.equal(io.dialog.open, true); assert.match(io.body.innerHTML, /Loading/); assert.equal(io.dom.element('recover-title').textContent, 'Recover a version of Notes');
    await opening;
    assert.equal((io.body.innerHTML.match(/data-recover-preview=/g) || []).length, 1, 'only the usable version can be previewed'); assert.match(io.body.innerHTML, /Cannot be used/);
    io.replies['/maps/map-2/versions'] = new Error('No such map.');
    await io.open({ id: 'map-2', problem: null }); assert.match(io.body.innerHTML, /No such map\./);
  } finally { io.dom.remove(); }
});

test('a list that arrives after another map was opened is dropped', async () => {
  let release;
  const io = recoverSetup({ api: route => (route === '/maps/map-1/versions' ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ versions: [], unusable: [] })) });
  try {
    const first = io.open({ id: 'map-1', title: 'One', problem: null });
    await io.open({ id: 'map-2', title: 'Two', problem: null });
    release({ versions: [version('v-late')], unusable: [] }); await first;
    assert.doesNotMatch(io.body.innerHTML, /v-late/); assert.equal(io.dom.element('recover-title').textContent, 'Recover a version of Two');
  } finally { io.dom.remove(); }
});

test('Copy as a new map sends the version, refreshes the rail, offers the copy, and Open the copy opens it and closes recovery', async () => {
  const io = recoverSetup();
  try {
    io.replies['/recover-copy'] = { recovered: 'map-1-copy' };
    await io.open({ id: 'map-1', title: 'Notes', problem: null });
    const copy = control({ recoverCopy: 'v-1' });
    await io.body.fire('click', { target: copy });
    assert.deepEqual(io.calls.filter(call => call[0] === '/recover-copy').at(-1), ['/recover-copy', { mapId: 'map-1', version: 'v-1' }]);
    assert.ok(io.calls.some(call => call[0] === 'refresh')); assert.equal(copy.disabled, false);
    assert.match(io.status.innerHTML, /data-recover-open="map-1-copy"/); assert.ok(io.dom.focused.includes('[data-recover-open]'));
    await io.status.fire('click', { target: control({ recoverOpen: 'map-1-copy' }) });
    assert.deepEqual(io.opened, ['map-1-copy']); assert.equal(io.dialog.open, false);
    io.replies['/recover-copy'] = new Error('Cannot copy that version.');
    const again = control({ recoverCopy: 'v-1' }); await io.body.fire('click', { target: again });
    assert.equal(io.status.textContent, 'Cannot copy that version.'); assert.equal(again.disabled, false, 'the button works again after a failure');
  } finally { io.dom.remove(); }
});

test('Preview shows the version read-only, and a map Git left conflict markers in offers to resolve the conflict', async () => {
  const io = recoverSetup();
  try {
    const node = { id: 'root', parentId: null, title: 'Root', kind: 'idea', summary: 'S', status: 'explored', reviewState: 'unreviewed', questions: [], sources: [], x: 0, y: 0 };
    io.replies['/maps/map-1/versions/v-1'] = { version: version('v-1'), map: { id: 'map-1', title: 'Notes', rootId: 'root', nodes: [node], edges: [], jobs: [] } };
    await io.open({ id: 'map-1', title: 'Notes', problem: 'conflict-markers' });
    assert.match(io.body.innerHTML, /data-recover-merge/);
    const box = io.dom.element('recover-body').querySelector('.recover-preview'); box.hidden = true;
    await io.click({ recoverPreview: 'v-1' });
    assert.equal(box.hidden, false); assert.match(box.innerHTML, /revision 3: 1 idea, read-only/); assert.match(box.innerHTML, /<svg/); assert.equal(box.scrolled, 1);
    io.replies['/maps/map-1/versions/v-bad'] = new Error('That version is gone.');
    await io.click({ recoverPreview: 'v-bad' }); assert.equal(io.status.textContent, 'That version is gone.');
    await io.click({ recoverMerge: '' });
    assert.deepEqual(io.conflicts, [{ id: 'map-1', title: 'Notes' }]); assert.equal(io.dialog.open, false);
  } finally { io.dom.remove(); }
});

// ---- Usage ----
const stats = (counted, extra = {}) => ({ maps: { counted, archivedLeftOut: 0, excluded: [], excludedMore: 0 }, features: [{ feature: 'Answers', maps: counted, uses: 4, lastUsed: '2026-11-20T10:00:00Z' }], unused: ['Merge'], ...extra });
function usageSetup({ api } = {}) {
  const dom = fakeDom(), calls = [];
  const open = usageDialog({ api: api ?? (async route => { calls.push(route); return stats(2); }), esc });
  return { dom, calls, open, body: dom.element('usage-body'), status: dom.element('usage-status'), archived: dom.element('usage-archived'), dialog: dom.element('usage-dialog') };
}

test('Usage opens, counts the maps, and reloads with archived maps when the box changes', async () => {
  const io = usageSetup();
  try {
    io.open();
    assert.equal(io.dialog.open, true); assert.equal(io.body.getAttribute('aria-busy'), 'true'); assert.equal(io.status.textContent, 'Counting…');
    await settled();
    assert.deepEqual(io.calls, ['/stats?archived=exclude']); assert.match(io.body.innerHTML, /Answers/); assert.match(io.body.innerHTML, /2 of 2/);
    assert.equal(io.status.textContent, 'Counted 2 maps.'); assert.equal(io.body.getAttribute('aria-busy'), null);
    io.archived.checked = true; await io.archived.fire('change'); assert.equal(io.calls.at(-1), '/stats?archived=include');
  } finally { io.dom.remove(); }
});

test('a Usage reply that arrives after a newer load is dropped, and a failed load says why', async () => {
  const replies = [];
  const io = usageSetup({ api: () => new Promise(resolve => replies.push(resolve)) });
  try {
    io.open(); io.archived.checked = true; const reload = io.archived.fire('change');
    replies[1](stats(5)); await reload; replies[0](stats(1)); await settled();
    assert.match(io.body.innerHTML, /5 of 5/); assert.equal(io.status.textContent, 'Counted 5 maps.', 'the older reply changed nothing');
  } finally { io.dom.remove(); }
  const failing = usageSetup({ api: async () => { throw new Error('The server stopped.'); } });
  try {
    failing.open(); await settled();
    assert.equal(failing.status.textContent, 'The server stopped.'); assert.equal(failing.body.innerHTML, ''); assert.equal(failing.body.getAttribute('aria-busy'), null);
  } finally { failing.dom.remove(); }
});

// ---- Export ----
const idea = (id, parentId, title) => ({ id, parentId, title, kind: parentId ? 'research' : 'idea', summary: '', status: 'explored', reviewState: 'unreviewed', questions: [], sources: [], x: 0, y: 0 });
function exportSetup({ selected = 'a' } = {}) {
  const dom = fakeDom(), downloads = [], calls = [];
  const state = { map: { id: 'map-1', title: 'Field notes', revision: 3, rootId: 'root', edges: [{ from: 'root', to: 'a', type: 'contains' }], jobs: [], nodes: [idea('root', null, 'Root'), idea('a', 'root', 'Sync')] }, selected };
  const panel = exportPanel({ api: async route => { calls.push(route); return { id: 'map-1', exported: true }; }, map: () => state.map, selected: () => state.selected, positions: () => null, download: (...args) => downloads.push(args) });
  const format = dom.element('export-format');
  format.value = 'json'; format.focus = () => dom.focused.push('#export-format');
  return { dom, downloads, calls, state, panel, format, status: dom.element('export-status'), save: dom.element('export-download'), branch: dom.element('export-branch'), whole: dom.element('export-whole'), dialog: dom.element('export-dialog') };
}

test('Export opens from Map tools, saves the complete map as JSON, and says so', async () => {
  const io = exportSetup();
  try {
    io.dom.element('tools-dialog').open = true;
    await io.dom.element('export-open').fire('click');
    assert.equal(io.dialog.open, true); assert.equal(io.dom.element('tools-dialog').open, false); assert.ok(io.dom.focused.includes('#export-format'));
    assert.equal(io.save.disabled, false); assert.equal(io.branch.disabled, true, 'JSON is always the whole map');
    await io.save.fire('click');
    assert.deepEqual(io.calls, ['/maps/map-1/export']);
    assert.equal(io.downloads[0][1], 'application/json'); assert.equal(io.downloads[0][2], 'Field notes-map.json'); assert.deepEqual(JSON.parse(io.downloads[0][0]), { id: 'map-1', exported: true });
    assert.notEqual(io.status.textContent, '');
  } finally { io.dom.remove(); }
});

test('a diagram export covers the whole map or the selected idea\'s branch, and refuses a branch whose idea is gone', async () => {
  const io = exportSetup();
  try {
    io.format.value = 'mermaid'; io.panel.open();
    assert.equal(io.branch.disabled, false); assert.match(io.dom.element('export-branch-label').textContent, /Sync/);
    await io.save.fire('click');
    assert.equal(io.downloads.length, 1); assert.match(io.downloads[0][2], /^Field notes/, 'named after the map');
    assert.match(io.downloads[0][0], /Root/); assert.match(io.downloads[0][0], /Sync/);
    io.branch.checked = true; await io.save.fire('click');
    assert.match(io.downloads[1][2], /^Field notes - Sync/); assert.doesNotMatch(io.downloads[1][0], /Root/, 'the branch holds only the chosen idea and below');
    io.state.selected = 'gone'; await io.save.fire('click');
    assert.equal(io.downloads.length, 2, 'nothing is downloaded'); assert.match(io.status.textContent, /no longer in this map/);
    io.panel.open(); assert.equal(io.branch.disabled, true); assert.equal(io.whole.checked, true, 'with no idea chosen the whole map is the only scope');
  } finally { io.dom.remove(); }
});

test('the viewer format keeps Download off until a preview of this selection exists, and a map change turns it off again', async () => {
  const io = exportSetup();
  try {
    io.format.value = 'viewer'; io.panel.open();
    assert.equal(io.save.disabled, true); assert.equal(io.dom.element('viewer-pick').hidden, false); assert.equal(io.dom.element('.export-scope').hidden, true);
    await io.save.fire('click'); assert.deepEqual(io.downloads, [], 'nothing downloads without a preview');
    io.state.map = { ...io.state.map, revision: 4 }; io.panel.mapChanged(); assert.equal(io.save.disabled, true);
  } finally { io.dom.remove(); }
});
