import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store } from '../skills/explore/scripts/store.mjs';
import { checkAgainstMap, QUESTIONS_PER_RESULT } from '../skills/explore/scripts/result-checks.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { testRoot } from './helpers/temp.mjs';

// Result checks (K3, #51). Illustrative fixtures under .test-output, never ideas/.
const exec = promisify(execFile);
const codes = list => list.map(finding => `${finding.code} ${finding.field}`);
const node = (id, title, extra = {}) => ({ id, title, parentId: null, questions: [], ...extra });
const map = { nodes: [
  node('node-root', 'Field notebook', { questions: [
    { id: 'q-1', text: 'Who edits the notes?', answer: 'Only me.' },
    { id: 'q-2', text: 'How long are trips?', answer: 'A week.', supersededAt: '2026-11-01T00:00:00Z' },
    { id: 'q-3', text: 'Which phones?', answer: null },
    { id: 'q-4', text: 'Which colour?', answer: null, dismissedAt: '2026-11-02T00:00:00Z' },
  ] }),
  node('node-sync', 'Sync over mesh radio', { parentId: 'node-root' }),
  node('node-other', 'Battery life', { parentId: 'node-sync' }),
] };
const root = map.nodes[0];
const result = extra => ({ summary: 's', body: 'b', questions: [], suggestions: [], sources: [], links: [], ...extra });
const q = text => ({ text });

test('re-asking an answered question or repeating one within a result is an error', () => {
  assert.deepEqual(codes(checkAgainstMap(result({ questions: [q('who edits the notes')] }), map, root).errors), ['answered-question questions[0]']);
  assert.deepEqual(codes(checkAgainstMap(result({ questions: [q('Which colour')] }), map, root).errors), ['dismissed-question questions[0]'], 'dismissed on this idea');
  const elsewhere = checkAgainstMap(result({ questions: [q('Which colour?')] }), map, map.nodes[1]);
  assert.deepEqual([codes(elsewhere.errors), codes(elsewhere.warnings)], [[], ['dismissed-elsewhere questions[0]']], 'dismissed on another idea only warns');
  assert.deepEqual(codes(checkAgainstMap(result({ questions: [q('Which phones?'), q('which  phones')] }), map, root).errors), ['duplicate-question questions[1]']);
  assert.deepEqual(codes(checkAgainstMap(result({ suggestions: [{ title: 'Offline maps' }, { title: 'Offline maps.' }] }), map, root).errors), ['duplicate-suggestion suggestions[1]']);
  const { message } = checkAgainstMap(result({ questions: [q(`Who edits the notes?${' '.repeat(3)}`)] }), map, root).errors[0];
  assert.match(message, /already answered/); assert.match(message, /Who edits the notes\?/);
  assert.ok(checkAgainstMap(result({ questions: [q('x'.repeat(400))] }), { nodes: [node('n', 't', { questions: [{ text: 'x'.repeat(400), answer: 'y' }] })] }, map.nodes[0]).errors[0].message.length < 250, 'messages quote at most 120 characters');
});

test('re-asking a superseded question, a compound question, an existing branch and a weak note are warnings', () => {
  const warnings = checkAgainstMap(result({
    questions: [q('How long are trips?'), q('Which database, and how should we deploy it?'), q('For the first workshop, which matters more: reaching many neighbors or keeping preparation under one evening? A third priority is welcome.')],
    suggestions: [{ title: 'Battery life' }, { title: 'sync over mesh radio' }],
    sources: [{ title: 'Mesh radio guide', url: 'https://example.org/mesh', note: 'Mesh radio guide' }, { title: 'Field report', url: 'https://example.org/report', note: 'Too short.' }, { title: 'Study', url: 'https://example.org/s', note: 'Teams lost a day of edits when two devices synced late.' }],
  }), map, root).warnings;
  assert.deepEqual(codes(warnings), ['superseded-question questions[0]', 'compound-question questions[1]', 'existing-branch suggestions[0]', 'existing-branch suggestions[1]', 'weak-source-note sources[0]', 'weak-source-note sources[1]']);
  assert.match(warnings[1].message, /may ask two things/);
  assert.match(warnings[3].message, /skipped/, 'a match under the same parent is reported as skipped');
  assert.deepEqual(codes(checkAgainstMap(result({ questions: [q('What sizes, what colours?')] }), map, root).warnings), [], 'one question mark and no joined clauses');
  assert.deepEqual(codes(checkAgainstMap(result({ questions: [q('Is it rugged? Is it cheap?')] }), map, root).warnings), ['compound-question questions[0]']);
});

