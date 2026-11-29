import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { createRegistry } from '../skills/explore/scripts/job-types.mjs';
import { runNoteHtml } from '../skills/explore/assets/workspace-view.js';

// The shared research-model hint (Z5, #63) was removed by #372. Settings files and results written while it existed
// must still work. Illustrative maps under .test-output, never ideas/.
async function workspace({ settings } = {}) {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'model-'));
  if (settings) { await mkdir(path.join(dir, 'ideas'), { recursive: true }); await writeFile(path.join(dir, 'ideas', 'settings.json'), JSON.stringify(settings)); }
  const store = new Store(path.join(dir, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  return { dir, store, map };
}
const settingsFile = dir => readFile(path.join(dir, 'ideas', 'settings.json'), 'utf8').then(JSON.parse);

test('a settings file that names a research model loads, and packets carry no hint', async () => {
  const { store, map } = await workspace({ settings: { version: 1, revision: 3, listenMinutes: 10, researchModelHint: 'a faster model' } });
  assert.deepEqual(await store.getSettings(), { version: 1, revision: 3, listenMinutes: 10 }, 'the old field is ignored; the others still count');
  let packet = await store.claim('agent', map.id);
  assert.equal(packet.jobType, 'investigate'); assert.equal(Object.hasOwn(packet, 'modelHint'), false);
  assert.doesNotMatch(JSON.stringify(packet), /faster model/);
  const saved = await store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'Depends.', body: 'Findings.', questions: ['Which phones?'] });
  await store.action(map.id, { expectedRevision: saved.revision, type: 'request-research', nodeId: map.rootId, questionId: saved.nodes[0].questions[0].id });
  packet = await store.claim('agent', map.id);
  assert.equal(packet.jobType, 'question-research'); assert.equal(Object.hasOwn(packet, 'modelHint'), false);
});

test('the next settings save drops the old field and keeps every other one', async () => {
  const { dir, store } = await workspace({ settings: { version: 1, revision: 1, researchModelHint: 'a faster model', fromNewerExplore: 'kept' } });
  await assert.rejects(store.updateSettings({ expectedRevision: 1, researchModelHint: 'another' }), error => error.status === 400 && /Unknown setting: researchModelHint/.test(error.message));
  assert.equal((await settingsFile(dir)).researchModelHint, 'a faster model', 'a refused save writes nothing');
  assert.deepEqual(await store.updateSettings({ expectedRevision: 1, listenMinutes: 10 }), { version: 1, revision: 2, listenMinutes: 10 });
  assert.deepEqual(await settingsFile(dir), { fromNewerExplore: 'kept', listenMinutes: 10, version: 1, revision: 2 });
});

test('no registry may reuse the retired setting name', () => {
  assert.throws(() => createRegistry({ settings: { researchModelHint: { default: '', validate: value => value } } }), /reserved name/);
});

test('a result that still reports how it ran is accepted, whatever its shape, and the report is not kept', async () => {
  const { store, map } = await workspace();
  const job = await store.claim('agent', map.id);
  for (const execution of [{ delegated: true, model: 'a faster model' }, { delegated: 'yes' }, 'delegated', null])
    assert.equal((await store.checkResult(map.id, job.jobId, job.claimKey, { summary: 'S.', body: 'B.', execution })).ok, true, JSON.stringify(execution));
  const saved = await store.complete(map.id, job.jobId, job.claimKey, { summary: 'S.', body: 'B.', execution: { delegated: true, model: 'a faster model', note: 'Ran in a subagent.' } });
  const done = saved.jobs.find(entry => entry.id === job.jobId);
  assert.equal(done.status, 'completed');
  assert.equal(Object.hasOwn(done, 'execution'), false); assert.equal(Object.hasOwn(done.result, 'execution'), false);
  assert.doesNotMatch(await readFile(store.file(map.id), 'utf8'), /faster model/);
});

