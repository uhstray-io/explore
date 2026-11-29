import test from 'node:test';
import assert from 'node:assert/strict';
import { toastHost, createToast, openedDialogs } from '../skills/explore/assets/toast.js';

// UICODE-7 (#217): a modal dialog is in the top layer, above the page and behind its blurred backdrop, so a message goes
// into the topmost open dialog, and back to the page once none is open.
test('the toast goes into the topmost open dialog, or the page when none is open', () => {
  const body = { name: 'body' }, first = { name: 'first' }, second = { name: 'second' };
  assert.equal(toastHost([], body), body);
  assert.equal(toastHost([first], body), first);
  assert.equal(toastHost([first, second], body), second, 'the last one opened over another');
});

// A dialog opened over one that comes later in the page is still the topmost: the order is the one they opened in.
test('the open dialogs are ordered by when they opened, not where they sit in the page', () => {
  let observer;
  class Observer { constructor(note) { this.pending = []; observer = this; this.note = note; } observe() {} takeRecords() { const records = this.pending; this.pending = []; return records; } }
  const early = { name: 'early', open: false }, late = { name: 'late', open: false };
  const document = { body: {}, querySelectorAll: () => [early, late].filter(dialog => dialog.open) };
  const opened = openedDialogs(document, Observer);
  const toggle = (dialog, open) => { dialog.open = open; observer.pending.push({ target: dialog }); };
  toggle(late, true); observer.note(observer.takeRecords()); toggle(early, true); // The second change is not yet delivered.
  assert.deepEqual(opened().map(dialog => dialog.name), ['late', 'early'], 'the one opened last is last, though earlier in the page');
  toggle(early, false);
  assert.deepEqual(opened().map(dialog => dialog.name), ['late']);
  assert.deepEqual(openedDialogs({ querySelectorAll: () => [early, late] }, null)().map(dialog => dialog.name), ['early', 'late'], 'no observer: document order');
});

function page() {
  const node = name => ({ name, children: [], append(child) { child.parentElement?.children.splice(child.parentElement.children.indexOf(child), 1); child.parentElement = this; this.children.push(child); } });
  const body = node('body'), dialog = node('dialog'), classes = new Set(), timers = [];
  const element = { parentElement: null, textContent: '', classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
  body.append(element);
  const document = { hidden: false, body, open: [], querySelectorAll: selector => (selector === 'dialog[open]' ? document.open : []) };
  const toast = createToast({ element, document, timers: { set: run => timers.push(run), clear() {} } });
  return { body, dialog, element, classes, timers, document, toast };
}

test('with a dialog open a message is shown inside it; after it closes the next one is on the page again', () => {
  const p = page();
  p.document.open = [p.dialog];
  p.toast.show('Failed to fetch');
  assert.equal(p.element.parentElement, p.dialog); assert.equal(p.element.textContent, 'Failed to fetch'); assert.ok(p.classes.has('visible'));
  p.document.open = [];
  p.toast.show('Saved to your map.');
  assert.equal(p.element.parentElement, p.body); assert.equal(p.dialog.children.length, 0);
  p.timers.at(-1)(); assert.equal(p.classes.has('visible'), false, 'it hides after a while');
});

test('while the tab is hidden messages wait, and show once each when it is shown again', () => {
  const p = page();
  p.document.hidden = true;
  p.toast.show('One.'); p.toast.show('Two.'); p.toast.show('One.');
  assert.equal(p.element.textContent, '', 'nothing shows while hidden');
  p.document.hidden = false; p.toast.showHeld();
  assert.equal(p.element.textContent, 'One. Two.');
  p.element.textContent = ''; p.toast.showHeld(); assert.equal(p.element.textContent, '', 'shown once');
});
