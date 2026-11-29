import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { writeHtml, forgetHtml, mapToolDialog, dialogRegistry, onFirstUse } from '../skills/explore/assets/dialogs.js';
import { glossaryDialog } from '../skills/explore/assets/glossary-dialog.js';

// The scaffolding the Map tools dialogs share (#223).
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const body = () => { let html = ''; return { writes: 0, get innerHTML() { return html; }, set innerHTML(value) { html = value; this.writes++; } }; };

test('writeHtml writes only what differs from the last string written there, and forgetHtml makes the next write happen', () => {
  const element = body();
  assert.equal(writeHtml(element, '<p>One</p>'), true); assert.equal(writeHtml(element, '<p>One</p>'), false);
  assert.equal(element.writes, 1, 'a second identical write does nothing');
  assert.equal(writeHtml(element, '<p>Two</p>'), true); assert.equal(element.innerHTML, '<p>Two</p>');
  forgetHtml(element); assert.equal(writeHtml(element, '<p>Two</p>'), true, 'forgotten: written again'); assert.equal(element.writes, 3);
  assert.equal(writeHtml(body(), '<p>Two</p>'), true, 'each element keeps its own');
});

// A fake page: elements by ID, with listeners and a modal state.
function fakePage() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const handlers = {};
      let html = '';
      elements.set(id, { id, open: false, value: '', writes: 0, get innerHTML() { return html; }, set innerHTML(value) { html = value; this.writes++; },
        addEventListener(type, fn) { (handlers[type] ??= []).push(fn); }, fire(type, event = {}) { return Promise.all((handlers[type] || []).map(fn => fn(event))); },
        showModal() { this.open = true; }, close() { this.open = false; }, focus() {}, querySelector: () => null, reset() {} });
    }
    return elements.get(id);
  };
  globalThis.document = { querySelector: selector => element(selector.replace(/^#/, '')) };
  return element;
}

test('a map tool dialog opens from its row in place of Map tools, and redraws on a map change only while open and not busy', async () => {
  const element = fakePage(), calls = [];
  let busy = false, shown = true;
  try {
    const tool = mapToolDialog({ id: 'demo-dialog', opener: '#demo-open', render: () => { calls.push('render'); return shown; }, busy: () => busy, onOpen: () => calls.push('reset'), onShown: () => calls.push('focus') });
    tool.mapChanged(); assert.deepEqual(calls, [], 'closed: no redraw');
    element('tools-dialog').open = true;
    await element('demo-open').fire('click');
    assert.deepEqual(calls, ['reset', 'render', 'focus']); assert.equal(element('demo-dialog').open, true); assert.equal(element('tools-dialog').open, false);
    tool.mapChanged(); assert.equal(calls.at(-1), 'render', 'open: redrawn');
    busy = true; calls.length = 0; tool.mapChanged(); assert.deepEqual(calls, [], 'busy: an edit in progress is never redrawn away');
    element('demo-dialog').close(); shown = false; calls.length = 0; tool.open();
    assert.deepEqual(calls, ['reset', 'render']); assert.equal(element('demo-dialog').open, false, 'nothing to show: it stays shut');
  } finally { delete globalThis.document; }
});

test('the registry calls every registered part once per map change, and app.js names none of them', async () => {
  const registry = dialogRegistry(), seen = [];
  const part = registry.register({ mapChanged: () => seen.push('a') }); registry.register({ mapChanged: () => seen.push('b') });
  assert.equal(typeof part.mapChanged, 'function', 'register returns the part');
  registry.mapChanged(); assert.deepEqual(seen, ['a', 'b']);
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.deepEqual(app.match(/\w+\.mapChanged\(\)/g), ['dialogs.mapChanged()']);
  for (const file of ['assumptions-dialog', 'sources-dialog', 'glossary-dialog', 'review-dialog', 'record-draft-dialog', 'project-brief-dialog']) {
    const source = await readFile(new URL(`../skills/explore/assets/${file}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\$\('#tools-dialog'\)\.close\(\)|\bwritten\b = /, `${file} uses the shared helper`);
  }
});

// A button whose listeners honour { once }.
function button() {
  let handlers = [];
  return { addEventListener(type, fn, options = {}) { handlers.push({ fn, once: !!options.once }); },
    click() { const now = handlers; handlers = handlers.filter(handler => !handler.once); return Promise.all(now.map(handler => handler.fn({}))); } };
}

test('a dialog loads on its first click, is built and registered once, opens, and leaves later clicks to its own listener', async () => {
  const opener = button(), registered = [], toasts = [];
  let loads = 0, opens = 0;
  globalThis.document = { querySelector: selector => (selector === '#demo-open' ? opener : null) };
  try {
    const get = onFirstUse({ opener: '#demo-open', toast: message => toasts.push(message), register: part => registered.push(part),
      load: async () => { loads++; const part = { open: () => opens++, mapChanged() {} }; opener.addEventListener('click', part.open); return part; } });
    assert.equal(loads, 0, 'nothing loads before it is used');
    await opener.click();
    assert.equal(loads, 1); assert.equal(opens, 1); assert.equal(registered.length, 1, 'registered for map changes once loaded');
    await opener.click();
    assert.equal(loads, 1, 'built once'); assert.equal(opens, 2, 'the module\'s own listener opens it, once');
    assert.equal(await get(), registered[0]); assert.deepEqual(toasts, []);
  } finally { delete globalThis.document; }
});

test('a dialog module that fails to load says so, leaves the page working, and is tried again on the next click', async () => {
  const opener = button(), toasts = [], registered = [];
  let fail = true;
  globalThis.document = { querySelector: () => opener };
  try {
    onFirstUse({ opener: '#demo-open', toast: message => toasts.push(message), register: part => registered.push(part),
      load: async () => { if (fail) throw new SyntaxError('Unexpected token'); return { open() {} }; } });
    await opener.click();
    assert.deepEqual(toasts, ['This tool could not be loaded: Unexpected token']); assert.equal(registered.length, 0, 'never told about map changes');
    fail = false; await opener.click();
    assert.equal(toasts.length, 1, 'the retry worked'); assert.equal(registered.length, 0, 'a part without mapChanged is not registered');
    const get = onFirstUse({ load: async () => { throw new Error('offline'); }, toast: () => {} });
    await assert.rejects(get(), /offline/, 'without an opener, the caller gets the failure');
  } finally { delete globalThis.document; }
});

test('a dialog that loads but fails to open says so, is not loaded again, and the next click opens it once', async () => {
  const opener = button(), toasts = [];
  let loads = 0, opens = 0, broken = true;
  globalThis.document = { querySelector: () => opener };
  try {
    onFirstUse({ opener: '#demo-open', toast: message => toasts.push(message),
      load: async () => { loads++; const part = { open() { opens++; if (broken) throw new Error('No map open'); } }; opener.addEventListener('click', () => part.open()); return part; } });
    await opener.click();
    assert.deepEqual(toasts, ['This tool could not be opened: No map open'], 'not reported as a failed load');
    broken = false; await opener.click();
    assert.equal(loads, 1, 'the module loaded once'); assert.equal(opens, 2, 'the second click opened it once, through the module\'s own listener');
    assert.equal(toasts.length, 1);
  } finally { delete globalThis.document; }
});

test('the page loads Map tools dialogs on first use, not at startup', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  const eager = [...app.matchAll(/from '\.\/([\w-]+-dialog)\.js'/g)].map(match => match[1]).sort();
  assert.deepEqual(eager, ['agent-dialog', 'brief-dialog', 'import-dialog', 'project-brief-dialog', 'recover-dialog', 'usage-dialog'], 'only what first paint or the rail needs');
  const lazy = [...app.matchAll(/import\('\.\/([\w-]+)\.js'\)/g)].map(match => match[1]).sort();
  assert.deepEqual(lazy, ['answers-dialog', 'assumptions-dialog', 'export-dialog', 'glossary-dialog', 'handoff-dialog', 'merge-dialog', 'review-dialog', 'sources-dialog']);
});

test('the glossary dialog is not rewritten when the map changes without changing the glossary', async () => {
  const element = fakePage();
  let map = { id: 'map-1', glossary: [{ id: 'term-1', term: 'Sync', definition: 'Copying.', status: 'agreed' }] };
  try {
    const dialog = glossaryDialog({ act: async () => true, map: () => map, esc, toast: () => {} });
    await element('glossary-open').fire('click');
    assert.equal(element('glossary-dialog').open, true); assert.equal(element('glossary-body').writes, 1);
    map = { ...map, revision: 2 }; dialog.mapChanged();
    assert.equal(element('glossary-body').writes, 1, 'same glossary: not rewritten');
    map = { ...map, glossary: [...map.glossary, { id: 'term-2', term: 'Depot', definition: 'A building.', status: 'agreed' }] }; dialog.mapChanged();
    assert.equal(element('glossary-body').writes, 2); assert.match(element('glossary-body').innerHTML, /Depot/);
  } finally { delete globalThis.document; }
});
