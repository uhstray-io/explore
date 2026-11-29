import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { phoneInspector } from '../skills/explore/assets/phone-inspector.js';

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

test('the app reveals the inspector only after a tap or a list choice, and the Back button exists for phones only', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.equal(app.match(/phone\.reveal\(\)/g).length, 2);
  assert.match(app, /focusNode\(finished\.nodeId\); phone\.reveal\(\);/);
  assert.match(app, /'data-focus-node': async \(event, element\) => \{ await focusNode\(element\.dataset\.focusNode\); return phone\.reveal\(\); \}/);
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" id="back-to-map" class="secondary back-to-map">↑ Back to map<\/button><aside id="detail"/);
  const css = await readFile(new URL('../skills/explore/assets/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.back-to-map\{display:none\}\n/);
  assert.match(css, /\n@media\(max-width:700px\)\{\n(?: {2}[^\n]*\n)*? {2}\.back-to-map\{display:block;/);
});
