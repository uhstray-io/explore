import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, access, utimes } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store } from '../skills/explore/scripts/store.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { diagnose } from '../skills/explore/scripts/doctor.mjs';
import { checkNames } from '../skills/explore/scripts/support-report.mjs';
import { claimedWords, waitingWords, versionLabel } from '../skills/explore/assets/workspace-view.js';
import { testDirectory } from './helpers/temp.mjs';

// #167: an agent that must stop hands a claimed job back with `release`; how long a running job has been claimed is
// shown, never acted on; claim files left for a week are pruned; repeated rejected results stop being taken.
const exec = promisify(execFile);
const cliPath = path.resolve('skills/explore/scripts/cli.mjs');
const esc = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
const valid = { summary: 'Sync matters.', body: 'Phones keep notes offline.' };

test('release queues a running job again in this copy, clears its claim, and the next claim takes it', async () => {
  const workspace = await testDirectory('release-store-'), store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  const packet = await store.claim('claude-code', map.id);
  await assert.rejects(store.release(map.id, packet.jobId, 'not-the-key'), error => error.code === 'claim-mismatch');
  const released = await store.release(map.id, packet.jobId, packet.claimKey);
  const job = released.jobs.find(j => j.id === packet.jobId);
  assert.equal(job.status, 'queued'); assert.equal(released.nodes[0].status, 'queued');
  for (const key of ['worker', 'claimHash', 'startedAt', 'inputSignature', 'contextCharacters']) assert.equal(job[key], undefined, key);
  const event = released.history.at(-1);
  assert.equal(event.type, 'released'); assert.equal(versionLabel({ labels: [event.type] }), 'Work returned to the queue');
  assert.equal(released.jobs.filter(j => j.status === 'failed').length, 0, 'nothing is marked failed');
  await assert.rejects(store.release(map.id, packet.jobId, packet.claimKey), error => error.code === 'claim-mismatch', 'the old claim no longer holds the job');
  // A new Store reads this copy's ledger, so the released job is still work queued here, not in another copy.
  const again = await new Store(path.join(workspace, 'ideas')).claim('codex', map.id);
  assert.equal(again.jobId, packet.jobId);
});

test('release refuses a job that is not running; fail and a completed job stay as they are', async () => {
  const workspace = await testDirectory('release-refused-'), store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  const packet = await store.claim('agent', map.id);
  await store.complete(map.id, packet.jobId, packet.claimKey, valid);
  await assert.rejects(store.release(map.id, packet.jobId, packet.claimKey), error => error.code === 'already-completed');
  const other = await store.create({ title: 'Second', idea: 'Another idea.' });
  const second = await store.claim('agent', other.id);
  await store.fail(other.id, second.jobId, second.claimKey, 'Search was unavailable.');
  await assert.rejects(store.release(other.id, second.jobId, second.claimKey), error => error.code === 'job-failed');
  // A job a restart interrupted that can still deliver is told so, not to discard its work (#273).
  const third = await store.create({ title: 'Third', idea: 'A third idea.' });
  const interrupted = await store.claim('agent', third.id);
  const restarted = new Store(store.directory); await restarted.recover();
  await assert.rejects(restarted.release(third.id, interrupted.jobId, interrupted.claimKey), error => error.code === 'job-interrupted' && /can still deliver/.test(error.message));
  assert.equal((await restarted.deliver(third.id, interrupted.jobId, interrupted.claimKey, valid)).map.jobs[0].status, 'completed');
});

test('a hint from the third refused result in a row, and none taken after the tenth; fail still works (#167)', async () => {
  const workspace = await testDirectory('release-rejections-'), store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  const packet = await store.claim('agent', map.id);
  const messages = [];
  for (let i = 0; i < 10; i++) await assert.rejects(store.deliver(map.id, packet.jobId, packet.claimKey, { summary: '' }), error => { messages.push(error.message); return error.code === 'invalid-result'; });
  assert.doesNotMatch(messages[1], /in a row/); assert.match(messages[2], /refusal 3 in a row/); assert.match(messages[9], /refusal 10 in a row/);
  await assert.rejects(store.deliver(map.id, packet.jobId, packet.claimKey, valid), error => error.code === 'too-many-rejections' && error.status === 429 && /Run fail/.test(error.message));
  const kept = await store.get(map.id);
  assert.equal(kept.jobs[0].status, 'running', 'the job is neither failed nor re-queued');
  assert.equal((await store.fail(map.id, packet.jobId, packet.claimKey, 'Could not meet the rules.')).jobs[0].status, 'failed');
  // A valid result resets the count.
  const other = await store.create({ title: 'Second', idea: 'Another idea.' });
  const second = await store.claim('agent', other.id);
  for (let i = 0; i < 2; i++) await assert.rejects(store.deliver(other.id, second.jobId, second.claimKey, { summary: '' }));
  await store.deliver(other.id, second.jobId, second.claimKey, valid);
  assert.equal(store.rejections.has(second.jobId), false);
});

