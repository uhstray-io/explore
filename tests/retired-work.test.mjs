import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { retireRemovedWork } from '../skills/explore/scripts/retired-work.mjs';
import { createRegistry } from '../skills/explore/scripts/job-types.mjs';
import { earlierExplanationHtml, questionMenuHtml } from '../skills/explore/assets/workspace-view.js';
import { testRoot } from './helpers/temp.mjs';

const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
// Work kinds this Explore no longer offers, in maps saved by an earlier one. Illustrative fixtures under
// .test-output, never ideas/.
async function oldMap(jobs) {
  const root = testRoot; await mkdir(root, { recursive: true });
  const directory = path.join(await mkdtemp(path.join(root, 'retired-')), 'ideas');
  const store = new Store(directory);
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const claim = await store.claim('agent');
  const saved = await store.complete(map.id, claim.jobId, claim.claimKey, { summary: 'Depends on the team.', body: 'Who edits matters.', questions: ['Who edits the notes?'] });
  const nodeId = saved.rootId, questionId = saved.nodes[0].questions[0].id;
  const raw = JSON.parse(await readFile(store.file(map.id), 'utf8'));
  raw.jobs.push(...jobs({ nodeId, questionId }));
  await writeFile(store.file(map.id), JSON.stringify(raw, null, 2));
  return { directory, mapId: map.id, nodeId, questionId, file: store.file(map.id) };
}
const draft = 'me and maybe my  partner , we both edits notes notes in the field';

test('an old map opens with its Tidy my wording requests stopped and its drafts gone (#363)', async () => {
  const { directory, mapId, nodeId, questionId, file } = await oldMap(({ nodeId, questionId }) => [
    { id: 'job-0000aa01', type: 'clean-answer', nodeId, subjectId: questionId, status: 'queued', reason: 'Tidy.', input: { text: draft }, transient: true, createdAt: '2026-11-01T00:00:00.000Z' },
    { id: 'job-0000aa02', type: 'clean-answer', nodeId, subjectId: questionId, status: 'completed', reason: 'Tidy.', input: { text: draft }, result: { text: 'My partner and I edit notes.' }, transient: true, createdAt: '2026-11-01T00:00:00.000Z', finishedAt: '2026-11-01T00:01:00.000Z' },
  ]);
  const store = new Store(directory);
  const read = await store.get(mapId);
  const [queued, done] = read.jobs.filter(job => job.type === 'clean-answer');
  assert.equal(queued.status, 'cancelled'); assert.equal(done.status, 'completed', 'finished work keeps its status');
  for (const job of [queued, done]) { assert.equal(job.input, undefined); assert.equal(job.result, undefined); assert.equal(job.transient, undefined); }
  assert.equal(store.runnableQueued(read).length, 0, 'nothing waits for an agent');
  await store.recover(); // Start-up saves the cleanup, so the draft leaves map.json at once.
  const onDisk = await readFile(file, 'utf8');
  assert.doesNotMatch(onDisk, /we both edits|My partner and I/); assert.match(onDisk, /"cancelled"/);
  await assert.rejects(store.action(mapId, { expectedRevision: (await store.get(mapId)).revision, nodeId, type: 'clean-answer', questionId, text: draft }), error => error.status === 400, 'the action is gone');
});

test('an old map keeps its finished explanations read-only and stops the queued ones (#364)', async () => {
  const { directory, mapId, nodeId, questionId } = await oldMap(({ nodeId, questionId }) => [
    { id: 'job-0000bb01', type: 'question-help', nodeId, subjectId: questionId, status: 'completed', reason: 'Explain.', input: { question: 'Who edits the notes?' }, result: { help: 'It asks <who> writes.' }, createdAt: '2026-11-01T00:00:00.000Z', finishedAt: '2026-11-01T00:01:00.000Z' },
    { id: 'job-0000bb02', type: 'question-help', nodeId, subjectId: questionId, status: 'queued', reason: 'Explain.', input: { question: 'Who edits the notes?' }, createdAt: '2026-11-02T00:00:00.000Z' },
  ]);
  const store = new Store(directory);
  const view = store.view(await store.get(mapId));
  const [done, queued] = view.jobs.filter(job => job.type === 'question-help');
  assert.equal(queued.status, 'cancelled'); assert.equal(store.runnableQueued(await store.get(mapId)).length, 0);
  assert.equal(done.status, 'completed'); assert.equal(done.result.help, 'It asks <who> writes.', 'the explanation is kept');
  const html = earlierExplanationHtml({ question: { id: questionId }, jobs: view.jobs, seen: new Set(), esc });
  assert.match(html, /<details class="question-help" data-help="job-0000bb01"[^>]* open><summary>Help from your agent, not an answer · [^<]+<\/summary><p class="question-help-text">It asks &lt;who&gt; writes\.<\/p><\/details>/);
  assert.doesNotMatch(html, /Ask again|data-reuse-again/, 'read-only: nothing asks for more');
  assert.equal(earlierExplanationHtml({ question: { id: questionId }, jobs: [{ ...done, stale: true }], seen: new Set(), esc }), '', 'stale help is not shown as current');
  assert.equal(earlierExplanationHtml({ question: { id: 'q-other' }, jobs: view.jobs, seen: new Set(), esc }), '');
  await assert.rejects(store.action(mapId, { expectedRevision: (await store.get(mapId)).revision, nodeId, type: 'request-help', questionId }), error => error.status === 400, 'the action is gone');
  assert.ok(!questionMenuHtml({ id: questionId }, { nodeId, kind: 'open', esc }).includes('Explain this question'), 'the menu no longer offers it');
});

test('retiring work changes nothing in a map without it, and says whether it changed one', () => {
  const map = { jobs: [{ id: 'job-1', type: 'question-research', status: 'queued', input: { question: 'Q' } }] };
  const before = structuredClone(map);
  assert.equal(retireRemovedWork(map), false); assert.deepEqual(map, before);
  const old = { jobs: [{ id: 'job-2', type: 'clean-answer', status: 'running', input: { text: 'x' } }] };
  assert.equal(retireRemovedWork(old, 'at'), true);
  assert.deepEqual(old.jobs[0], { id: 'job-2', type: 'clean-answer', status: 'cancelled', finishedAt: 'at', error: 'Explore no longer offers this kind of work.' });
  assert.equal(retireRemovedWork(old), false, 'a second pass finds nothing');
  assert.equal(retireRemovedWork({}), false);
});

test('no registry may reuse a removed job type name', () => {
  const definition = { label: 'Again', target: 'node', packet: () => ({}), validate: result => result };
  for (const type of ['clean-answer', 'question-help']) assert.throws(() => createRegistry({ jobTypes: { [type]: definition } }), /may not be reused/);
});
