import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { closeOnBackdrop, dismissibleTooltip } from '../skills/explore/assets/dismiss.js';

// #158: a backdrop click closes a dialog unless it holds unsaved typing; the Git detail tooltip can be tapped open and
// dismissed with Escape. Plain objects stand in for the page.
function events() {
  const handlers = {};
  return { handlers, addEventListener: (type, run) => { (handlers[type] ??= []).push(run); }, fire: (type, event) => { for (const run of handlers[type] ?? []) run(event); } };
}
const box = { left: 100, right: 300, top: 100, bottom: 300 };
function dialog(fields = []) {
  return { tagName: 'DIALOG', open: true, closed: 0, getBoundingClientRect: () => box, querySelectorAll: () => fields, close() { this.open = false; this.closed++; } };
}
const click = (root, target, x, y, downAt = [x, y]) => { root.fire('pointerdown', { target, clientX: downAt[0], clientY: downAt[1] }); root.fire('click', { target, clientX: x, clientY: y }); };

test('a click on the backdrop closes the dialog; inside it, or a drag from inside, does not', () => {
  const root = events(); closeOnBackdrop(root);
  const shown = dialog();
  click(root, shown, 150, 150); assert.equal(shown.open, true, 'inside the box');
  click(root, shown, 20, 20, [150, 150]); assert.equal(shown.open, true, 'pressed inside, released outside');
  click(root, { tagName: 'BUTTON' }, 20, 20); assert.equal(shown.open, true, 'another element');
  click(root, shown, 20, 20); assert.equal(shown.closed, 1);
});

test('a dialog holding text the user typed stays open on a backdrop click; search and the palette query do not count', () => {
  const root = events(); closeOnBackdrop(root);
  const field = (value, extra = {}) => ({ value, defaultValue: '', readOnly: false, disabled: false, getAttribute: name => extra[name] ?? null, ...extra });
  const drafted = dialog([field('A half-written idea')]);
  click(root, drafted, 20, 20); assert.equal(drafted.open, true);
  const palette = dialog([field('zoom', { role: 'combobox' })]);
  click(root, palette, 20, 20); assert.equal(palette.open, false);
  const untouched = dialog([field('', {}), { ...field('Saved name'), defaultValue: 'Saved name' }]);
  click(root, untouched, 20, 20); assert.equal(untouched.open, false);
});

test('the tooltip opens on a click, Escape hides it where it is, and leaving or clicking elsewhere resets it', () => {
  const root = events(), wrap = events(), classes = new Set();
  Object.assign(wrap, { classList: { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name) },
    contains: node => node === wrap || node === 'inner', matches: () => false });
  root.activeElement = null;
  dismissibleTooltip(wrap, root);
  wrap.fire('click', {}); assert.deepEqual([...classes], ['tooltip-open']);
  root.fire('keydown', { key: 'Escape' }); assert.deepEqual([...classes], ['tooltip-dismissed']);
  wrap.fire('click', {}); root.fire('click', { target: 'inner' }); assert.deepEqual([...classes], ['tooltip-open'], 'a click inside keeps it');
  root.fire('click', { target: 'outside' }); assert.deepEqual([...classes], []);
  root.activeElement = 'inner'; root.fire('keydown', { key: 'Escape' }); assert.deepEqual([...classes], ['tooltip-dismissed'], 'focused: Escape hides it');
  wrap.fire('pointerleave', { pointerType: 'touch' }); assert.deepEqual([...classes], ['tooltip-dismissed'], 'a lifted finger is not leaving');
  wrap.fire('pointerleave', { pointerType: 'mouse' }); assert.deepEqual([...classes], []);
});

test('the command palette has a visible Close button, and the page wires backdrop clicks and the Git detail', async () => {
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(html, /<dialog id="command-dialog"[\s\S]*?<button type="button" class="close-dialog icon-button" aria-label="Close commands">×<\/button><\/dialog>/);
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /closeOnBackdrop\(\); dismissibleTooltip\(\$\('\.saved-state-wrap'\)\);/);
});
