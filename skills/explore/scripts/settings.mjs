// @ts-check
// Shared settings (#172): `ideas/settings.json` lives in the repo beside the maps, so everyone who opens it gets the
// same experience. The registry names each field, its default and its check (job-types.mjs). Fields saved by a newer
// Explore version are kept when this version saves; retired fields are ignored on read and dropped on the next save.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicJson } from './files.mjs';
import { object } from './map-rules.mjs';
import { need } from './problem.mjs';

// Settings Explore no longer has. An older settings file may still carry them: they are ignored on read, dropped on
// the next save, and no registry may reuse their names (job-types.mjs). The research-model hint (Z5) was removed by #372.
export const retiredSettings = new Set(['researchModelHint']);

const settingsFile = directory => path.join(directory, 'settings.json');

// { saved, settings, newer? }: the file as saved, the values to use, and whether a newer Explore wrote it.
async function readSettings(directory, registry) {
  const defaults = Object.fromEntries(Object.entries(registry.settings).map(([key, field]) => [key, field.default]));
  let raw;
  try { raw = await readFile(settingsFile(directory), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return { saved: {}, settings: { version: 1, revision: 0, ...defaults } }; throw error; }
  let saved = null;
  try { saved = JSON.parse(raw); } catch {}
  const shaped = saved && typeof saved === 'object' && !Array.isArray(saved) && Number.isSafeInteger(saved.revision) && saved.revision >= 0;
  // A newer format is shown as defaults and left alone; only that newer version may change it.
  if (shaped && Number.isSafeInteger(saved.version) && saved.version > 1) return { saved, newer: true, settings: { version: 1, revision: saved.revision, ...defaults, newer: true } };
  if (!shaped || saved.version !== 1) return { saved: {}, settings: { version: 1, revision: 0, ...defaults, unreadable: true } };
  const values = {};
  for (const [key, field] of Object.entries(registry.settings)) {
    try { values[key] = Object.hasOwn(saved, key) ? field.validate(saved[key]) : field.default; } catch { values[key] = field.default; }
  }
  return { saved, settings: { version: 1, revision: saved.revision, ...values } };
}
export async function getSettings(directory, registry) { return (await readSettings(directory, registry)).settings; }
// Saves the fields `input` changes, refusing a stale `expectedRevision`. The caller runs it in the Store's queue.
export async function updateSettings(directory, registry, input) {
  object(input, 'Settings');
  const { saved, settings, newer } = await readSettings(directory, registry);
  need(!newer, 'These settings were saved by a newer version of Explore. Update Explore to change them.', 409);
  need(input.expectedRevision === settings.revision, 'Settings changed. Refresh and try again.', 409);
  const changes = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'expectedRevision') continue;
    need(Object.hasOwn(registry.settings, key), `Unknown setting: ${key}.`);
    changes[key] = await registry.settings[key].validate(value);
  }
  need(Object.keys(changes).length > 0, 'Choose a setting to change.');
  const kept = Object.fromEntries(Object.entries(saved).filter(([key]) => !retiredSettings.has(key)));
  await atomicJson(settingsFile(directory), { ...kept, ...changes, version: 1, revision: settings.revision + 1 });
  return getSettings(directory, registry);
}
