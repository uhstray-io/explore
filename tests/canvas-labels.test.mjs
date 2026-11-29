import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { labelsControl, labelSetting, symbolsHtml } from '../skills/explore/assets/canvas-labels.js';
import { glyphs, badges } from '../skills/explore/assets/glyphs.js';
import { testRoot } from './helpers/temp.mjs';
import { readPage } from './helpers/markup.mjs';

// #155 (owner decision): label density is a shared setting in ideas/settings.json, the same for everyone; the legend
// explains the symbols. Illustrative values only.
test('label density is saved in the shared settings file and accepts only all or selected', async () => {
  await mkdir(testRoot, { recursive: true });
  const dir = await mkdtemp(path.join(testRoot, 'labels-')), store = new Store(path.join(dir, 'ideas'));
  assert.equal((await store.getSettings()).labelDensity, 'all', 'every idea is labelled by default (#233)');
  const saved = await store.updateSettings({ expectedRevision: 0, labelDensity: 'selected' });
  assert.equal(saved.labelDensity, 'selected');
  assert.equal(JSON.parse(await readFile(path.join(dir, 'ideas', 'settings.json'), 'utf8')).labelDensity, 'selected');
  await assert.rejects(store.updateSettings({ expectedRevision: 1, labelDensity: 'none' }), /Label every idea/);
  assert.throws(() => labelSetting.validate('ALL'));
});

test('the Labels button shows the saved density, saves the other one for everyone, and reloads on a refusal', async () => {
  const calls = [], toasts = [], world = { dataset: {} }, button = { disabled: false, title: '', attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, addEventListener(type, run) { this.click = run; } };
  let stored = { revision: 4, labelDensity: 'selected' }, refuse = false, changes = 0;
  const api = async (route, body) => {
    calls.push(body ? { route, ...body } : route);
    if (!body) return { ...stored };
    if (refuse) throw new Error('Settings changed. Refresh and try again.');
    stored = { revision: stored.revision + 1, labelDensity: body.labelDensity }; return { ...stored };
  };
  const labels = labelsControl({ button, world, api, toast: text => toasts.push(text), changed: () => changes++ });
  assert.equal(world.dataset.labels, 'all', 'the default until the setting is read');
  await labels.load();
  assert.equal(world.dataset.labels, 'selected'); assert.equal(button.attributes['aria-pressed'], 'true'); assert.match(button.title, /for everyone/);
  await button.click();
  assert.deepEqual(calls.at(-1), { route: '/settings', labelDensity: 'all', expectedRevision: 4 });
  assert.equal(world.dataset.labels, 'all'); assert.match(toasts.at(-1), /Every idea is labelled, on every map in this repository, for everyone/);
  refuse = true; stored.labelDensity = 'selected'; await button.click();
  assert.match(toasts.at(-1), /Settings changed/); assert.equal(calls.at(-1), '/settings', 'it reads the setting again');
  assert.ok(changes >= 3, 'captions are placed again after each change');
});

test('the symbols legend names every kind and corner mark, with the canvas’s own glyphs', () => {
  const html = symbolsHtml();
  for (const [kind, label] of [['idea', 'Idea'], ['research', 'Research'], ['decision', 'Decision'], ['risk', 'Risk'], ['hypothesis', 'Hypothesis']]) assert.match(html, new RegExp(`${glyphs[kind]}</span>${label}</li>`));
  for (const [badge, label] of [['answer', 'Needs your answer'], ['stale', 'Needs review'], ['accepted', 'Accepted finding']]) assert.match(html, new RegExp(`symbol-badge" aria-hidden="true">\\${badges[badge]}</span>${label}</li>`));
});

test('the page has the Labels button and the Symbols legend, and only the selected idea keeps a caption when asked', async () => {
  const assets = new URL('../skills/explore/assets/', import.meta.url);
  const html = await readPage(), css = await readFile(new URL('app.css', assets), 'utf8');
  assert.match(html, /<details class="symbols"><summary>Symbols<\/summary><div id="symbols-list" class="symbols-popover"><\/div><\/details>/);
  assert.match(html, /<button id="labels-toggle" aria-label="Label only the selected idea" aria-pressed="false" data-command="labels"/);
  assert.match(css, /#world\[data-labels=selected\] \.node:not\(\.selected\):not\(\.root\) \.node-caption\{display:none\}/);
  assert.match(css, /\n\.caption-title\{[^}]*background:/, 'every caption, the root’s too, has a backdrop');
});
