import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeDom } from './helpers/fake-dom.mjs';
import { overviewPanel } from '../skills/explore/assets/overview-panel.js';
import { nodeFinder } from '../skills/explore/assets/node-finder.js';
import { itemMenus } from '../skills/explore/assets/item-menus.js';
import { gitStatusPanel } from '../skills/explore/assets/git-status.js';

// The page's panels that moved out of app.js (UICODE-9, #214), driven through the fake DOM. Illustrative maps only.
const idea = (id, extra = {}) => ({ id, title: `Idea ${id}`, status: 'explored', reviewState: 'unreviewed', questions: [], sources: [], ...extra });
const thread = (nodeId, forName) => ({ id: `thread-${nodeId}`, nodeId, createdAt: '2026-11-04T10:00:00.000Z', status: 'open', for: { name: forName },
  messages: [{ id: 'm-1', at: '2026-11-04T10:00:00.000Z', text: 'Is this right?' }] });

test('the overview offers one Open discussions filter that knows who you are, and opening a filter lists its ideas', async () => {
  const dom = fakeDom();
  try {
    const map = { id: 'map-a', rootId: 'a', nodes: [idea('a'), idea('b', { parentId: 'a' })], edges: [], jobs: [], discussions: { version: 1, threads: [thread('b', 'Ana')] } };
    const state = { map, visibleMap: map, historyStep: null, filter: null, contributor: 'Ana' }, dims = [];
    let hidden = 0;
    const panel = overviewPanel({ $: dom.document.querySelector, state, document: { activeElement: null, querySelectorAll: () => [] },
      nextQuestion: () => ({ html: () => '' }), moreFilters: () => ({ render() {} }), outline: () => ({ dim: (shown, context) => dims.push(shown && [...shown]) }), hideFinder: () => { hidden++; } });
    panel.render();
    const filters = dom.element('overview-filters').innerHTML;
    assert.equal(filters.match(/data-filter="discussions"/g)?.length, 1, 'one Open discussions filter');
    assert.equal(dom.element('overview-panel').hidden, true, 'nothing is listed until a filter is chosen');
    await dom.element('overview-filters').fire('click', { target: { closest: () => ({ dataset: { filter: 'discussions' } }) } });
    assert.equal(state.filter, 'discussions'); assert.equal(hidden, 1, 'Find an idea\'s results close');
    assert.equal(dom.element('overview-panel').hidden, false);
    assert.match(dom.element('overview-list').innerHTML, /data-focus-node="b"[\s\S]*1 open discussion; for you;/, 'a thread for the person shown says "for you"');
    assert.deepEqual(dims.at(-1), ['b'], 'the outline dims the ideas outside the filter');
    await dom.element('close-overview').fire('click');
    assert.equal(state.filter, null); assert.equal(dom.element('overview-panel').hidden, true);
  } finally { dom.remove(); }
});

test('Find an idea lists matches, offers a pasted link, and hides its results on Escape', async () => {
  const dom = fakeDom();
  try {
    const map = { id: 'map-a', nodes: [idea('a', { title: 'Offline sync' }), idea('b', { title: 'Budget' })] };
    const state = { map, visibleMap: map, view: { shown: new Set(['a']) } };
    const finder = nodeFinder({ $: dom.document.querySelector, state, focusSelected() {}, document: { activeElement: null } });
    dom.element('find-node').value = 'sync'; await dom.element('find-node').fire('input');
    assert.equal(dom.element('find-status').textContent, '1 idea');
    assert.match(dom.element('node-results').innerHTML, /data-focus-node="a"><strong>Offline sync<\/strong>/);
    dom.element('find-node').value = 'budget'; finder.search();
    assert.match(dom.element('node-results').innerHTML, /In a hidden branch/, 'a folded idea says so');
    dom.element('find-node').value = 'see map-3e4d4390/node-20f918e5'; finder.search();
    assert.match(dom.element('node-results').innerHTML, /data-open-reference="map-3e4d4390\/node-20f918e5"/);
    await dom.element('find-node').fire('keydown', { key: 'Escape', preventDefault() {} });
    assert.equal(dom.element('node-results').hidden, true);
    finder.clear(); assert.equal(dom.element('find-node').value, '');
  } finally { dom.remove(); }
});

test('a ⋯ menu opens on its first item, Escape closes it back to its button, and an inspector menu redraws what it held back', async () => {
  const listeners = {}, focused = [], waiting = [];
  const item = { focus: () => focused.push('item') };
  const menu = { id: 'menu-a', hidden: true, closest: selector => (selector === '#detail' ? {} : selector === '.item-menu' ? menu : null), querySelector: () => item, querySelectorAll: () => [item] };
  const toggle = { attributes: {}, getAttribute: name => (name === 'aria-controls' ? 'menu-a' : toggle.attributes[name]), setAttribute(name, value) { toggle.attributes[name] = value; }, focus: () => focused.push('toggle') };
  const document = { getElementById: () => menu, querySelector: () => toggle, querySelectorAll: () => (menu.hidden ? [] : [menu]), addEventListener: (type, run) => { listeners[type] = run; } };
  const realTimeout = globalThis.setTimeout; globalThis.setTimeout = run => waiting.push(run);
  try {
    const menus = itemMenus({ menuClosed: () => focused.push('redraw'), document });
    menus.open(toggle);
    assert.equal(menu.hidden, false); assert.equal(toggle.attributes['aria-expanded'], 'true'); assert.deepEqual(focused, ['item']);
    listeners.keydown({ key: 'Escape', target: { closest: selector => (selector === '.item-menu' ? menu : null) }, preventDefault() {} });
    assert.equal(menu.hidden, true); assert.equal(toggle.attributes['aria-expanded'], 'false'); assert.deepEqual(focused, ['item', 'toggle']);
    assert.equal(waiting.length, 1, 'the redraw waits until this key is handled'); waiting[0]();
    assert.equal(focused.at(-1), 'redraw');
  } finally { globalThis.setTimeout = realTimeout; }
});

test('Git status shows the latest check for the open map, and a failed check says so', async () => {
  const dom = fakeDom();
  try {
    const classes = new Set();
    dom.element('saved-state').classList = { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) };
    const state = { map: { id: 'map-a' }, historyStep: null };
    let reply = { state: 'conflict' };
    const git = gitStatusPanel({ $: dom.document.querySelector, state, savedMap: () => state.map, api: async () => { if (!reply) throw new Error('offline'); return reply; } });
    await git.check({ force: true });
    assert.equal(dom.element('saved-state').textContent, 'Git conflict · merge not finished'); assert.ok(classes.has('git-conflict'));
    reply = null; await dom.element('saved-state').fire('click'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(dom.element('saved-state').textContent, 'Save state not checked', 'a failed check does not show the older result');
    state.historyStep = 0; git.show();
    assert.equal(dom.element('saved-state').textContent, 'Read-only history'); assert.equal(dom.element('saved-state').disabled, true);
  } finally { dom.remove(); }
});
