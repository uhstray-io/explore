import test from 'node:test';
import assert from 'node:assert/strict';
import { storedTheme, themeChoice, themeCommandLabel, themeControl } from '../skills/explore/assets/theme.js';
import { availableCommands } from '../skills/explore/assets/command-palette.js';

const memory = (entries = {}) => {
  const items = new Map(Object.entries(entries)), writes = [];
  return { items, writes, getItem: key => items.get(key) ?? null, setItem: (key, value) => { writes.push(key); items.set(key, value); }, removeItem: key => items.delete(key) };
};
const button = () => {
  const listeners = {};
  return { attributes: {}, dataset: {}, textContent: 'Dark mode', setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name] ?? null; },
    addEventListener: (type, callback) => { listeners[type] = callback; }, click() { listeners.click(); }, checkVisibility: () => true, closest: () => null, hasAttribute: () => false };
};
const media = matches => {
  let change = null;
  return { matches, addEventListener: (type, callback) => { change = callback; }, flip(value) { this.matches = value; change(); } };
};

test('the theme follows the operating system until the user chooses one (UX-21)', () => {
  assert.equal(themeChoice({ systemDark: true }), 'dark');
  assert.equal(themeChoice({ systemDark: false }), 'light');
  assert.equal(themeChoice({ stored: 'light', systemDark: true }), 'light', 'a choice wins over the system');
  assert.equal(themeChoice({ query: 'dark', stored: 'light', systemDark: false }), 'dark', 'a ?theme= link wins');
  assert.equal(themeChoice({ query: 'purple', systemDark: true }), 'dark', 'an unknown link theme is ignored');
});

test('loading the page writes nothing; pressing Dark mode remembers the choice', () => {
  const storage = memory(), root = { dataset: {} }, toggle = button(), system = media(true);
  themeControl({ button: toggle, root, media: system, storage });
  assert.equal(root.dataset.theme, 'dark');
  assert.deepEqual(storage.writes, [], 'nothing is stored on load');
  system.flip(false); assert.equal(root.dataset.theme, 'light', 'a system change is followed while nothing is chosen');
  toggle.click();
  assert.equal(root.dataset.theme, 'dark'); assert.equal(storage.items.get('explore-theme-choice'), 'dark');
  system.flip(false); assert.equal(root.dataset.theme, 'dark', 'once chosen, the system no longer decides');
  const again = { dataset: {} };
  themeControl({ button: button(), root: again, media: media(false), storage });
  assert.equal(again.dataset.theme, 'dark', 'the choice is kept for the next load');
});

test('a ?theme= link sets the theme for that load only', () => {
  const storage = memory(), root = { dataset: {} };
  themeControl({ button: button(), root, query: 'dark', media: media(false), storage });
  assert.equal(root.dataset.theme, 'dark'); assert.deepEqual(storage.writes, []);
});

test('the theme the old code wrote on every load no longer locks the page in light mode', () => {
  const locked = memory({ 'explore-theme': 'light' });
  assert.equal(storedTheme(locked), null); assert.equal(locked.items.has('explore-theme'), false);
  const chose = memory({ 'explore-theme': 'dark' });
  assert.equal(storedTheme(chose), 'dark'); assert.equal(chose.items.get('explore-theme-choice'), 'dark');
  assert.equal(storedTheme(memory({ 'explore-theme-choice': 'banana' })), null);
});

test('the button and the command palette share one name, and both say the state (UX-22)', () => {
  const toggle = button(); toggle.dataset.command = 'theme';
  const root = { dataset: {} };
  themeControl({ button: toggle, root, media: media(false), storage: memory() });
  const labels = () => availableCommands({ $: () => null, $$: selector => (selector === '[data-command]' ? [toggle] : []), map: null, openEditor() {}, toast() {} }).map(command => command.label);
  assert.equal(toggle.textContent, 'Dark mode'); assert.equal(toggle.attributes['aria-pressed'], 'false');
  assert.deepEqual(labels(), ['Dark mode: off']);
  toggle.click();
  assert.equal(toggle.attributes['aria-pressed'], 'true'); assert.deepEqual(labels(), ['Dark mode: on']);
  assert.equal(themeCommandLabel(true), 'Dark mode: on');
});
