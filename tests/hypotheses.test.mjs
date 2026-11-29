import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { hypothesisHtml, directionKindHtml, outcomeMarkHtml, outcomeLabel, suggestPayload, currentOutcome, isOutcomeQuestion } from '../skills/explore/assets/hypothesis.js';
import { nearbyBrief } from '../skills/explore/scripts/neighbourhood.mjs';
import { testRoot } from './helpers/temp.mjs';

// Hypothesis ideas (K13, #59); the outcome is the answer to "What did the test show?" (#369). Illustrative fixtures only, never ideas/.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const OUTCOME = 'What did the test show?';

async function setup() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'hypotheses-')), 'ideas'));
  const map = await store.create({ title: 'Field notes', idea: 'Why do volunteers stop logging?' });
  const job = await store.claim('agent', map.id);
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Several causes.', body: 'Details.' });
  const act = async input => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input });
  // Activate an idea, claim its work and deliver `result` (questions keep it open, none finish it).
  const run = async (nodeId, result) => {
    let saved = await store.get(map.id);
    if (saved.nodes.find(node => node.id === nodeId).status === 'suggested') await act({ type: 'activate', nodeId });
    const packet = await store.claim('agent', map.id);
    assert.equal(packet.selected.id, nodeId);
    return { packet, saved: await store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'Found.', body: 'Evidence for and against.', ...result }) };
  };
  return { store, map, act, run };
}
const nodeOf = (map, id) => map.nodes.find(node => node.id === id);
const outcomeQuestion = (map, id) => nodeOf(map, id).questions.find(q => q.text === OUTCOME);
// An outcome recorded with the removed Record outcome, written into map.json as an older map has it.
async function recordLegacy(store, mapId, nodeId, fields) {
  const raw = JSON.parse(await readFile(store.file(mapId), 'utf8'));
  Object.assign(raw.nodes.find(node => node.id === nodeId).hypothesis, fields);
  await writeFile(store.file(mapId), JSON.stringify(raw, null, 2));
}

test('the user can add a hypothesis with an optional test; it stays suggested until activated, and other kinds are refused', async () => {
  const { map, act } = await setup();
  let saved = await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'Volunteers stop because logging takes over a minute.', kind: 'hypothesis', test: '  Time ten volunteers logging one observation.  ' });
  const added = saved.nodes.at(-1);
  assert.equal(added.kind, 'hypothesis'); assert.equal(added.status, 'suggested');
  assert.deepEqual(added.hypothesis, { test: 'Time ten volunteers logging one observation.', proposed: null }, 'no recorded-outcome fields (#369)');
  saved = await act({ type: 'suggest', nodeId: map.rootId, title: 'Plain direction', body: 'Look around.' });
  assert.equal(saved.nodes.at(-1).kind, 'research'); assert.equal(Object.hasOwn(saved.nodes.at(-1), 'hypothesis'), false);
  await assert.rejects(act({ type: 'suggest', nodeId: map.rootId, title: 'Risky', body: 'x', kind: 'risk' }), /direction or a hypothesis/);
  await assert.rejects(act({ type: 'suggest', nodeId: map.rootId, title: 'Long test', body: 'x', kind: 'hypothesis', test: 'x'.repeat(2001) }), /at most 2000/);
});

test('an agent suggestion of kind hypothesis creates a hypothesis with its test, and the packet asks for the smallest refuting test and the outcome question', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Parent', body: 'Explore causes.' });
  const parent = (await store.get(map.id)).nodes.at(-1).id;
  const { saved } = await run(parent, { questions: ['Which group?'], suggestions: [{ title: 'Phones are full', body: 'Storage fills, so the app crashes.', kind: 'hypothesis', test: 'Check free storage on five phones.' }, { title: 'Odd kind', body: 'x', kind: 'nonsense' }] });
  const [hyp, odd] = saved.nodes.slice(-2);
  assert.equal(hyp.kind, 'hypothesis'); assert.equal(hyp.hypothesis.test, 'Check free storage on five phones.'); assert.equal(odd.kind, 'research');
  const { packet } = await run(hyp.id, { questions: ['Anything else?'] });
  assert.deepEqual(packet.selected.hypothesis, { test: 'Check free storage on five phones.', outcome: null, proposed: null });
  const { hypothesisPacket } = await import('../skills/explore/scripts/hypotheses.mjs');
  const clip = (text, length) => (text.length > length ? `${text.slice(0, length)}…` : text);
  assert.equal(hypothesisPacket({ kind: 'hypothesis', hypothesis: { test: 'x'.repeat(2000), outcome: null, proposed: null } }, clip).test.length, 601, 'a long test is shortened like the premise');
  const { versionLabel } = await import('../skills/explore/assets/workspace-view.js');
  assert.equal(versionLabel({ labels: ['outcome-recorded'] }), 'Outcome recorded', 'older maps keep their labels');
  assert.match(packet.instruction, /smallest test that could refute it/); assert.match(packet.instruction, /end with exactly that question, with options supported, refuted and inconclusive/);
  assert.match(packet.instruction, /What did the test show\?/); assert.match(packet.instruction, /Never answer it for them/);
});

