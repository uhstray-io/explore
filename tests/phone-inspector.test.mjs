import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { phoneInspector } from '../skills/explore/assets/phone-inspector.js';
import { canvasPointer } from '../skills/explore/assets/canvas-pointer.js';

// UX-20 (#247): on a phone, choosing an idea brings the inspector into view; Back or Escape returns to the idea.
function page({ narrow }) {
  const calls = [], listeners = {};
  const element = name => ({ name, scrollIntoView: options => calls.push(['scroll', name, options.block]), addEventListener: (type, run) => { listeners[`${name}:${type}`] = run; } });
  const heading = { tabIndex: 0, focus: () => calls.push('heading focus') };
  const detail = { ...element('detail'), querySelector: () => heading };
  const elements = { '#back-to-map': element('back'), '#detail': detail, '#canvas': element('canvas') };
  const phone = phoneInspector({ $: selector => elements[selector], narrow: () => narrow, focusIdea: () => calls.push('idea focus') });
  const key = (key, target = { closest: () => null }, defaultPrevented = false) => {
    const event = { key, target, defaultPrevented, preventDefault() { this.prevented = true; } };
    listeners['detail:keydown'](event); return event;
  };
  return { phone, calls, heading, listeners, key };
}

test('on a phone a chosen idea scrolls the inspector into view and focuses its heading', () => {
  const p = page({ narrow: true });
  p.phone.reveal();
  assert.deepEqual(p.calls, [['scroll', 'back', 'start'], 'heading focus']); assert.equal(p.heading.tabIndex, -1);
  const wide = page({ narrow: false });
  wide.phone.reveal(); assert.deepEqual(wide.calls, [], 'wider screens show both already');
});

test('Back to map and Escape return to the idea on the canvas; Escape in a field or menu is left alone', () => {
  const p = page({ narrow: true });
  p.listeners['back:click']();
  assert.deepEqual(p.calls, [['scroll', 'canvas', 'center'], 'idea focus']);
  p.calls.length = 0;
  assert.equal(p.key('Escape').prevented, true); assert.deepEqual(p.calls, [['scroll', 'canvas', 'center'], 'idea focus']);
  p.calls.length = 0;
  p.key('Escape', { closest: () => ({}) }); p.key('Escape', undefined, true); p.key('Enter');
  assert.deepEqual(p.calls, [], 'fields, menus, handled keys and other keys');
  const wide = page({ narrow: false }); wide.key('Escape'); assert.deepEqual(wide.calls, []);
});

// The canvas's pointer (canvas-pointer.js) with a fake canvas: pointer events go straight to its listeners.
function canvasPage() {
  const calls = [], listeners = {}, state = { map: { id: 'map-a' }, historyStep: null, mutating: false, x: 0, y: 0, scale: 1, positions: { a: { x: 10, y: 10 } } };
  const target = node => ({ closest: selector => (selector === '.node' && node ? { dataset: { node } } : null) });
  const card = { style: {} };
  const canvas = { classList: { add() {}, remove() {} }, addEventListener: (type, run) => { (listeners[type] ??= []).push(run); },
    setPointerCapture() {}, hasPointerCapture: () => false, releasePointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const page = { '#canvas': canvas, '#nodes': { addEventListener() {} }, '#edges': { children: [] }, '#saved-state': {} };
  const pointer = canvasPointer({ $: selector => page[selector], state, camera: { zoom() {}, panBy() {}, transform() {}, forgetZoomFloor() {} },
    act: async (...args) => { calls.push(['act', ...args]); return true; }, renderMap: () => calls.push('render'), renderEdges: () => calls.push('edges'),
    selectNode: id => calls.push(['select', id]), focusNode: id => calls.push(['focus', id]), revealInspector: () => calls.push('reveal'), nodeCard: () => card });
  const fire = async (type, event) => { for (const run of listeners[type] ?? []) await run({ type, pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 0, clientY: 0, ...event }); };
  return { calls, state, pointer, fire, target };
}

test('a tap on an idea reveals the inspector, a drag moves the idea instead, and the click that ends a drag is not a click', async () => {
  let p = canvasPage();
  await p.fire('pointerdown', { target: p.target('a') }); await p.fire('pointerup', {});
  assert.deepEqual(p.calls, [['focus', 'a'], 'reveal'], 'a tap chooses the idea and brings the inspector into view');
  assert.equal(p.pointer.consumeClick(), true, 'the tap\'s own click is swallowed'); assert.equal(p.pointer.consumeClick(), false, 'once');
  p = canvasPage();
  await p.fire('pointerdown', { target: p.target('a') }); assert.equal(p.pointer.busy(), true);
  await p.fire('pointermove', { clientX: 30, clientY: 0 }); await p.fire('pointerup', { clientX: 30, clientY: 0 });
  assert.equal(p.pointer.busy(), false);
  assert.deepEqual(p.calls, ['edges', ['select', 'a'], ['act', 'a', 'position', { x: 40, y: 10 }]], 'a drag saves the new position and reveals nothing');
  assert.equal(p.pointer.consumeClick(), true);
  p = canvasPage(); p.state.historyStep = 0;
  await p.fire('pointerdown', { target: p.target('a') }); assert.equal(p.pointer.busy(), false, 'history is read-only: ideas do not move');
});

test('the app reveals the inspector only after a tap or a list choice, and the Back button exists for phones only', async () => {
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" id="back-to-map" class="secondary back-to-map">↑ Back to map<\/button><aside id="detail"/);
  const css = await readFile(new URL('../skills/explore/assets/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.back-to-map\{display:none\}\n/);
  assert.match(css, /\n@media\(max-width:700px\)\{\n(?: {2}[^\n]*\n)*? {2}\.back-to-map\{display:block;/);
});
