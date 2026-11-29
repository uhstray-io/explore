import test from 'node:test';
import assert from 'node:assert/strict';
import { createClickRegistry, clickMap } from '../skills/explore/assets/clicks.js';

// UICODE-22 (#230): one route for the page's clicks. A minimal element: attributes and a parent.
const element = (attributes = {}, parentElement = null) => ({ parentElement, hasAttribute: name => Object.hasOwn(attributes, name) });

test('the nearest registered ancestor wins, and the handler gets the element that carries the attribute', async () => {
  const clicks = createClickRegistry(), calls = [];
  clicks.register('outer', { 'data-outer': (event, target) => calls.push(['outer', target]) });
  clicks.register('inner', { 'data-inner': (event, target) => calls.push(['inner', target]) });
  const outer = element({ 'data-outer': '' }), inner = element({ 'data-inner': '' }, outer), label = element({}, inner);
  assert.equal(await clicks.dispatch({ target: label }), true);
  assert.deepEqual(calls, [['inner', inner]]);
  assert.equal(await clicks.dispatch({ target: element({}, outer) }), true);
  assert.deepEqual(calls.at(-1), ['outer', outer]);
});

test('registering an attribute twice throws and names both features; only data- attributes can be registered', () => {
  const clicks = createClickRegistry();
  clicks.register('questions', clickMap(['data-q-rate', 'data-q-dismiss'], () => {}));
  assert.throws(() => clicks.register('pins', { 'data-q-rate': () => {} }), /data-q-rate is already handled by questions, so pins cannot handle it too/);
  assert.throws(() => clicks.register('cards', { class: () => {} }), /only data- attributes/);
});

test('an unregistered click does nothing and says so', async () => {
  const clicks = createClickRegistry(); let called = false;
  clicks.register('one', { 'data-one': () => { called = true; } });
  assert.equal(await clicks.dispatch({ target: element({ 'data-other': '' }, element({ id: 'page' })) }), false);
  assert.equal(await clicks.dispatch({ target: null }), false);
  assert.equal(called, false);
});