test('a hypothesis result sets the test and a proposed outcome, never the outcome; on any other idea it is rejected unchanged', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis' });
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Plain', body: 'Look around.' });
  const [hypId, plainId] = (await store.get(map.id)).nodes.slice(-2).map(node => node.id);
  await act({ type: 'activate', nodeId: plainId });
  const job = await store.claim('agent', map.id), before = await readFile(store.file(map.id), 'utf8');
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, { summary: 'S', body: 'B', hypothesis: { outcome: 'supported', rationale: 'x' } }), error => error.status === 400 && /Only a hypothesis/.test(error.message));
  assert.equal(await readFile(store.file(map.id), 'utf8'), before, 'nothing saved');
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'S', body: 'B' });
  // A rejected result leaves the claim valid, so each bad one is tried on the same claim.
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Second claim', body: 'Claim.', kind: 'hypothesis' });
  const second = (await store.get(map.id)).nodes.at(-1).id;
  await act({ type: 'activate', nodeId: second });
  const claim = await store.claim('agent', map.id);
  assert.equal(claim.selected.id, second);
  for (const [bad, message] of [[{ outcome: 'proven', rationale: 'x' }, /supported, refuted, inconclusive or null/], [{ outcome: 'refuted' }, /rationale is required/], ['yes', /must be an object/]]) {
    await assert.rejects(store.complete(map.id, claim.jobId, claim.claimKey, { summary: 'S', body: 'B', hypothesis: bad }), message);
  }
  await store.complete(map.id, claim.jobId, claim.claimKey, { summary: 'S', body: 'B', questions: [OUTCOME] });
  const { saved } = await run(hypId, { questions: ['Can you time five volunteers?'], hypothesis: { test: 'Time five volunteers.', outcome: 'refuted', rationale: 'Logs show 20 seconds on average.' } });
  const record = nodeOf(saved, hypId).hypothesis;
  assert.equal(record.test, 'Time five volunteers.'); assert.equal(Object.hasOwn(record, 'outcome'), false, 'the agent never records it'); assert.equal(currentOutcome(nodeOf(saved, hypId)), null);
  assert.deepEqual(record.proposed, { outcome: 'refuted', rationale: 'Logs show 20 seconds on average.', jobId: saved.jobs.at(-1).id, at: record.proposed.at }); assert.match(record.proposed.at, /^\d{4}-/);
  await act({ type: 'answer', nodeId: hypId, questionId: nodeOf(saved, hypId).questions[0].id, answer: 'Yes, next week.' }); // The branch continues.
  const later = await run(hypId, { questions: [OUTCOME], hypothesis: { outcome: null } });
  assert.equal(nodeOf(later.saved, hypId).hypothesis.proposed, null, 'a test that needs the user proposes nothing'); assert.equal(nodeOf(later.saved, hypId).hypothesis.test, 'Time five volunteers.');
});

