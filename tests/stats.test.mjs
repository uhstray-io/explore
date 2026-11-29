import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { featureUse, eventFeatures, jobFeatures } from '../skills/explore/scripts/stats.mjs';
import { defaultRegistry } from '../skills/explore/scripts/job-types.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { Store } from '../skills/explore/scripts/store.mjs';
import { usageHtml } from '../skills/explore/assets/usage-dialog.js';
import { testRoot } from './helpers/temp.mjs';

// Feature use (#350, replacing the J1 dashboard). Illustrative maps only, never ideas/.
const scripts = path.resolve('skills/explore/scripts');
const map = (id, { history = [], jobs = [], ...extra } = {}) => ({ id, title: `Map ${id}`, rootId: 'root', nodes: [{ id: 'root', questions: [] }], edges: [], history, jobs, ...extra });
const event = (type, at = '2026-11-02T10:00:00.000Z') => ({ at, type, nodeId: 'root', detail: '' });
const row = (stats, feature) => stats.features.find(entry => entry.feature === feature);

test('a fork-alternative and a challenge job each count as one use on one map', () => {
  const one = map('map-0000000a', { history: [event('alternative-suggested', '2026-11-03T10:00:00.000Z')], jobs: [{ id: 'job-1', type: 'challenge', status: 'completed', createdAt: '2026-11-04T10:00:00.000Z' }] });
  const stats = featureUse([{ id: one.id, map: one }]);
  assert.deepEqual(row(stats, 'What-if alternatives'), { feature: 'What-if alternatives', maps: 1, uses: 1, lastUsed: '2026-11-03T10:00:00.000Z' });
  assert.deepEqual(row(stats, 'Challenge decisions'), { feature: 'Challenge decisions', maps: 1, uses: 1, lastUsed: '2026-11-04T10:00:00.000Z' });
  assert.ok(stats.unused.includes('Glossary'), 'a feature never used is listed as unused'); assert.ok(!stats.unused.includes('Challenge decisions'));
});

test('uses add up across maps, a job without a type is an investigation, and unknown types count under Other with the raw type', () => {
  const a = map('map-0000000a', { history: [event('answered', '2026-11-01T00:00:00.000Z'), event('answered', '2026-11-05T00:00:00.000Z'), event('brand-new-thing')], jobs: [{ id: 'j', status: 'completed', createdAt: '2026-11-01T00:00:00.000Z' }] });
  const b = map('map-0000000b', { history: [event('answered', '2026-10-01T00:00:00.000Z'), { type: 'odd', at: 'not a date' }], jobs: [{ id: 'k', type: 'future-job', status: 'queued' }] });
  const stats = featureUse([{ id: a.id, map: a }, { id: b.id, map: b }]);
  assert.deepEqual(row(stats, 'Answer questions'), { feature: 'Answer questions', maps: 2, uses: 3, lastUsed: '2026-11-05T00:00:00.000Z' });
  assert.equal(row(stats, 'Branch investigations').uses, 1);
  const other = stats.features.at(-1);
  assert.equal(other.feature, 'Other', 'Other comes last'); assert.equal(other.maps, 2); assert.equal(other.uses, 3);
  assert.deepEqual(other.types.map(type => type.type), ['event brand-new-thing', 'event odd', 'job future-job']);
});

test('events of removed features are named with "(removed)", and removed features are never listed as unused', () => {
  const old = map('map-0000000a', { history: [event('thought-added'), event('criteria-set')], jobs: [{ id: 'j', type: 'clean-answer', status: 'completed' }, { id: 'k', type: 'question-help', status: 'completed' }] });
  const stats = featureUse([{ id: old.id, map: old }]);
  assert.deepEqual(stats.features.map(entry => entry.feature).sort(), ['Compare with my criteria (removed)', 'Explain this question (removed)', 'Inbox (removed)', 'Tidy my wording (removed)']);
  assert.ok(!stats.unused.some(feature => /Inbox|Tidy my wording|ADR/.test(feature)));
});

test('a map-merged event from the removed Merge from a branch is told apart from resolving a Git conflict', () => {
  const merged = map('map-0000000a', { history: [{ ...event('map-merged'), detail: 'Merged feature/x (0123456789ab).' }, { ...event('map-merged'), detail: 'Resolved a Git conflict.' }] });
  const stats = featureUse([{ id: merged.id, map: merged }]);
  assert.equal(row(stats, 'Merge from a branch (removed)').uses, 1);
  assert.equal(row(stats, 'Resolve a Git conflict').uses, 1);
  assert.ok(!stats.unused.includes('Merge from a branch'));
});

