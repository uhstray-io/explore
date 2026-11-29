import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPreference, writePreference, removePreference, preferences } from '../skills/explore/assets/preferences.js';
import { createAlerts } from '../skills/explore/assets/alerts.js';

// Browser preferences go through one guarded helper (UICODE-8, #222), so a browser that refuses site storage
// still starts the app. Chromium throws a SecurityError from the `localStorage` getter itself when site data is blocked.
const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'explore', 'assets');
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
function storageGetter(get) { Object.defineProperty(globalThis, 'localStorage', { configurable: true, get }); }
function workingStorage() {
  const items = new Map();
  storageGetter(() => ({ getItem: key => items.has(key) ? items.get(key) : null, setItem: (key, value) => items.set(key, String(value)), removeItem: key => items.delete(key) }));
  return items;
}
const refused = () => { throw Object.assign(new Error('The operation is insecure.'), { name: 'SecurityError' }); };
test.afterEach(() => { if (original) Object.defineProperty(globalThis, 'localStorage', original); else delete globalThis.localStorage; });

test('with working storage, preferences are read, written and removed', () => {
  const items = workingStorage();
  assert.equal(readPreference('explore-theme'), null);
  assert.equal(readPreference('explore-theme', 'light'), 'light');
  writePreference('explore-theme', 'dark');
  assert.equal(items.get('explore-theme'), 'dark');
  assert.equal(readPreference('explore-theme', 'light'), 'dark');
  removePreference('explore-theme');
  assert.equal(readPreference('explore-theme', 'light'), 'light');
});

test('when the browser refuses storage, reads return the fallback and nothing throws', () => {
  storageGetter(refused);
  assert.equal(readPreference('explore-map'), null);
  assert.equal(readPreference('explore-theme', 'light'), 'light');
  assert.doesNotThrow(() => writePreference('explore-theme', 'dark'));
  assert.doesNotThrow(() => removePreference('explore-map'));
});

test('when storage exists but each call throws, the helpers still never throw', () => {
  storageGetter(() => ({ getItem: refused, setItem: refused, removeItem: refused }));
  assert.equal(readPreference('explore-view', 'canvas'), 'canvas');
  assert.doesNotThrow(() => writePreference('explore-view', 'outline'));
  assert.doesNotThrow(() => removePreference('explore-view'));
});

test('storage is looked up at each call, not when the module loads', () => {
  storageGetter(refused);
  assert.equal(readPreference('explore-minimap'), null);
  const items = workingStorage();
  writePreference('explore-minimap', 'on');
  assert.equal(items.get('explore-minimap'), 'on');
  assert.equal(preferences.getItem('explore-minimap'), 'on');
});

test('alerts default to the guarded preferences, so a refused storage leaves notifications off', async () => {
  storageGetter(refused);
  const doc = { title: 'Explore', hidden: false, addEventListener() {} };
  const win = { Notification: Object.assign(function Notification() {}, { permission: 'granted', requestPermission: async () => 'granted' }), focus() {} };
  const alerts = createAlerts({ open() {}, doc, win });
  assert.equal(alerts.enabled(), false);
  assert.equal(await alerts.setEnabled(true), true);
});

test('no file in assets/ other than preferences.js mentions localStorage', () => {
  // The prototype.* studies are standalone snapshots, not the live app (until #343 moves them out).
  const offenders = fs.readdirSync(assets, { recursive: true })
    .filter(name => fs.statSync(path.join(assets, name)).isFile() && name !== 'preferences.js' && !path.basename(name).startsWith('prototype.'))
    .filter(name => fs.readFileSync(path.join(assets, name), 'utf8').includes('localStorage'));
  assert.deepEqual(offenders, []);
});