test('the proposal lives with the findings: a later result without one clears it, a revise clears it, and a stale result never sets it', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis', test: '   ' });
  const hypId = (await store.get(map.id)).nodes.at(-1).id;
  assert.equal(nodeOf(await store.get(map.id), hypId).hypothesis.test, '', 'a test of spaces is no test');
  let { saved, packet } = await run(hypId, { questions: ['Time it?'], hypothesis: { outcome: 'refuted', rationale: 'Logs say 20 seconds.' } });
  assert.equal(nodeOf(saved, hypId).hypothesis.proposed.outcome, 'refuted'); assert.ok(nodeOf(saved, hypId).hypothesis.proposed.at);
  await act({ type: 'answer', nodeId: hypId, questionId: nodeOf(saved, hypId).questions[0].id, answer: 'Yes.' });
  ({ saved, packet } = await run(hypId, { questions: ['Anything else?'] }));
  assert.equal(packet.selected.hypothesis.proposed, 'refuted', 'the packet carries it'); assert.match(packet.instruction, /resend it if it still holds/);
  assert.equal(nodeOf(saved, hypId).hypothesis.proposed, null, 'a result without one clears it');
  await act({ type: 'answer', nodeId: hypId, questionId: nodeOf(saved, hypId).questions.at(-1).id, answer: 'No.' });
  ({ saved } = await run(hypId, { questions: ['More?'], hypothesis: { outcome: 'supported', rationale: 'New logs.' } }));
  saved = await act({ type: 'revise', nodeId: hypId, body: 'It takes over two minutes.' });
  assert.equal(nodeOf(saved, hypId).hypothesis.proposed, null, 'a revise clears it with the findings');
  await act({ type: 'activate', nodeId: hypId });
  const job = await store.claim('agent', map.id);
  await act({ type: 'revise', nodeId: hypId, body: 'Changed while it ran.' });
  saved = await store.complete(map.id, job.jobId, job.claimKey, { summary: 'S', body: 'B', questions: [OUTCOME], hypothesis: { outcome: 'refuted', rationale: 'Stale.' } });
  assert.equal(nodeOf(saved, hypId).hypothesis.proposed, null, 'a stale result never sets it');
  assert.equal(saved.jobs.find(item => item.id === job.jobId).result.hypothesis.outcome, 'refuted', 'it stays on its job');
});

test('the outcome is the answer to "What did the test show?": packets and nearby ideas read it, and a changed premise or a different answer keeps the claim and test', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis', test: 'Time ten volunteers.' });
  const hypId = (await store.get(map.id)).nodes.at(-1).id;
  let { saved } = await run(hypId, { questions: [OUTCOME] });
  assert.equal(nearbyBrief(nodeOf(saved, hypId)).outcome, null, 'not answered yet');
  saved = await act({ type: 'answer', nodeId: hypId, questionId: outcomeQuestion(saved, hypId).id, answer: 'Supported: ten volunteers took 70 seconds on average.' });
  assert.deepEqual([nearbyBrief(nodeOf(saved, hypId)).kind, nearbyBrief(nodeOf(saved, hypId)).outcome], ['hypothesis', 'supported']);
  assert.equal(Object.hasOwn(nodeOf(saved, hypId).hypothesis, 'outcome'), false, 'nothing is recorded beside the answer');
  assert.equal(Object.hasOwn(nearbyBrief(nodeOf(saved, map.rootId)), 'kind'), false, 'other ideas are unchanged');
  const { packet } = await run(hypId, {}); // The answer continues the branch; this result finishes it.
  assert.equal(packet.selected.hypothesis.outcome, 'supported');
  // On the finished hypothesis a changed outcome is tried beside the original (#353): its own answer is its outcome.
  saved = await act({ type: 'fork-alternative', nodeId: hypId, questionId: outcomeQuestion(await store.get(map.id), hypId).id, answer: 'Refuted: a bigger sample took 30 seconds.' });
  const alternative = saved.nodes.at(-1);
  assert.deepEqual([alternative.kind, alternative.prompt, currentOutcome(alternative).outcome, currentOutcome(nodeOf(saved, hypId)).outcome], ['hypothesis', 'It takes over a minute.', 'refuted', 'supported']);
  saved = await act({ type: 'fork-revision', nodeId: hypId, body: 'It takes over two minutes.' });
  const fork = saved.nodes.at(-1);
  assert.equal(fork.kind, 'hypothesis'); assert.equal(fork.hypothesis.test, 'Time ten volunteers.'); assert.equal(currentOutcome(fork), null);
});

