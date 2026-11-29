import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { createRegistry } from '../skills/explore/scripts/job-types.mjs';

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
    && /already completed with a different result; this one was not saved\. A finished branch keeps its findings/.test(error.message));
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

test('a typed job refuses a different result the same way, without the branch hint', async () => {
  const registry = createRegistry({
    jobTypes: { 'test-helper': { label: 'Test helper', target: 'node', packet: ({ node }) => ({ node: { id: node.id }, instruction: 'Return a note.' }), validate: value => ({ note: String(value.note) }) } },
    actions: { 'request-helper': { target: 'node', apply: ({ map, node, store }) => { store.enqueueJob(map, { type: 'test-helper', nodeId: node.id, reason: 'User asked.' }); } } },
  });
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'claims-')), 'ideas'), { registry });
  let map = await store.create({ title: 'Typed', idea: 'Typed work.' });
  const investigation = await store.claim('agent', map.id);
  map = await store.complete(map.id, investigation.jobId, investigation.claimKey, { ...result, questions: ['Next?'] });
  map = await store.action(map.id, { type: 'request-helper', nodeId: map.rootId, expectedRevision: map.revision });
  const packet = await store.claim('agent', map.id);
  const first = await store.deliver(map.id, packet.jobId, packet.claimKey, { note: 'A.' });
  assert.equal((await store.deliver(map.id, packet.jobId, packet.claimKey, { note: 'A.' })).repeat, true);
  await assert.rejects(store.deliver(map.id, packet.jobId, packet.claimKey, { note: 'B.' }), error => error.code === 'already-completed' && /not saved\.$/.test(error.message));
  assert.equal((await store.get(map.id)).revision, first.map.revision);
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

