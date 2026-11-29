import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';

// Claim keys never reach a shared map file: only their hash does (H8, #37).
async function fixture() {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'claims-'));
  const store = new Store(path.join(dir, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  return { store, map };
}
const sha256 = value => createHash('sha256').update(value).digest('hex');
const result = { summary: 'Offline first.', body: 'Illustrative fixture.' };

test('a claim stores only the hash of its key, and the key still delivers the result', async () => {
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  assert.match(packet.claimKey, /^[0-9a-f-]{36}$/);
  let raw = await readFile(store.file(map.id), 'utf8');
  assert.doesNotMatch(raw, new RegExp(packet.claimKey));
  assert.equal(JSON.parse(raw).jobs[0].claimHash, sha256(packet.claimKey));
  await assert.rejects(store.complete(map.id, packet.jobId, 'not-the-key', result), error => error.status === 409);
  await store.complete(map.id, packet.jobId, packet.claimKey, result);
  raw = await readFile(store.file(map.id), 'utf8');
  assert.doesNotMatch(raw, /claimKey/);
  assert.equal(JSON.parse(raw).nodes[0].summary, 'Offline first.');
});

test('retrying a delivered result is idempotent, even from a new Store', async () => {
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  const first = await store.complete(map.id, packet.jobId, packet.claimKey, { ...result, suggestions: [{ title: 'Sync', body: 'Later.' }] });
  const again = await new Store(store.directory).complete(map.id, packet.jobId, packet.claimKey, { ...result, suggestions: [{ title: 'Sync', body: 'Later.' }] });
  assert.equal(again.revision, first.revision);
  assert.equal(again.nodes.length, 2);
});

// AGENT-3: a completed job says so when it gets a different result, instead of replying as if it were saved.
test('a completed job repeats its reply for the same result and refuses a different one', async () => {
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  const a = { ...result, questions: ['Offline for days?'] }, b = { ...result, questions: ['One?', 'Two?', 'Three?', 'Four?'] };
  const first = await store.deliver(map.id, packet.jobId, packet.claimKey, a);
  assert.equal(first.repeat, undefined);
  const fileBefore = await readFile(store.file(map.id), 'utf8');
  assert.equal(JSON.parse(fileBefore).jobs[0].resultSha256, sha256(JSON.stringify({ body: result.body, questions: a.questions, summary: result.summary })), 'the raw result, keys sorted');
  // The same result with its keys in another order is the same result.
  const repeated = await new Store(store.directory).deliver(map.id, packet.jobId, packet.claimKey, { questions: a.questions, body: a.body, summary: a.summary });
  assert.equal(repeated.repeat, true); assert.equal(repeated.map.revision, first.map.revision); assert.deepEqual(repeated.warnings, first.warnings);
  await assert.rejects(store.deliver(map.id, packet.jobId, packet.claimKey, b), error => error.status === 409 && error.code === 'already-completed'
    && /already completed with a different result; this one was not saved\. The saved result stays; for new scope, propose a child\.$/.test(error.message));
  assert.equal(await readFile(store.file(map.id), 'utf8'), fileBefore, 'nothing saved');
  const after = await store.get(map.id);
  assert.equal(after.revision, first.map.revision); assert.deepEqual(after.nodes[0].questions.map(q => q.text), a.questions);
  // A claim that does not hold is still refused first.
  await assert.rejects(store.deliver(map.id, packet.jobId, 'not-the-key', b), error => error.status === 409 && error.code !== 'already-completed');
});

test('a job completed before results were hashed keeps the old reply to any retry', async () => {
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  await store.complete(map.id, packet.jobId, packet.claimKey, result);
  const file = store.file(map.id), legacy = JSON.parse(await readFile(file, 'utf8'));
  delete legacy.jobs[0].resultSha256; await writeFile(file, JSON.stringify(legacy, null, 2) + '\n');
  const reply = await new Store(store.directory).deliver(map.id, packet.jobId, packet.claimKey, { summary: 'Other.', body: 'Other.' });
  assert.equal(reply.repeat, undefined); assert.equal(reply.map.revision, legacy.revision);
});

test('a failure needs the key too', async () => {
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  await assert.rejects(store.fail(map.id, packet.jobId, 'not-the-key', 'No.'), error => error.status === 409);
  const saved = await store.fail(map.id, packet.jobId, packet.claimKey, 'Could not finish.');
  assert.equal(saved.jobs[0].status, 'failed');
});

test('a legacy map keeps its key until its next save, and a running legacy job can still deliver', async () => {
  const { store, map } = await fixture();
  const file = store.file(map.id), legacy = JSON.parse(await readFile(file, 'utf8'));
  Object.assign(legacy.jobs[0], { status: 'running', worker: 'agent', claimKey: 'legacy-key', startedAt: legacy.updatedAt });
  legacy.nodes[0].status = 'running';
  await writeFile(file, JSON.stringify(legacy, null, 2) + '\n');
  const before = await readFile(file, 'utf8');
  const fresh = new Store(store.directory);
  await fresh.get(map.id); await fresh.list();
  assert.equal(await readFile(file, 'utf8'), before, 'reading changes nothing');
  await fresh.action(map.id, { type: 'suggest', nodeId: map.rootId, title: 'Sync', body: 'Later.', expectedRevision: legacy.revision });
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.jobs[0].claimKey, undefined);
  assert.equal(saved.jobs[0].claimHash, sha256('legacy-key'));
  const done = await fresh.complete(map.id, saved.jobs[0].id, 'legacy-key', result);
  assert.equal(done.jobs[0].status, 'completed');
});