test('record-outcome is refused as unknown; answering the outcome flags what rests on the hypothesis only when it changes an earlier answer', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis' });
  const hypId = (await store.get(map.id)).nodes.at(-1).id;
  let { saved } = await run(hypId, { questions: [OUTCOME], suggestions: [{ title: 'Shorter form', body: 'A two-field form.' }], hypothesis: { outcome: 'supported', rationale: 'Timings.' } });
  const child = saved.nodes.at(-1).id;
  await run(child, {}); // The child below it has findings.
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Training plan', body: 'Train volunteers.' });
  const dependent = (await store.get(map.id)).nodes.at(-1).id;
  await act({ type: 'link', nodeId: dependent, to: hypId, relation: 'depends_on' });
  await run(dependent, {});
  const before = await readFile(store.file(map.id), 'utf8');
  await assert.rejects(act({ type: 'record-outcome', nodeId: hypId, outcome: 'supported' }), error => error.status === 400 && /Unknown action/.test(error.message));
  assert.equal(await readFile(store.file(map.id), 'utf8'), before, 'nothing saved');
  const questionId = outcomeQuestion(await store.get(map.id), hypId).id;
  saved = await act({ type: 'answer', nodeId: hypId, questionId, answer: 'Supported.' });
  assert.deepEqual([child, dependent].map(id => nodeOf(saved, id).stale), [false, false], 'a first answer flags nothing');
  saved = await act({ type: 'change-answer', nodeId: hypId, questionId, answer: 'Refuted: a bigger sample disagreed.' });
  assert.deepEqual([child, dependent].map(id => nodeOf(saved, id).reviewCauses?.at(-1).kind), ['answer-changed', 'answer-changed'], 'a changed outcome flags descendants and dependents');
  assert.equal(currentOutcome(nodeOf(saved, hypId)).outcome, 'refuted');
  assert.deepEqual(outcomeQuestion(saved, hypId).previousAnswers.map(item => item.answer), ['Supported.'], 'the earlier outcome is kept as an earlier answer');
});

test('Answer later on the outcome question keeps the hypothesis waiting for the test, and the answer continues it', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis' });
  const hypId = (await store.get(map.id)).nodes.at(-1).id;
  let { saved } = await run(hypId, { questions: [OUTCOME] });
  const jobs = saved.jobs.length, questionId = outcomeQuestion(saved, hypId).id;
  saved = await act({ type: 'answer-later', nodeId: hypId, questionId });
  assert.equal(saved.jobs.length, jobs, 'nothing is queued while the user runs the test');
  assert.equal(nodeOf(saved, hypId).status, 'awaiting-answer'); assert.ok(outcomeQuestion(saved, hypId).deferredAt);
  saved = await act({ type: 'answer', nodeId: hypId, questionId, answer: 'Inconclusive: only three volunteers came.' });
  assert.equal(nodeOf(saved, hypId).status, 'queued', 'the answer continues the branch');
  assert.equal(currentOutcome(nodeOf(saved, hypId)).outcome, 'inconclusive');
  // Another question saved for later still lets the branch continue without it.
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Phones are full', body: 'Storage fills.', kind: 'hypothesis' });
  await store.claim('agent', map.id).then(packet => store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'S', body: 'B' }));
  const other = (await store.get(map.id)).nodes.at(-1).id;
  ({ saved } = await run(other, { questions: ['Which phones?'] }));
  saved = await act({ type: 'answer-later', nodeId: other, questionId: nodeOf(saved, other).questions[0].id });
  assert.equal(nodeOf(saved, other).status, 'queued');
});

test('while the outcome question waits for the test, answering, changing, dismissing or saving another question queues nothing', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis' });
  const hypId = (await store.get(map.id)).nodes.at(-1).id;
  let { saved } = await run(hypId, { questions: ['How many volunteers?', 'Which phones?', 'Which week?', OUTCOME] });
  const [count, phones, week] = nodeOf(saved, hypId).questions, outcome = outcomeQuestion(saved, hypId), jobs = saved.jobs.length;
  saved = await act({ type: 'answer-later', nodeId: hypId, questionId: outcome.id });
  saved = await act({ type: 'answer', nodeId: hypId, questionId: count.id, answer: 'Ten.' });
  saved = await act({ type: 'change-answer', nodeId: hypId, questionId: count.id, answer: 'Twelve.' });
  saved = await act({ type: 'dismiss-question', nodeId: hypId, questionId: phones.id });
  saved = await act({ type: 'answer-later', nodeId: hypId, questionId: week.id });
  assert.equal(saved.jobs.length, jobs, 'nothing is queued while the outcome is open');
  assert.equal(nodeOf(saved, hypId).status, 'awaiting-answer');
  await assert.rejects(act({ type: 'activate', nodeId: hypId }), /Answer the pending questions/);
  saved = await act({ type: 'answer', nodeId: hypId, questionId: outcome.id, answer: 'Refuted.' });
  assert.equal(saved.jobs.length, jobs + 1, 'the outcome answer continues it'); assert.equal(nodeOf(saved, hypId).status, 'queued');
});

