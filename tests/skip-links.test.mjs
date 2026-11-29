import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { skipLinks } from '../skills/explore/assets/skip-links.js';

const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');

test('the top bar is a banner outside <main>, beside the main and Selected idea landmarks (UX-19)', () => {
  const header = page.indexOf('<header class="topbar">'), main = page.indexOf('<main id="main"'), mainEnd = page.indexOf('</main>');
  assert.ok(header > 0 && main > header, 'the header comes before <main>, not inside it');
  assert.ok(page.indexOf('</header>') < main);
  const inMain = page.slice(main, mainEnd);
  assert.match(inMain, /<aside id="detail" class="detail" aria-label="Selected idea">/);
  assert.doesNotMatch(inMain, /<header/);
});

test('the first two Tab stops on every page are the skip links', () => {
  const body = page.slice(page.indexOf('<body>'));
  const first = body.match(/<(a|button|input|select|textarea)\b[^>]*>/g).slice(0, 2);
  assert.deepEqual(first, ['<a class="skip-link" id="skip-map" href="#main">', '<a class="skip-link" id="skip-detail" href="#detail">']);
  assert.match(body, /id="skip-map" href="#main">Skip to the map<\/a>/);
});

function fakePage({ heading = true } = {}) {
  const listeners = {}, focused = [];
  const element = (id, extra = {}) => ({ id, focus() { focused.push(id); }, addEventListener: (type, callback) => { listeners[id] = callback; }, ...extra });
  const elements = { '#skip-map': element('skip-map'), '#skip-detail': element('skip-detail'), '#main': element('main'),
    '#workspace:not(.hidden) #detail h2': heading ? element('heading', { tabIndex: 0 }) : null };
  const click = id => { let prevented = false; listeners[id]({ preventDefault() { prevented = true; } }); return prevented; };
  return { $: selector => elements[selector], elements, focused, click };
}

test('Skip to the map focuses the selected idea; Skip to the selected idea focuses the inspector heading', () => {
  const p = fakePage(), chosen = [];
  skipLinks({ $: p.$, focusSelected: () => { chosen.push('node'); return true; } });
  assert.equal(p.click('skip-map'), true); assert.deepEqual(chosen, ['node']); assert.deepEqual(p.focused, []);
  p.click('skip-detail');
  assert.deepEqual(p.focused, ['heading']); assert.equal(p.elements['#workspace:not(.hidden) #detail h2'].tabIndex, -1);
});

test('without an open map both skip links go to the main content', () => {
  const p = fakePage({ heading: false });
  skipLinks({ $: p.$, focusSelected: () => false });
  p.click('skip-map'); p.click('skip-detail');
  assert.deepEqual(p.focused, ['main', 'main']);
});