test('more than three questions in one result is a warning naming the fourth, never an error', () => {
  const asks = n => ['Which phones?', 'Who pays for the radios?', 'Where do trips start?', 'When is the first trip?', 'Which language?'].slice(0, n).map(q);
  assert.equal(QUESTIONS_PER_RESULT, 3, 'references/exploration.md: ask at most three in one result');
  const three = checkAgainstMap(result({ questions: asks(3) }), map, root);
  assert.deepEqual([codes(three.errors), codes(three.warnings)], [[], []]);
  const four = checkAgainstMap(result({ questions: asks(4) }), map, root);
  assert.deepEqual([codes(four.errors), codes(four.warnings)], [[], ['many-questions questions[3]']]);
  assert.match(four.warnings[0].message, /asks 4 questions/); assert.match(four.warnings[0].message, /at most 3 questions in one result; the user answers them one at a time/);
  assert.deepEqual(codes(checkAgainstMap(result({ questions: asks(5) }), map, root).warnings), ['many-questions questions[3]'], 'one warning per result');
});

async function running(questions = ['Who edits the notes?']) {
  const dir = testRoot; await mkdir(dir, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(dir, 'checks-')), 'ideas'));
  const created = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  let job = await store.claim('agent');
  let saved = await store.complete(created.id, job.jobId, job.claimKey, { summary: 'First pass.', body: 'Sync matters.', questions });
  saved = await store.action(created.id, { expectedRevision: saved.revision, nodeId: created.rootId, type: 'answer', questionId: saved.nodes[0].questions[0].id, answer: 'Only me.' });
  job = await store.claim('agent');
  return { store, mapId: created.id, rootId: created.rootId, job };
}

test('a rejected result changes nothing and the same claim can deliver a corrected one', async () => {
  const { store, mapId, job } = await running();
  const before = await store.get(mapId);
  await assert.rejects(store.complete(mapId, job.jobId, job.claimKey, { summary: 'Again.', body: 'b', questions: ['Who edits the notes?'] }),
    error => error.status === 400 && error.code === 'result-checks' && error.errors[0].code === 'answered-question');
  const after = await store.get(mapId);
  assert.equal(after.revision, before.revision); assert.equal(after.jobs.find(j => j.id === job.jobId).status, 'running');
  const saved = await store.complete(mapId, job.jobId, job.claimKey, { summary: 'Done.', body: 'b', suggestions: [{ title: 'Field notebook', body: 'Same title as the root.' }],
    sources: [{ title: 'Guide', url: 'https://example.org/guide', note: 'Guide' }] });
  const done = saved.jobs.find(j => j.id === job.jobId);
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.resultWarnings, [{ code: 'existing-branch', field: 'suggestions[0]' }, { code: 'weak-source-note', field: 'sources[0]' }], 'codes only, no text');
});

test('a result with an unknown top-level field is rejected, naming the field and the likely intended one', async () => {
  const { store, mapId, job } = await running();
  const before = await store.get(mapId);
  await assert.rejects(store.complete(mapId, job.jobId, job.claimKey, { summary: 'Done.', body: 'b', suggestion: [{ title: 'Typo field', body: 'Would be lost.' }] }),
    error => error.status === 400 && /`suggestion`/.test(error.message) && /did you mean `suggestions`\?/.test(error.message) && /Nothing was saved/.test(error.message));
  const unknown = await store.checkResult(mapId, job.jobId, job.claimKey, { summary: 'x', body: 'b', question: ['Lost?'], source: [], notes: 'x' });
  assert.equal(unknown.ok, false); assert.deepEqual(unknown.errors.map(e => [e.code, e.field]), [['invalid-field', 'result']]);
  assert.match(unknown.errors[0].message, /Unknown fields `question` \(did you mean `questions`\?\), `source` \(did you mean `sources`\?\), `notes`\./,
    'every unknown field is named; one with no close match gets no guess');
  const after = await store.get(mapId);
  assert.equal(after.revision, before.revision); assert.equal(after.jobs.find(j => j.id === job.jobId).status, 'running', 'the claim stays valid');
  const saved = await store.complete(mapId, job.jobId, job.claimKey, { summary: 'Done.', body: 'b', suggestions: [{ title: 'Typo field', body: 'Kept.' }], execution: { delegated: false, model: 'm' } });
  assert.equal(saved.jobs.find(j => j.id === job.jobId).status, 'completed', 'a corrected result with execution is accepted');
});