test('the inspector and doctor show which worker has claimed a running job, and for how long', async () => {
  const at = Date.parse('2026-01-02T03:00:00.000Z');
  const running = minutes => ({ status: 'running', worker: '<b>codex</b>', startedAt: new Date(at - minutes * 60000).toISOString() });
  assert.equal(claimedWords(running(0), { esc, at }), 'Claimed by &#60;b&#62;codex&#60;/b&#62; for less than a minute.');
  assert.match(claimedWords(running(1), { esc, at }), /for 1 minute\.$/);
  assert.match(claimedWords(running(90), { esc, at }), /for 90 minutes\.$/);
  assert.match(claimedWords(running(300), { esc, at }), /for 5 hours\.$/);
  assert.match(claimedWords(running(4 * 1440), { esc, at }), /for 4 days\.$/);
  assert.equal(claimedWords({ status: 'queued' }, { esc, at }), '');
  assert.match(waitingWords({ ...running(5), startedAt: new Date(Date.now() - 5 * 60000).toISOString() }, true, 'researching this question', esc), /^Your agent is researching this question\. Claimed by .+ for 5 minutes\.$/);

  const workspace = await testDirectory('release-doctor-'), store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  const packet = await store.claim('claude-code', map.id);
  const diagnosis = await diagnose({ workspace });
  assert.deepEqual(diagnosis.claimedJobs, [{ mapId: map.id, jobId: packet.jobId, worker: 'claude-code', claimedMinutes: 0 }]);
  const check = diagnosis.checks.find(item => item.name === 'claimed-jobs');
  assert.equal(check.status, 'info'); assert.match(check.message, /by claude-code for 0 minutes.*Stop or Retry/);
  assert.ok(checkNames.has('claimed-jobs'), 'the support report knows the check');
  await store.fail(map.id, packet.jobId, packet.claimKey, 'Stopped.');
  assert.equal((await diagnose({ workspace })).claimedJobs, undefined, 'nothing is listed once no job is running');
});

test('cli release returns the job and deletes its claim file; next prunes claim files older than a week', async () => {
  const workspace = await testDirectory('release-cli-');
  const app = await startServer({ workspace, port: 0 });
  const cli = async args => JSON.parse((await exec(process.execPath, [cliPath, ...args, '--workspace', workspace])).stdout);
  try {
    await app.store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
    const claims = path.join(workspace, '.explore', 'claims');
    await mkdir(claims, { recursive: true });
    const old = path.join(claims, 'job-00000001.json'), recent = path.join(claims, 'job-00000002.json');
    for (const file of [old, recent]) await writeFile(file, '{}');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await utimes(old, eightDaysAgo, eightDaysAgo);
    const job = await cli(['next', '--wait', '0', '--worker', 'test']);
    await assert.rejects(access(old), 'a claim file left for over a week is removed');
    await access(recent);
    const claim = JSON.parse(await readFile(path.join(claims, `${job.jobId}.json`), 'utf8'));
    assert.equal(claim.jobId, job.jobId);
    const released = await cli(['release', '--job', job.jobId]);
    assert.equal(released.saved, true); assert.equal(released.job, 'queued');
    await assert.rejects(access(path.join(claims, `${job.jobId}.json`)), 'a confirmed release deletes its claim file');
    const again = await cli(['next', '--wait', '0', '--worker', 'test']);
    assert.equal(again.jobId, job.jobId, 'the next claim takes the released job');
    assert.match((await exec(process.execPath, [cliPath, 'help', 'release'])).stdout, /^release --job ID/);
  } finally { await app.close(); }
});