test('a report kept on a job from before the removal is still shown, escaped', () => {
  const job = { status: 'completed', result: { summary: 'S.', body: 'B.' } };
  const note = runNoteHtml({ ...job, execution: { delegated: true, model: 'a <faster> model', note: 'Ran in a subagent.' } });
  assert.match(note, /Your agent reported: a &lt;faster&gt; model, delegated\./); assert.doesNotMatch(note, /<faster>/);
  assert.match(runNoteHtml({ ...job, execution: { delegated: false, model: 'its own model' } }), /Your agent reported: its own model, not delegated\./);
  assert.doesNotMatch(runNoteHtml(job), /reported/);
  for (const execution of [{}, { delegated: true, model: { name: 'x' } }]) assert.doesNotMatch(runNoteHtml({ ...job, execution }), /reported|undefined|object Object/, 'a malformed report from a file shows nothing');
});

test('a map whose completed job kept a report opens, validates strictly and keeps the report through a save', async () => {
  const { dir, store, map } = await workspace();
  const job = await store.claim('agent', map.id);
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'S.', body: 'B.', questions: ['Which phones?'] });
  // As a map saved before #372 would have it.
  const file = store.file(map.id), raw = JSON.parse(await readFile(file, 'utf8'));
  raw.jobs.find(entry => entry.id === job.jobId).execution = { delegated: true, model: 'x' };
  await writeFile(file, JSON.stringify(raw, null, 2));
  const opened = await store.get(map.id);
  assert.deepEqual(opened.jobs.find(entry => entry.id === job.jobId).execution, { delegated: true, model: 'x' });
  const { execFile } = await import('node:child_process'), { promisify } = await import('node:util');
  await promisify(execFile)(process.execPath, [path.resolve('skills/explore/scripts/validate.mjs'), '--strict', '--workspace', dir]);
  const saved = await store.action(map.id, { expectedRevision: opened.revision, type: 'answer', nodeId: map.rootId, questionId: opened.nodes[0].questions[0].id, answer: 'Android.' });
  assert.ok(saved.revision > opened.revision);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).jobs.find(entry => entry.id === job.jobId).execution, { delegated: true, model: 'x' });
});

test('the settings route no longer returns or takes the hint, and next hands out no hint', async () => {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'model-http-'));
  await mkdir(path.join(dir, 'ideas'), { recursive: true });
  await writeFile(path.join(dir, 'ideas', 'settings.json'), JSON.stringify({ version: 1, revision: 1, researchModelHint: 'a faster model' }));
  const app = await startServer({ workspace: dir, port: 0 });
  try {
    const { token } = await (await fetch(app.address + '/api/session')).json();
    const call = async (route, body) => fetch(app.address + '/api' + route, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(Object.hasOwn(await (await call('/settings')).json(), 'researchModelHint'), false);
    assert.equal((await call('/settings', { expectedRevision: 1, researchModelHint: 'a faster model' })).status, 400);
    const map = await (await call('/maps', { title: 'Field notebook', idea: 'Notes that work offline.' })).json();
    const packet = await (await call(`/next?worker=agent&map=${map.id}`)).json();
    assert.equal(packet.jobType, 'investigate'); assert.equal(Object.hasOwn(packet, 'modelHint'), false);
  } finally { await app.close(); }
});

test('doctor works with and without a settings file that names a research model', async () => {
  const { execFile } = await import('node:child_process'), { promisify } = await import('node:util');
  const run = workspace => promisify(execFile)(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), 'doctor', '--workspace', workspace]);
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'model-doctor-'));
  const without = JSON.parse((await run(workspace)).stdout);
  await mkdir(path.join(workspace, 'ideas'), { recursive: true });
  await writeFile(path.join(workspace, 'ideas', 'settings.json'), JSON.stringify({ version: 1, revision: 1, researchModelHint: 'a faster model' }));
  const withFile = JSON.parse((await run(workspace)).stdout);
  for (const result of [without, withFile]) { assert.equal(result.state, 'not-started'); assert.equal(result.savedMaps, 0); assert.ok(result.checks.every(check => check.status !== 'error')); }
});