test('a suggestion matching an existing child is skipped and reported, never duplicated', async () => {
  const { store, mapId, rootId, job } = await running();
  await store.action(mapId, { expectedRevision: (await store.get(mapId)).revision, nodeId: rootId, type: 'suggest', title: 'Offline maps', body: 'x' });
  const delivery = { summary: 'Done.', body: 'b', suggestions: [{ title: 'offline maps.', body: 'Again.' }] };
  const { warnings, map } = await store.deliver(mapId, job.jobId, job.claimKey, delivery);
  assert.equal(map.nodes.filter(n => n.title.toLowerCase().startsWith('offline maps')).length, 1);
  assert.deepEqual(codes(warnings), ['existing-branch suggestions[0]']);
  // A retried delivery (say, after a lost response) repeats the saved warning codes and changes nothing.
  const retry = await store.deliver(mapId, job.jobId, job.claimKey, delivery);
  assert.deepEqual(retry.warnings, [{ code: 'existing-branch', field: 'suggestions[0]' }]); assert.equal(retry.map.revision, map.revision);
});

test('checking a result reports errors and warnings without saving or touching the job', async () => {
  const { store, mapId, job } = await running();
  const before = await store.get(mapId);
  assert.deepEqual(codes((await store.checkResult(mapId, job.jobId, job.claimKey, { summary: 'x', body: 'b', questions: ['Who edits the notes?'] })).errors), ['answered-question questions[0]']);
  const malformed = await store.checkResult(mapId, job.jobId, job.claimKey, { body: 'No summary.' });
  assert.equal(malformed.ok, false, 'malformed is listed, not thrown (AGENT-4)'); assert.deepEqual(malformed.errors.map(e => e.field), ['summary']); assert.match(malformed.errors[0].message, /Summary is required/);
  await assert.rejects(store.complete(mapId, job.jobId, job.claimKey, { body: 'No summary.' }), error => error.status === 400 && /Summary is required/.test(error.message), 'and refused on delivery');
  const fine = await store.checkResult(mapId, job.jobId, job.claimKey, { summary: 'x', body: 'b' });
  assert.deepEqual(fine, { ok: true, errors: [], warnings: [] });
  const four = await store.checkResult(mapId, job.jobId, job.claimKey, { summary: 'x', body: 'b', questions: ['Which phones?', 'Who pays for the radios?', 'Where do trips start?', 'When is the first trip?'] });
  assert.deepEqual([four.ok, codes(four.warnings)], [true, ['many-questions questions[3]']], 'four questions pass with a warning');
  const after = await store.get(mapId);
  assert.equal(after.revision, before.revision); assert.deepEqual(after.jobs.find(j => j.id === job.jobId), before.jobs.find(j => j.id === job.jobId));
  await assert.rejects(store.checkResult(mapId, job.jobId, 'wrong-key', { summary: 'x', body: 'b' }), error => error.status === 409);
});

test('a question may carry a gloss of at most 300 characters, kept on the question as asked (#364)', async () => {
  const { store, mapId, job } = await running();
  const ask = gloss => ({ summary: 'x', body: 'b', questions: [{ text: 'Do you need CRDT merging?', gloss }] });
  assert.deepEqual(await store.checkResult(mapId, job.jobId, job.claimKey, ask('g'.repeat(300))), { ok: true, errors: [], warnings: [] });
  for (const [gloss, message] of [['g'.repeat(301), /gloss must be at most 300 characters/], ['  ', /gloss must be text/]]) {
    const { ok, errors } = await store.checkResult(mapId, job.jobId, job.claimKey, ask(gloss));
    assert.equal(ok, false); assert.equal(errors[0].field, 'questions[0].gloss'); assert.match(errors[0].message, message);
  }
  const gloss = 'A CRDT lets two phones edit the same note offline and merge later without conflicts, like two people typing in one shared document.';
  const saved = await store.complete(mapId, job.jobId, job.claimKey, ask(`  ${gloss} `));
  assert.equal(saved.nodes[0].questions.at(-1).gloss, gloss);
});