test('result checks refuse finishing a hypothesis that never asked its outcome question, warn while other questions come first, and never refuse it for another hypothesis\'s answer', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis' });
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Phones are full', body: 'Storage fills.', kind: 'hypothesis' });
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Plain', body: 'Look around.' });
  const [first, second, plain] = (await store.get(map.id)).nodes.slice(-3).map(node => node.id);
  const codes = saved => (saved.jobs.at(-1).resultWarnings ?? []).map(warning => warning.code);
  await act({ type: 'activate', nodeId: first });
  const claim = await store.claim('agent', map.id), before = await readFile(store.file(map.id), 'utf8');
  await assert.rejects(store.complete(map.id, claim.jobId, claim.claimKey, { summary: 'S', body: 'B' }), error => error.errors?.map(item => item.code).join() === 'hypothesis-outcome-question');
  assert.equal(await readFile(store.file(map.id), 'utf8'), before, 'finishing without it is refused, and nothing is saved');
  let saved = await store.complete(map.id, claim.jobId, claim.claimKey, { summary: 'S', body: 'B', questions: ['what did the test show'] });
  assert.deepEqual(codes(saved), [], 'the same claim delivers it, matched without case or punctuation');
  ({ saved } = await run(second, { questions: ['How full?'] }));
  assert.deepEqual(codes(saved), ['hypothesis-outcome-question'], 'not asked yet');
  saved = await act({ type: 'answer', nodeId: second, questionId: nodeOf(saved, second).questions[0].id, answer: 'Nearly.' });
  ({ saved } = await run(second, { questions: [OUTCOME] }));
  assert.deepEqual(codes(saved), [], 'asked');
  await act({ type: 'answer', nodeId: second, questionId: outcomeQuestion(saved, second).id, answer: 'Supported.' });
  ({ saved } = await run(second, {}));
  assert.deepEqual(codes(saved), [], 'already asked on this idea');
  ({ saved } = await run(plain, {}));
  assert.deepEqual(codes(saved), [], 'other ideas are not checked');
  // A third hypothesis asks it although the second's is answered; asking it again on the second is refused.
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Forms are long', body: 'Too many fields.', kind: 'hypothesis' });
  const third = (await store.get(map.id)).nodes.at(-1).id;
  ({ saved } = await run(third, { questions: [OUTCOME] }));
  assert.ok(outcomeQuestion(saved, third)); assert.equal(isOutcomeQuestion(nodeOf(saved, third), outcomeQuestion(saved, third)), true);
  await act({ type: 'answer', nodeId: third, questionId: outcomeQuestion(saved, third).id, answer: 'Refuted.' });
  const packet = await store.claim('agent', map.id);
  await assert.rejects(store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'S', body: 'B', questions: [OUTCOME] }), error => error.errors?.map(item => item.code).join() === 'answered-question');
});

