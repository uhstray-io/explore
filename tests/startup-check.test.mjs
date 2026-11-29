import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { servedAssets } from '../skills/explore/scripts/asset-graph.mjs';

// UICODE-20 (#228): when app.js cannot start, the page says the browser is the likely cause.
const source = await readFile(new URL('../skills/explore/assets/startup-check.js', import.meta.url), 'utf8');
function run({ started = false } = {}) {
  const listeners = {}, timers = [], attributes = started ? { 'data-started': 'true' } : {}, label = { textContent: 'Checking connection' };
  const window = { addEventListener: (type, handler) => { listeners[type] = handler; }, setTimeout: (handler, ms) => timers.push({ handler, ms }) };
  const document = { documentElement: { getAttribute: name => attributes[name] ?? null }, querySelector: selector => (selector === '#bridge-status span' ? label : null) };
  vm.runInNewContext(source, { window, document });
  return { listeners, label, attributes, elapse: () => timers.forEach(timer => timer.handler()), timers };
}
const message = /^Explore could not start in this browser\. Use a current version of Chrome, Edge, Firefox or Safari\./;

test('an error before the page is ready shows the browser message with the first error, after 5 seconds', () => {
  const page = run({ started: true });
  page.listeners.error({ message: 'a.toSorted is not a function' });
  page.listeners.error({ message: 'a later error' });
  assert.equal(page.label.textContent, 'Checking connection', 'nothing before the wait');
  assert.equal(page.timers[0].ms, 5000); page.elapse();
  assert.match(page.label.textContent, message); assert.match(page.label.textContent, /\(a\.toSorted is not a function\)$/);
});

test('a module that never ran shows the message; an error arriving after the wait shows it at once', () => {
  const never = run(); never.elapse(); assert.match(never.label.textContent, message);
  const late = run({ started: true }); late.elapse();
  assert.equal(late.label.textContent, 'Checking connection', 'started without errors: the app explains its own connection');
  late.listeners.error({ message: 'Unexpected token', target: { tagName: 'SCRIPT' } });
  assert.match(late.label.textContent, /\(Unexpected token\)$/);
});

test('a rejection before the module runs counts; a broken image or a rejection once it runs does not', () => {
  const early = run(); early.listeners.unhandledrejection({ reason: new Error('import failed') }); early.elapse();
  assert.match(early.label.textContent, /\(import failed\)$/);
  const started = run({ started: true }); started.elapse();
  started.listeners.error({ target: { tagName: 'IMG' } });
  started.listeners.unhandledrejection({ reason: new Error('Failed to fetch') });
  assert.equal(started.label.textContent, 'Checking connection', 'the app explains its own connection');
});

test('a page that became ready is left alone', () => {
  const page = run({ started: true }); page.attributes['data-ready'] = 'true';
  page.listeners.error({ message: 'boom' }); page.elapse();
  assert.equal(page.label.textContent, 'Checking connection');
});

test('the check is served, loads before app.js as a classic script, uses no modern syntax, and app.js reports progress', async () => {
  assert.ok(servedAssets().includes('startup-check.js'));
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="\/startup-check\.js"><\/script>\n {2}<script src="\/app\.js" type="module"><\/script>/);
  assert.doesNotMatch(source, /=>|\b(?:let|const|class|async|await)\b|`|\?\.|\?\?/, 'ES5 only');
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /document\.documentElement\.dataset\.started = 'true';/);
  assert.match(app, /schedulePoll\(\);\n {2}document\.documentElement\.dataset\.ready = 'true';/);
});