test('the CLI checks with --check, prints warnings on delivery and exits non-zero on rejection', async () => {
  const dir = testRoot; await mkdir(dir, { recursive: true });
  const workspace = await mkdtemp(path.join(dir, 'checks-cli-'));
  const app = await startServer({ workspace, port: 0 });
  const run = args => exec(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), ...args, '--workspace', workspace]);
  const cli = async args => JSON.parse((await run(args)).stdout);
  try {
    const idea = path.join(workspace, 'idea.json'); await writeFile(idea, JSON.stringify({ title: 'Field notebook', idea: 'Notes that work offline.' }));
    const created = await cli(['create', '--file', idea]);
    let job = await cli(['next', '--worker', 'test']);
    const file = path.join(workspace, 'result.json');
    await writeFile(file, JSON.stringify({ summary: 'First.', body: 'b', questions: ['Who edits the notes?'] }));
    await cli(['result', '--job', job.jobId, '--file', file]);
    const map = await app.store.get(created.mapId);
    await app.store.action(created.mapId, { expectedRevision: map.revision, nodeId: created.rootId, type: 'answer', questionId: map.nodes[0].questions[0].id, answer: 'Only me.' });
    job = await cli(['next', '--worker', 'test']);
    await writeFile(file, JSON.stringify({ summary: 'Done.', body: 'b', suggestion: [{ title: 'Typo field', body: 'Would be lost.' }] }));
    const unknownField = await run(['result', '--job', job.jobId, '--file', file, '--check']).then(() => null, error => error);
    assert.equal(unknownField?.code, 1, 'an unknown field fails the check');
    const listed = JSON.parse(unknownField.stdout); assert.equal(listed.ok, false); assert.match(listed.errors[0].message, /`suggestion` \(did you mean `suggestions`\?\)/);
    // Every structural problem at once, each with its field (AGENT-4), on stdout as { ok, errors, warnings }.
    await writeFile(file, JSON.stringify({ summary: 'x', body: 'y', questions: [{ text: 'Budget?', importance: 'high' }], sources: [{ title: 'Guide', url: 'https://example.org/guide', note: 'The guide says budgets are fixed.', stance: 'agrees' }], topicProfile: 'cooking' }));
    const three = await run(['result', '--job', job.jobId, '--file', file, '--check']).then(() => null, error => error);
    assert.equal(three?.code, 1); const all = JSON.parse(three.stdout);
    assert.deepEqual([all.ok, all.errors.map(e => [e.code, e.field]), all.warnings], [false, [['invalid-field', 'questions[0].why'], ['invalid-field', 'sources[0].stance'], ['invalid-field', 'topicProfile']], []]);
    const refused = await run(['result', '--job', job.jobId, '--file', file]).then(() => null, error => error);
    assert.equal(refused?.code, 1, 'delivery refuses the same three');
    const reply = JSON.parse(refused.stderr); // One JSON error object, with main's errors list passed through (AGENT-5).
    assert.equal(reply.code, 'invalid-result'); assert.match(reply.next, /Fix the listed fields/);
    assert.deepEqual(reply.errors.map(e => [e.code, e.field]), [['invalid-field', 'questions[0].why'], ['invalid-field', 'sources[0].stance'], ['invalid-field', 'topicProfile']]);
    assert.equal((await app.store.get(created.mapId)).jobs.find(j => j.id === job.jobId).status, 'running', 'nothing saved; the claim stays valid');
    await writeFile(file, JSON.stringify({ summary: 'Again.', body: 'b', questions: ['Who edits the notes?'] }));
    const failedCheck = await run(['result', '--job', job.jobId, '--file', file, '--check']).then(() => null, error => error);
    assert.ok(failedCheck, 'a failed check exits non-zero'); const checked = JSON.parse(failedCheck.stdout);
    assert.equal(checked.ok, false); assert.equal(checked.errors[0].code, 'answered-question');
    const rejected = await run(['result', '--job', job.jobId, '--file', file]).then(() => null, error => error);
    assert.ok(rejected, 'exits non-zero'); assert.match(rejected.stderr, /answered-question/); assert.match(rejected.stderr, /questions\[0\]/);
    const claimFile = path.join(workspace, '.explore/claims', `${job.jobId}.json`);
    await access(claimFile); // A checked or rejected result keeps its claim (AGENT-34).
    await writeFile(file, JSON.stringify({ summary: 'Done.', body: 'b', sources: [{ title: 'Guide', url: 'https://example.org/guide', note: 'Guide' }] }));
    const saved = await cli(['result', '--job', job.jobId, '--file', file]);
    assert.equal(saved.saved, true); assert.deepEqual(codes(saved.warnings), ['weak-source-note sources[0]']);
    await assert.rejects(access(claimFile), 'and a confirmed one deletes it');
    assert.deepEqual((await cli(['next', '--wait', '0'])).idle, true);
  } finally { await app.close(); }
});