// Every literal event name the Store records, read from the source, so a new event without a feature fails here.
async function recordedEvents() {
  const names = new Set(), files = (await readdir(scripts)).filter(file => file.endsWith('.mjs'));
  for (const file of files) {
    const source = await readFile(path.join(scripts, file), 'utf8');
    // In `cond === 'x' ? 'a' : 'b'` only the branches are event names.
    for (const [, argument] of source.matchAll(/\bevent\(\s*map\s*,\s*((?:[^,()'`]|'[^']*')+)/g)) for (const [, name] of argument.slice(Math.max(0, argument.indexOf('?'))).matchAll(/'([^']+)'/g)) names.add(name);
    for (const [, name] of source.matchAll(/\bevent\s*[:=]\s*'([a-z-]+)'/g)) names.add(name);
  }
  return names;
}
test('every event the Store records and every registered job type has a feature', async () => {
  const names = await recordedEvents();
  assert.ok(names.size > 40 && names.has('answer-reworded') && names.has('alternative-suggested') && names.has('change-undone') && names.has('suggested'), 'the scan finds the events');
  const missing = [...names].filter(name => !Object.hasOwn(eventFeatures, name));
  assert.deepEqual(missing, [], 'events without a feature');
  assert.deepEqual(Object.keys(defaultRegistry.jobTypes).filter(type => !Object.hasOwn(jobFeatures, type)), [], 'job types without a feature');
});

test('unreadable and odd maps are listed as left out; archived maps are left out unless asked for', () => {
  const archived = map('map-0000000b', { history: [event('answered')], library: { pinned: false, archived: true } });
  const odd = map('map-0000000d', { history: [null] });
  const entries = [{ id: 'map-0000000a', map: map('map-0000000a', { history: [event('answered')] }) }, { id: archived.id, map: archived }, { id: 'map-0000000c', problem: 'invalid-json' }, { id: odd.id, map: odd }];
  let stats = featureUse(entries);
  assert.equal(stats.maps.counted, 1); assert.equal(stats.maps.archivedLeftOut, 1);
  assert.deepEqual(stats.maps.excluded, [{ id: 'map-0000000c', problem: 'invalid-json' }, { id: 'map-0000000d', problem: 'unexpected-shape' }]);
  assert.equal(row(stats, 'Answer questions').uses, 1);
  stats = featureUse(entries, { archived: 'include' });
  assert.equal(stats.maps.counted, 2); assert.equal(row(stats, 'Answer questions').maps, 2);
  assert.equal(featureUse([{ id: 'x', map: { ...map('x'), history: [{ type: 'constructor' }, { type: '__proto__' }] } }]).features[0].uses, 2, 'odd names are just types');
});

test('the dialog lists features with maps, uses and last use, unused ones last, and no structure or weekly counts', () => {
  const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const one = map('map-0000000a', { history: [event('answered'), event('<b>new</b>')] });
  const html = usageHtml(featureUse([{ id: one.id, map: one }, { id: 'map-0000000c', problem: 'invalid-json' }]), { esc });
  assert.match(html, /<th scope="row">Answer questions<\/th><td>1 of 1<\/td><td>1<\/td><td>2026-11-02<\/td>/);
  assert.match(html, /Other<details class="usage-other"><summary>Types without a feature<\/summary><ul><li>event &lt;b&gt;new&lt;\/b&gt; · 1<\/li>/);
  assert.match(html, /<h3 class="section-label">Not used in this workspace<\/h3><p class="usage-unused">[^<]*Glossary/);
  assert.ok(html.indexOf('Not used') > html.indexOf('Answer questions'), 'never-used features come last');
  assert.match(html, /Left out because they cannot be read: map-0000000c\./);
  assert.doesNotMatch(html, /Structure|Activity by week|Week of|Depth/);
});

test('the server reads every map without writing, survives a broken one, and needs the token', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'stats-'));
  const app = await startServer({ workspace: dir, port: 0 });
  try {
    const shown = await app.store.demo();
    await mkdir(path.join(dir, 'ideas', 'map-0000000f')); await writeFile(path.join(dir, 'ideas', 'map-0000000f', 'map.json'), '{ not json');
    const tree = async () => { const out = {}; for (const entry of await readdir(path.join(dir, 'ideas'), { withFileTypes: true, recursive: true })) if (entry.isFile()) { const file = path.join(entry.parentPath ?? entry.path, entry.name); out[file] = createHash('sha256').update(await readFile(file)).digest('hex'); } return out; };
    await app.store.get(shown.id);
    const file = app.store.file(shown.id), saved = JSON.parse(await readFile(file, 'utf8'));
    // Two outside edits with a read between: the first edit is in no version, so adopting the second would keep it.
    await writeFile(file, JSON.stringify({ ...saved, title: 'Changed outside Explore' }, null, 2) + '\n'); await app.store.get(shown.id);
    await writeFile(file, JSON.stringify({ ...saved, title: 'Changed outside again' }, null, 2) + '\n');
    const before = await tree();
    const { token } = app;
    assert.equal((await fetch(`${app.address}/api/stats`)).status, 401);
    const stats = await (await fetch(`${app.address}/api/stats`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.equal(stats.maps.counted, 1); assert.deepEqual(stats.maps.excluded.map(entry => entry.id), ['map-0000000f']);
    assert.ok(stats.features.length && Array.isArray(stats.unused));
    assert.deepEqual(await tree(), before, 'no file changes, not even a version of the outside edit');
  } finally { await app.close(); }
});

test('usage --features prints the table as JSON without a server and writes nothing', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'stats-cli-'));
  const created = await new Store(path.join(dir, 'ideas')).create({ title: 'Field notebook', idea: 'Notes that work offline.' }), file = path.join(dir, 'ideas', created.id, 'map.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  saved.history.push(event('alternative-suggested'));
  await writeFile(file, JSON.stringify(saved, null, 2) + '\n');
  // Every file and folder with its content hash (files) and modification time, so a rewrite in place shows too.
  const list = async () => {
    const out = {};
    for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
      const full = path.join(entry.parentPath ?? entry.path, entry.name), info = await stat(full);
      out[path.relative(dir, full)] = entry.isFile() ? `${createHash('sha256').update(await readFile(full)).digest('hex')} ${info.size} ${info.mtimeMs}` : 'folder';
    }
    return out;
  };
  const before = await list();
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(scripts, 'cli.mjs'), 'usage', '--features', '--workspace', dir]);
  const stats = JSON.parse(stdout);
  assert.deepEqual(stats.maps.excluded, []); assert.equal(stats.maps.counted, 1); assert.equal(row(stats, 'What-if alternatives').uses, 1); assert.equal(row(stats, 'Branch investigations').maps, 1, 'creating a map queued its first investigation');
  assert.deepEqual(await list(), before, 'no file or folder was written, not even the CLI output log');
});