test('node Markdown and the brief keep the proposed outcome apart from the user\'s, and show one recorded on an older map', async () => {
  const { store, map, act, run } = await setup();
  await act({ type: 'suggest', nodeId: map.rootId, title: 'Logging is too slow', body: 'It takes over a minute.', kind: 'hypothesis', test: 'Time ten volunteers.' });
  const hypId = (await store.get(map.id)).nodes.at(-1).id;
  let { saved } = await run(hypId, { questions: [OUTCOME], hypothesis: { outcome: 'refuted', rationale: 'Logs show 20 seconds.' } });
  const view = () => readFile(path.join(path.dirname(store.file(map.id)), 'nodes', `${hypId}.md`), 'utf8');
  assert.match(await view(), /## Hypothesis test\n\nTime ten volunteers\.\n\n## Outcome\n\n_Not answered yet\._\n\n_Proposed by the agent, not the user's answer: Refuted\. Logs show 20 seconds\._/);
  let brief = mapBrief(await store.get(map.id));
  const section = () => brief.sections.find(s => s.id === 'hypotheses');
  assert.equal(section().label, 'Hypotheses — the user\'s outcomes, proposals kept apart');
  assert.match(section().items[0].text, /^Outcome: none — Proposed by the agent, not the user's answer: Refuted — Claim: It takes over a minute\. — Test: Time ten volunteers\.$/);
  // An older map's recorded outcomes are read as they are.
  await recordLegacy(store, map.id, hypId, { outcome: 'inconclusive', outcomeNote: 'A bigger sample.', outcomeAt: '2026-03-01T10:00:00.000Z', history: [{ outcome: 'supported', note: 'We timed it ourselves.', at: '2026-02-01T10:00:00.000Z' }, { outcome: 'inconclusive', note: 'A bigger sample.', at: '2026-03-01T10:00:00.000Z', by: 'Ana' }] });
  saved = await act({ type: 'answer-later', nodeId: hypId, questionId: outcomeQuestion(saved, hypId).id }); // Any save writes the views again.
  assert.match(await view(), /## Outcome\n\nRecorded: Inconclusive \(2026-03-01\) by Ana\. A bigger sample\.\n\n_Proposed by the agent, not the user's answer: Refuted\. Logs show 20 seconds\._\n\nEarlier outcomes:\n- Supported \(2026-02-01\)\. We timed it ourselves\./);
  brief = mapBrief(await store.get(map.id));
  assert.match(section().items[0].text, /^Outcome: Inconclusive \(2026-03-01\) — Proposed by the agent, not the user's answer: Refuted — Claim/);
  assert.deepEqual([section().items[0].outcome, section().items[0].proposed], ['inconclusive', 'refuted']);
  // The user's answer takes over; the recorded ones become earlier outcomes.
  saved = await act({ type: 'answer', nodeId: hypId, questionId: outcomeQuestion(saved, hypId).id, answer: 'Supported.' });
  assert.match(await view(), /## Outcome\n\nAnswered: Supported \(\d{4}-\d{2}-\d{2}\), to "What did the test show\?"\n\n[\s\S]*Earlier outcomes:\n- Supported \(2026-02-01\)\. We timed it ourselves\.\n- Inconclusive \(2026-03-01\) by Ana\. A bigger sample\./);
  brief = mapBrief(await store.get(map.id));
  assert.equal(section().items[0].outcome, 'supported');
  assert.deepEqual(validateMap(await store.get(map.id)).errors, []);
});

test('format-1 maps without hypotheses load unchanged; a hypothesis must keep its record', () => {
  const base = { schemaVersion: 1, id: 'map-1', title: 'T', rootId: 'root', edges: [], jobs: [], history: [], revision: 1, updatedAt: '2026-01-01' };
  const idea = (extra = {}) => ({ id: 'root', title: 'Root', kind: 'idea', status: 'explored', reviewState: 'unreviewed', summary: 'S', questions: [], sources: [], ...extra });
  assert.deepEqual(validateMap({ ...base, nodes: [idea()] }).errors.filter(error => error.at.startsWith('nodes')), []);
  assert.deepEqual(validateMap({ ...base, nodes: [idea({ kind: 'hypothesis', hypothesis: { test: '', outcome: null, outcomeNote: '', outcomeAt: null, proposed: null, history: [] } })] }).errors.filter(error => error.at.startsWith('nodes')), []);
  assert.ok(validateMap({ ...base, nodes: [idea({ kind: 'hypothesis', hypothesis: 'yes' })] }).errors.some(error => error.at === 'nodes[0].hypothesis'));
  assert.ok(validateMap({ ...base, nodes: [idea({ kind: 'hypothesis', hypothesis: { outcome: 'proven', history: [] } })] }).errors.some(error => error.at === 'nodes[0].hypothesis.outcome'));
});

test('the inspector shows the test, the outcome and the agent\'s proposal apart, read-only, with no Record outcome', () => {
  const legacy = { id: 'h1', kind: 'hypothesis', title: 'Slow', questions: [], hypothesis: { test: 'Time <ten> volunteers.', outcome: 'supported', outcomeNote: 'On <site>.', outcomeAt: '2026-03-01T10:00:00.000Z', proposed: { outcome: 'refuted', rationale: 'Logs <disagree>.', jobId: 'job-1', at: '2026-03-02T10:00:00.000Z' },
    history: [{ outcome: 'inconclusive', note: 'Too few.', at: '2026-02-01T10:00:00.000Z' }, { outcome: 'supported', note: 'On <site>.', at: '2026-03-01T10:00:00.000Z' }] } };
  let html = hypothesisHtml(legacy, { esc });
  assert.match(html, /<h3 class="section-label">Hypothesis<\/h3><p class="hypothesis-field"><small>How to test it<\/small>Time &lt;ten&gt; volunteers\.<\/p>/);
  assert.match(html, /<p class="hypothesis-field hypothesis-outcome supported"><small>Outcome recorded earlier<\/small>Supported · 2026-03-01\. On &lt;site&gt;\.<\/p>/);
  assert.match(html, /<p class="hypothesis-field hypothesis-proposed"><small>Proposed by your agent, not your answer<\/small>Refuted\. Logs &lt;disagree&gt;\.<\/p>/);
  assert.match(html, /<details class="hypothesis-history" data-editor="outcome-history-h1"><summary>Earlier outcomes \(1\)<\/summary><ul><li>Inconclusive · 2026-02-01\. Too few\.<\/li><\/ul><\/details>/);
  assert.doesNotMatch(html, /Record outcome|<form|data-outcome-form/);
  const answered = { ...legacy, questions: [{ id: 'q-1', text: 'What did the test SHOW?', answer: 'Refuted, sadly.', answeredAt: '2026-04-01T10:00:00.000Z' }] };
  html = hypothesisHtml(answered, { esc });
  assert.match(html, /<p class="hypothesis-field hypothesis-outcome refuted"><small>Outcome<\/small>Refuted · 2026-04-01\. Your answer to “What did the test show\?”\.<\/p>/);
  assert.match(html, /Earlier outcomes \(2\)/, 'the recorded ones are earlier');
  assert.equal(outcomeMarkHtml(answered), '<span class="node-outcome refuted" aria-hidden="true">×</span>'); assert.equal(outcomeLabel(answered), ', outcome: Refuted');
  const free = { ...answered, hypothesis: { ...legacy.hypothesis, outcome: null }, questions: [{ ...answered.questions[0], answer: 'It mostly held.' }] };
  assert.equal(currentOutcome(free), null, 'an answer that names no outcome is none');
  const superseded = { ...answered, questions: [{ ...answered.questions[0], supersededAt: 'x' }] };
  assert.equal(currentOutcome(superseded).answered, false, 'an answer from an earlier premise is not the outcome');
  assert.equal(isOutcomeQuestion({ id: 'r', kind: 'research', questions: [] }, { text: 'What did the test show?' }), false, 'only on a hypothesis');
  const blank = hypothesisHtml({ id: 'h2', kind: 'hypothesis', questions: [], hypothesis: { test: '', outcome: null, outcomeNote: '', outcomeAt: null, proposed: null, history: [] } }, { esc });
  assert.match(blank, /Not designed yet\./); assert.match(blank, /Not answered yet\. Your agent asks “What did the test show\?”/); assert.doesNotMatch(blank, /Proposed by your agent/);
  assert.equal(hypothesisHtml({ id: 'r', kind: 'research' }, { esc }), '');
  assert.equal(outcomeMarkHtml(legacy), '<span class="node-outcome supported" aria-hidden="true">+</span>'); assert.equal(outcomeLabel(legacy), ', outcome: Supported');
  assert.equal(outcomeMarkHtml({ ...legacy, hypothesis: { ...legacy.hypothesis, outcome: null } }), ''); assert.equal(outcomeLabel({ id: 'r', kind: 'research' }), '');
  const form = directionKindHtml('n1', { esc, drafts: { 'n1-kind': 'hypothesis', 'n1-test': 'Time <it>.' } });
  assert.match(form, /<input type="radio" name="kind" value="hypothesis" data-draft="n1-kind" checked>/); assert.match(form, /<textarea id="branch-test" name="test" rows="2" maxlength="2000" data-draft="n1-test">Time &lt;it&gt;\.<\/textarea>/);
  assert.match(directionKindHtml('n1', { esc, drafts: {} }), /value="research" data-draft="n1-kind" checked>/);
  assert.deepEqual(suggestPayload({ title: 'Slow', body: '  ', kind: 'hypothesis', test: '  Time it.  ' }), { title: 'Slow', body: 'Slow', kind: 'hypothesis', test: 'Time it.' });
  assert.deepEqual(suggestPayload({ title: 'Plain', body: 'Look.', kind: 'research', test: 'ignored' }), { title: 'Plain', body: 'Look.' });
});