// AGENT-7: one code per cause, the same for result, result --check and fail; a wrong key never reveals the job's state.
test('a claim that cannot deliver says why, with one code per cause, for result, check and fail', async () => {
  const refusals = async (store, mapId, jobId, key) => {
    const codes = [];
    for (const call of [() => store.deliver(mapId, jobId, key, result), () => store.checkResult(mapId, jobId, key, result), () => store.fail(mapId, jobId, key, 'Stopped.')]) {
      codes.push(await call().then(() => 'saved', error => error.code));
    }
    return codes;
  };
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  assert.deepEqual(await refusals(store, map.id, 'job-00000000', packet.claimKey), ['job-unknown', 'job-unknown', 'job-unknown']);
  assert.deepEqual(await refusals(store, map.id, packet.jobId, 'not-the-key'), ['claim-mismatch', 'claim-mismatch', 'claim-mismatch']);
  const current = await store.get(map.id);
  await store.action(map.id, { type: 'cancel', nodeId: map.rootId, expectedRevision: current.revision });
  assert.deepEqual(await refusals(store, map.id, packet.jobId, packet.claimKey), ['job-cancelled', 'job-cancelled', 'job-cancelled']);
  assert.deepEqual(await refusals(store, map.id, packet.jobId, 'not-the-key'), ['claim-mismatch', 'claim-mismatch', 'claim-mismatch'], 'a wrong key never learns the state');

  const other = await fixture();
  const failing = await other.store.claim('agent', other.map.id);
  await other.store.fail(other.map.id, failing.jobId, failing.claimKey, 'Could not finish.');
  assert.deepEqual(await refusals(other.store, other.map.id, failing.jobId, failing.claimKey), ['job-failed', 'job-failed', 'job-failed']);

  const third = await fixture();
  const stopped = await third.store.claim('agent', third.map.id);
  const restored = await third.store.get(third.map.id);
  third.store.deactivateOpenWork(restored, { at: new Date().toISOString(), error: 'Interrupted by restoring an earlier version.' });
  await third.store.save(restored);
  const [delivered, checked, failed] = await refusals(third.store, third.map.id, stopped.jobId, stopped.claimKey);
  assert.deepEqual([delivered, checked, failed], ['job-interrupted', 'job-interrupted', 'job-interrupted']);
});

// AGENT-8 (#273): a server restart no longer throws away research the agent finished, unless something changed.
test('a job interrupted by a server restart still delivers while nothing it read has changed', async () => {
  const { store, map } = await fixture();
  const packet = await store.claim('agent', map.id);
  const restarted = new Store(store.directory); await restarted.recover();
  let after = await restarted.get(map.id);
  assert.equal(after.jobs[0].status, 'interrupted'); assert.equal(after.nodes[0].status, 'interrupted');
  assert.deepEqual((await restarted.checkResult(map.id, packet.jobId, packet.claimKey, result)).ok, true);
  const { map: saved } = await restarted.deliver(map.id, packet.jobId, packet.claimKey, { ...result, questions: ['Offline for days?'] });
  assert.equal(saved.jobs[0].status, 'completed'); assert.equal(saved.jobs[0].stale, false); assert.equal(saved.jobs[0].interruptedBy, undefined);
  assert.equal(saved.nodes[0].status, 'awaiting-answer'); assert.equal(saved.nodes[0].summary, 'Offline first.');
  assert.equal((await restarted.deliver(map.id, packet.jobId, packet.claimKey, { ...result, questions: ['Offline for days?'] })).repeat, true, 'and repeats like any result');
});

test('after a restart, a changed premise or the user\'s Retry refuses the old claim and saves nothing', async () => {
  const revised = await fixture();
  const first = await revised.store.claim('agent', revised.map.id);
  let store = new Store(revised.store.directory); await store.recover();
  const current = await store.get(revised.map.id);
  await store.action(revised.map.id, { type: 'revise', nodeId: revised.map.rootId, body: 'Shared notes must work offline for a week.', expectedRevision: current.revision });
  const before = await readFile(store.file(revised.map.id), 'utf8');
  await assert.rejects(store.deliver(revised.map.id, first.jobId, first.claimKey, result), error => error.code === 'job-interrupted');
  assert.equal(await readFile(store.file(revised.map.id), 'utf8'), before, 'nothing saved');

  const retried = await fixture();
  const second = await retried.store.claim('agent', retried.map.id);
  store = new Store(retried.store.directory); await store.recover();
  const interrupted = await store.get(retried.map.id);
  await store.action(retried.map.id, { type: 'activate', nodeId: retried.map.rootId, expectedRevision: interrupted.revision });
  await assert.rejects(store.deliver(retried.map.id, second.jobId, second.claimKey, result), error => error.code === 'claim-mismatch', 'Retry clears the old claim');
  const queued = await store.get(retried.map.id);
  assert.equal(queued.jobs.find(j => j.id === second.jobId).claimHash, undefined);
  assert.equal(queued.jobs.filter(j => j.status === 'queued').length, 1, 'the Retry stays queued');
});

