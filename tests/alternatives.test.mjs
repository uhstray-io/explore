import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { previewBranchRestore } from '../skills/explore/scripts/branch-restore.mjs';
import { scenarioForPacket, alternativeSections } from '../skills/explore/scripts/alternatives.mjs';
import { versionLabel } from '../skills/explore/assets/workspace-view.js';
import { downstreamOf } from '../skills/explore/assets/graph.js';
import { copyQuestion } from '../skills/explore/assets/questions.js';
import { alternativeOf, scenarioGroup, scenarioOf, scenarioTag, compareAlternatives, whatIfItem, tryBesideButton, whatIfEditorHtml, whatIfRequest, scenarioHtml, compareHtml, alternativeClick } from '../skills/explore/assets/alternatives.js';
import { changeEditorHtml } from '../skills/explore/assets/change-answer.js';
import { testRoot } from './helpers/temp.mjs';

// "What if" alternatives (E3, #22). Illustrative fixtures only, never ideas/.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
// A map whose root asked three questions; the first two are answered (the second as Decided), so the root still waits on the third.
async function setup() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'what-if-')), 'ideas'));
  let map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const run = await store.claim('agent', map.id);
  map = await store.complete(map.id, run.jobId, run.claimKey, { summary: 'Sync is the hard part.', body: 'Phones keep notes locally.', questions: ['Who edits notes?', 'How often do teams sync?', 'Which phones?'], suggestions: [{ title: 'Storage', body: 'What lives on the phone.' }] });
  const act = async (input, actor = { name: 'Ben' }) => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input }, { actor });
  const [who, often, phones] = map.nodes[0].questions;
  await act({ type: 'answer', nodeId: map.rootId, questionId: who.id, answer: 'The field team.', answerState: 'assumption' }, { name: 'Ana' });
  map = await act({ type: 'answer', nodeId: map.rootId, questionId: often.id, answer: 'Once a day.', answerState: 'decided' }, { name: 'Ana' });
  return { store, map, act, root: map.nodes[0], who, often, phones };
}
const whatIf = (ctx, answer = 'Every hour.', extra = {}) => ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.often.id, answer, ...extra });
const others = (map, id) => JSON.stringify(map.nodes.filter(node => node.id !== id));
// Explores Storage (a direction of the first idea) and answers its question; resolves it and the map.
async function exploreStorage(ctx) {
  let map = await ctx.act({ type: 'activate', nodeId: ctx.map.nodes.find(node => node.title === 'Storage').id });
  let run = await ctx.store.claim('agent', map.id);
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A week fits.', body: 'Fixture.', questions: ['How much storage?'] });
  const storage = map.nodes.find(node => node.title === 'Storage');
  map = await ctx.act({ type: 'answer', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A week of notes.' });
  if (map.nodes.find(node => node.id === storage.id).status === 'queued') { run = await ctx.store.claim('agent', map.id); map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A week fits.', body: 'Fixture.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); }
  return { map, storage: map.nodes.find(node => node.title === 'Storage') };
}

test('a what-if leaves the original exactly as it is, copies the answers up to that question as they were, and is queued at once', async () => {
  const ctx = await setup(), before = await ctx.store.get(ctx.map.id);
  const map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf);
  assert.equal(others(map, alternative.id), JSON.stringify(before.nodes), 'the original, its answers, findings, review state and everything below: unchanged, nothing flagged');
  assert.deepEqual(alternative.alternativeOf, { nodeId: ctx.map.rootId, questionId: ctx.often.id });
  assert.deepEqual([alternative.parentId, alternative.kind, alternative.prompt, alternative.status], [ctx.map.rootId, 'idea', ctx.root.prompt, 'queued'], 'the first idea\'s alternative is its child');
  assert.deepEqual(alternative.questions.map(q => [q.text, q.answer, q.copiedFrom.questionId]), [['Who edits notes?', 'The field team.', ctx.who.id], ['How often do teams sync?', 'Every hour.', ctx.often.id]], 'earlier answers verbatim; later questions not copied');
  const [who, often] = alternative.questions;
  assert.deepEqual([who.answerState, who.answeredBy], ['assumption', { name: 'Ana' }], 'an earlier answer keeps its certainty and who gave it');
  assert.deepEqual([often.answerState, often.answeredBy], ['decided', { name: 'Ben' }], 'the new answer keeps the original\'s certainty unless one is given, and is the asker\'s');
  assert.ok(alternative.questions.every(q => !ctx.root.questions.some(original => original.id === q.id)), 'new ids');
  assert.equal(map.history.filter(event => event.type === 'alternative-suggested').length, 1); assert.equal(versionLabel({ labels: ['alternative-suggested'] }), 'What-if alternative added');
  const packet = await ctx.store.claim('agent', map.id);
  assert.equal(packet.selected.id, alternative.id);
  assert.deepEqual(packet.scenario, { role: 'alternative', question: 'How often do teams sync?', originalAnswer: 'Once a day.', alternativeAnswer: 'Every hour.', preferred: null });
  assert.match(packet.instruction, /This is a hypothetical alternative\. Explore as if the user had answered scenario\.alternativeAnswer/);
  assert.deepEqual(validateMap(await ctx.store.get(map.id)).errors, []);
});

test('a long original and alternative answer are shortened in the scenario, so the packet keeps its budget', async () => {
  const ctx = await setup();
  await ctx.act({ type: 'change-answer', nodeId: ctx.map.rootId, questionId: ctx.often.id, answer: 'Once a day. '.repeat(1000).trim(), rerun: false });
  const map = await whatIf(ctx, 'Every hour. '.repeat(1000).trim());
  const packet = await ctx.store.claim('agent', map.id);
  assert.ok(JSON.stringify(packet).length <= 15500, `${JSON.stringify(packet).length} characters`);
  assert.deepEqual([packet.scenario.originalAnswer.length, packet.scenario.alternativeAnswer.length], [600, 600]); assert.ok(packet.scenario.alternativeAnswer.endsWith('…'));
  assert.ok(packet.selected.questions.length > 0, 'the branch keeps its own questions');
  assert.equal('changedAt' in map.nodes.find(node => node.alternativeOf).questions[1], false, 'when the original answer was changed is not about this one');
});

test('beside an idea that is not the first one, the alternative is its sibling, and work below an alternative is in the scenario too', async () => {
  const ctx = await setup();
  let { map, storage } = await exploreStorage(ctx);
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  const alternative = map.nodes.find(node => node.alternativeOf?.nodeId === storage.id);
  assert.equal(alternative.parentId, ctx.map.rootId, 'a sibling of the original');
  let run = await ctx.store.claim('agent', map.id);
  assert.equal(run.selected.id, alternative.id);
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A month needs compression.', body: 'Fixture.', suggestions: [{ title: 'Compression', body: 'How to fit a month.' }] });
  map = await ctx.act({ type: 'activate', nodeId: map.nodes.find(node => node.title === 'Compression').id });
  run = await ctx.store.claim('agent', map.id);
  assert.equal(run.selected.title, 'Compression');
  assert.deepEqual(run.scenario, { role: 'alternative', question: 'How much storage?', originalAnswer: 'A week of notes.', alternativeAnswer: 'A month of notes.', preferred: null }, 'below an alternative too');
  const tag = id => run.context.find(entry => entry.id === id)?.scenario ?? null;
  assert.equal(tag(alternative.id), 'alternative'); assert.equal(tag(storage.id), null, 'the original, with nothing chosen, is the user\'s actual answer');
});

test('work on an original the user did not choose, or below it, says so', async () => {
  const ctx = await setup();
  let { map, storage } = await exploreStorage(ctx);
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  const alternative = map.nodes.find(node => node.alternativeOf?.nodeId === storage.id);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: alternative.id });
  const cache = map.nodes.find(node => node.title === 'Cache');
  assert.deepEqual(scenarioForPacket(map, cache), { scenario: { role: 'unchosen', question: 'How much storage?', originalAnswer: 'A week of notes.', alternativeAnswer: 'A month of notes.', preferred: alternative.id } });
  const packet = ctx.store.packet(map, { id: 'job-probe000', nodeId: cache.id, reason: 'A probe.' });
  assert.match(packet.instruction, /rests on scenario\.originalAnswer, which the user has not chosen as their current direction/);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: storage.id });
  assert.deepEqual(scenarioForPacket(map, cache), {}, 'the original chosen: nothing to say');
  assert.deepEqual(scenarioForPacket(map, map.nodes.find(node => node.title === 'Storage')), {});
});

test('a wrong answer, certainty or title, a sixth alternative to one answer, and an alternative of an alternative are refused', async () => {
  const ctx = await setup();
  await assert.rejects(ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.phones.id, answer: 'Older Android.' }), error => error.status === 409 && /saved, current answer/.test(error.message));
  await assert.rejects(whatIf(ctx, 'Once a day.'), /needs a different answer/);
  await assert.rejects(whatIf(ctx, '   '), /required/i);
  await assert.rejects(whatIf(ctx, 'Hourly.', { answerState: 'maybe' }), /Choose Tentative, Decided or Assumption/);
  await assert.rejects(whatIf(ctx, 'Hourly.', { title: 'Line one\nline two' }), /one line/);
  let map = await whatIf(ctx, `Every hour, ${'and more '.repeat(30)}`);
  const long = map.nodes.find(node => node.alternativeOf);
  assert.equal(long.title.length, 100); assert.ok(long.title.startsWith('What if: Every hour,') && long.title.endsWith('…'), 'a long answer makes a short title');
  for (let i = 1; i <= 4; i++) await whatIf(ctx, `Every ${i} hours.`);
  await assert.rejects(whatIf(ctx, 'Every 6 hours.'), error => error.status === 409 && /at most 5 alternatives/.test(error.message));
  map = await ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.who.id, answer: 'Everyone.' });
  assert.equal(map.nodes.filter(node => node.alternativeOf).length, 6, 'the limit is per answer');
  const alternative = map.nodes.find(node => node.alternativeOf);
  await assert.rejects(ctx.act({ type: 'fork-alternative', nodeId: alternative.id, questionId: alternative.questions[1].id, answer: 'Never.' }), /already an alternative/);
});

test('a superseded answer is never copied, nor can it start a what-if', async () => {
  const ctx = await setup();
  const superseded = structuredClone(await ctx.store.get(ctx.map.id)); superseded.nodes[0].questions[0].supersededAt = '2026-11-28T00:00:00.000Z';
  await ctx.store.save(superseded);
  await assert.rejects(ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.who.id, answer: 'Everyone.' }), /saved, current answer/);
  const map = await whatIf(ctx);
  assert.deepEqual(map.nodes.find(node => node.alternativeOf).questions.map(q => q.text), ['How often do teams sync?'], 'only current answers up to that question');
});

test('a copied question keeps what the user wrote, and leaves behind what belongs to its own idea', () => {
  const question = { id: 'q-1', text: 'How often?', why: 'W', importance: 'high', answer: 'Daily.', answerState: 'assumption', disproveIf: 'If phones die.', answeredAt: 'a', changedAt: 'c', answeredBy: { name: 'Ana' }, promptedBy: [{ id: 'f1', text: 'T' }],
    previousAnswers: [{ answer: 'Weekly.' }], jobId: 'job-1', replaces: 'q-0', askedAt: 't', rating: 'good', ratingReason: 'R', ratedAt: 'r', ratedBy: { name: 'Ana' }, dismissedAt: 'd', dismissedBy: { name: 'Ana' }, replacedBy: 'q-9', deferredAt: 'x', supersededAt: 's', copiedFrom: { nodeId: 'n', questionId: 'q' } };
  const copy = copyQuestion(question, { id: 'q-2', copiedFrom: { nodeId: 'node-a', questionId: 'q-1' } });
  assert.deepEqual(copy, { id: 'q-2', text: 'How often?', why: 'W', importance: 'high', answer: 'Daily.', answerState: 'assumption', disproveIf: 'If phones die.', answeredAt: 'a', changedAt: 'c', answeredBy: { name: 'Ana' }, promptedBy: [{ id: 'f1', text: 'T' }], askedAt: 't', copiedFrom: { nodeId: 'node-a', questionId: 'q-1' } });
  copy.promptedBy[0].text = 'changed'; assert.equal(question.promptedBy[0].text, 'T', 'a copy, not a shared object');
});

test('a preference can be set, changed and cleared without changing any answer, and choosing it again is refused', async () => {
  const ctx = await setup();
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf), content = m => JSON.stringify(m.nodes.map(({ scenarioPreference, stale, reviewCauses, ...node }) => node)); // The review flag is #353's, tested below.
  const before = content(map);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: alternative.id, reason: 'Hourly fits the field team.' });
  assert.deepEqual([map.nodes[0].scenarioPreference.preferred, map.nodes[0].scenarioPreference.reason], [alternative.id, 'Hourly fits the field team.']);
  assert.deepEqual([map.history.at(-1).type, map.history.at(-1).nodeId], ['alternative-preferred', ctx.map.rootId]);
  assert.equal(scenarioGroup(map, alternative).preferred, alternative.id); assert.equal(scenarioTag(map, map.nodes[0]).scenario, 'unchosen'); assert.equal(scenarioTag(map, alternative).scenario, 'preferred');
  await assert.rejects(ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: alternative.id, reason: 'Hourly fits the field team.' }), error => error.status === 409 && /already your choice/.test(error.message));
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: ctx.map.rootId });
  assert.equal(scenarioGroup(map, alternative).preferred, ctx.map.rootId); assert.equal('reason' in map.nodes[0].scenarioPreference, false);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: null });
  assert.equal(scenarioGroup(map, alternative).preferred, null);
  await assert.rejects(ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: null }), /already your choice/);
  assert.equal(content(map), before, 'no answer, finding, review state or flag changed');
  await assert.rejects(ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: 'node-other000' }), /original or one of its alternatives/);
  await assert.rejects(ctx.act({ type: 'prefer-alternative', nodeId: alternative.id, preferred: alternative.id }), /original idea of a "what if"/);
  assert.equal(versionLabel({ labels: ['alternative-preferred'] }), 'Current direction chosen');
});

test('making an alternative the current direction flags what rested on the original answer; moving the choice back flags nothing (#353)', async () => {
  const ctx = await setup();
  let { map, storage } = await exploreStorage(ctx);
  // Storage is finished with an accepted finding, and Cache, below it, is explored too.
  map = await ctx.act({ type: 'accept', nodeId: storage.id });
  map = await ctx.act({ type: 'activate', nodeId: map.nodes.find(node => node.title === 'Cache').id });
  const run = await ctx.store.claim('agent', map.id);
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'Keep a week.', body: 'Cache findings.' });
  const cache = map.nodes.find(node => node.title === 'Cache');
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  const alternative = map.nodes.find(node => node.alternativeOf?.nodeId === storage.id), byId = (m, id) => m.nodes.find(node => node.id === id);
  assert.equal(byId(map, storage.id).stale, false, 'trying a different answer flags nothing');
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: alternative.id });
  const flagged = byId(map, storage.id);
  assert.equal(flagged.stale, true); assert.equal(flagged.reviewState, 'accepted', 'the accepted finding is kept, flagged for review');
  assert.deepEqual(flagged.reviewCauses.map(cause => [cause.sourceId, cause.kind]), [[storage.id, 'answer-changed']]);
  assert.deepEqual(byId(map, cache.id).reviewCauses.map(cause => [cause.sourceId, cause.kind]), [[storage.id, 'answer-changed']], 'and what rests on it');
  assert.equal(byId(map, alternative.id).stale, false, 'the alternative is not flagged');
  assert.equal(flagged.questions[0].answer, 'A week of notes.', 'no answer changes');
  map = await ctx.act({ type: 'reaffirm', nodeId: storage.id });
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: storage.id });
  assert.equal(byId(map, storage.id).stale, false, 'choosing the original again adds no flag');
  assert.equal(byId(map, cache.id).reviewCauses.length, 1);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: null });
  assert.equal(byId(map, storage.id).stale, false, 'nor does choosing none');
});

test('copies are snapshots: changing the first idea\'s answer never flags its alternatives, and they are not its directions', async () => {
  const ctx = await setup();
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf);
  let run = await ctx.store.claim('agent', map.id);
  while (run && run.selected.id !== alternative.id) { await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'Done.', body: 'Fixture.' }); run = await ctx.store.claim('agent', map.id); }
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'Hourly costs battery.', body: 'Findings.' });
  map = await ctx.act({ type: 'change-answer', nodeId: ctx.map.rootId, questionId: ctx.often.id, answer: 'Twice a day.' });
  assert.equal(map.nodes.find(node => node.id === alternative.id).stale ?? false, false, 'the finished alternative is not flagged');
  assert.equal(compareAlternatives(map, ctx.map.rootId, alternative.id).sides[0].directions, 1, 'Storage only: the alternative being compared is not below it');
});

test('compare reads saved data only, each side shows what it answered, and briefs keep alternatives apart from the current direction', async () => {
  const ctx = await setup();
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf), saved = JSON.stringify(map);
  const comparison = compareAlternatives(map, ctx.map.rootId, alternative.id);
  assert.equal(JSON.stringify(map), saved, 'nothing written');
  assert.deepEqual(comparison.sides.map(side => [side.role, side.question, side.answer, side.state, side.openQuestions, side.current, side.summary]), [['original', 'How often do teams sync?', 'Once a day.', 'Needs your answer', 1, false, 'Sync is the hard part.'], ['alternative', 'How often do teams sync?', 'Every hour.', 'Queued', 0, false, '']], 'labels as the app shows them; a premise is no summary');
  assert.equal(compareAlternatives(map, ctx.map.rootId, map.nodes.find(node => node.title === 'Storage').id), null, 'not one group');
  assert.equal(compareAlternatives(map, alternative.id, alternative.id), null, 'not itself');
  let sections = Object.fromEntries(mapBrief(map).sections.map(section => [section.id, section]));
  assert.deepEqual(sections['undecided-alternatives'].items.map(item => [item.nodeId, item.text]), [[ctx.map.rootId, 'Original answer: Once a day.'], [alternative.id, 'What if: Every hour.']]);
  assert.equal(sections.alternatives.total, 0);
  const storage = map.nodes.find(node => node.title === 'Storage');
  sections = Object.fromEntries(mapBrief(map, storage.id).sections.map(section => [section.id, section]));
  assert.equal(sections['undecided-alternatives']?.total ?? 0, 0, 'a branch brief lists only its own ideas');
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: ctx.map.rootId });
  sections = Object.fromEntries(mapBrief(map).sections.map(section => [section.id, section]));
  assert.deepEqual(sections.alternatives.items.map(item => item.nodeId), [alternative.id], 'only what is not the current direction'); assert.equal(sections['undecided-alternatives'].total, 0);
});

// Two alternatives of one original on different questions, and a second group whose original sits below the first alternative.
const nested = () => { // The first idea is `root`.
  const q = (id, text, answer, from) => ({ id, text, answer, ...(from ? { copiedFrom: { nodeId: from[0], questionId: from[1] } } : {}) });
  const node = (id, parentId, extra) => ({ id, parentId, title: id, kind: 'idea', status: 'explored', reviewState: 'unreviewed', summary: `S ${id}`, prompt: `P ${id}`, body: `P ${id}`, questions: [], sources: [], ...extra });
  return { rootId: 'root', nodes: [
    node('root', null, { questions: [q('q-who', 'Who edits notes?', 'The field team.'), q('q-often', 'How often?', 'Once a day.')] }),
    node('alt-who', 'root', { alternativeOf: { nodeId: 'root', questionId: 'q-who' }, questions: [q('c-1', 'Who edits notes?', 'Everyone.', ['root', 'q-who'])] }),
    node('alt-who-2', 'root', { alternativeOf: { nodeId: 'root', questionId: 'q-who' }, questions: [q('c-5', 'Who edits notes?', 'Nobody.', ['root', 'q-who'])] }),
    node('alt-often', 'root', { alternativeOf: { nodeId: 'root', questionId: 'q-often' }, questions: [q('c-2', 'Who edits notes?', 'The field team.', ['root', 'q-who']), q('c-3', 'How often?', 'Every hour.', ['root', 'q-often'])] }),
    node('conflicts', 'alt-often', { questions: [q('q-merge', 'How to merge?', 'Last write wins.')] }),
    node('alt-merge', 'alt-often', { alternativeOf: { nodeId: 'conflicts', questionId: 'q-merge' }, questions: [q('c-4', 'How to merge?', 'Ask the user.', ['conflicts', 'q-merge'])] }),
    node('deep', 'alt-merge'),
  ] };
};

test('each alternative is read for what it differs on: nested groups, two questions in one group, and the nearest scenario', () => {
  const map = nested();
  const pair = compareAlternatives(map, 'alt-who', 'alt-often');
  assert.deepEqual(pair.sides.map(side => [side.question, side.answer]), [['Who edits notes?', 'Everyone.'], ['How often?', 'Every hour.']], 'each its own question');
  assert.deepEqual(compareAlternatives(map, 'root', 'alt-often').sides.map(side => [side.question, side.answer]), [['How often?', 'Once a day.'], ['How often?', 'Every hour.']], 'the original answers what the other side differs on');
  const [, [, , items]] = alternativeSections(map, new Set(map.nodes.map(node => node.id)), (node, text) => [node.id, text]);
  assert.deepEqual(items.find(([id]) => id === 'conflicts'), ['conflicts', 'Original answer: Last write wins.'], 'an original below an alternative answers its own question');
  assert.deepEqual(items.find(([id]) => id === 'root'), ['root', 'Original answers: “Who edits notes?”: The field team.; “How often?”: Once a day.']);
  assert.equal(scenarioOf(map, map.nodes.find(node => node.id === 'deep')).question, 'How to merge?', 'the nearest alternative above');
  assert.equal(scenarioOf(map, map.nodes.find(node => node.id === 'conflicts')).question, 'How often?');
  const loop = { nodes: [{ id: 'a', parentId: 'b', questions: [] }, { id: 'b', parentId: 'a', questions: [] }] };
  assert.equal(scenarioOf(loop, loop.nodes[0]), null, 'a loop of parents ends');
});

test('what-if fields from map.json are read only when well formed, and a malformed one is reported', () => {
  const map = nested();
  map.nodes[1].alternativeOf = true; map.nodes[2].alternativeOf = true; map.nodes[3].alternativeOf = { nodeId: 'alt-often', questionId: 'q-often' };
  assert.equal(alternativeOf(map.nodes[1]), null); assert.equal(alternativeOf(map.nodes[3]), null, 'never its own alternative');
  assert.equal(alternativeOf({ id: 'x', alternativeOf: { nodeId: 'root' } }), null, 'it names the question it answers differently');
  assert.equal(scenarioOf(map, map.nodes[1]), null); assert.equal(scenarioGroup(map, map.nodes[0]), null, 'the first idea has no alternatives left');
  const store = { nodes: [], ...map, id: 'map-1', title: 'T', revision: 1, updatedAt: 'x', rootId: 'root', edges: [], jobs: [], history: [], schemaVersion: 1 };
  const shaped = node => ({ ...node, alternativeOf: { nodeId: 'gone', questionId: 'q' } });
  const report = validateMap({ ...store, nodes: [{ ...map.nodes[0], questions: [{ ...map.nodes[0].questions[0], copiedFrom: 5 }] }, { ...map.nodes[1], alternativeOf: true }, shaped(map.nodes[3]), { ...map.nodes[4], scenarioPreference: { preferred: 5 } }] });
  assert.ok(report.errors.some(error => error.at === 'nodes[0].questions[0].copiedFrom'), 'a malformed copy is reported');
  assert.ok(report.errors.some(error => error.at === 'nodes[1].alternativeOf'), 'a malformed alternative is reported'); assert.ok(report.errors.some(error => error.at === 'nodes[3].scenarioPreference'));
  assert.ok(report.warnings.some(warning => warning.code === 'missing-original' && warning.at === 'nodes[2].alternativeOf'), 'an original no longer there is a warning');
});

test('restoring an original\'s branch keeps which what-if is the current direction', async () => {
  const ctx = await setup();
  let { map, storage } = await exploreStorage(ctx);
  const [version] = (await ctx.store.versions.list(map.id)).versions;
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  const alternative = map.nodes.find(node => node.alternativeOf?.nodeId === storage.id);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: alternative.id });
  map = await ctx.act({ type: 'suggest', nodeId: storage.id, title: 'Late idea', body: 'Added after the version.' });
  const preview = await previewBranchRestore(ctx.store, map.id, version.id, { nodeId: storage.id });
  map = await ctx.act({ type: 'restore-branch', nodeId: storage.id, version: version.id, previewHash: preview.hash });
  assert.equal(map.nodes.some(node => node.title === 'Late idea'), false, 'the branch came back as it was');
  assert.equal(scenarioGroup(map, alternative).preferred, alternative.id, 'the choice stays');
});

test('maps without these fields load unchanged; the UI offers what if only on an original\'s saved answers, and only shows in history', () => {
  const plain = { nodes: [{ id: 'node-a', title: 'A', questions: [], sources: [] }] };
  assert.equal(scenarioGroup(plain, plain.nodes[0]), null); assert.equal(scenarioOf(plain, plain.nodes[0]), null); assert.deepEqual(scenarioTag(plain, plain.nodes[0]), {});
  assert.equal(scenarioHtml(plain, plain.nodes[0], { esc, live: true }), '');
  const question = { id: 'q-1', text: 'How often <q>?', answer: 'Daily.' }, origin = { id: 'node-a', title: 'Notes <a>', questions: [question, { id: 'q-0', text: 'Old', supersededAt: 'x' }], sources: [], status: 'explored', reviewState: 'unreviewed', summary: 'S <s>', prompt: 'P', body: 'Findings <f>' };
  const alternative = { id: 'node-b', parentId: 'node-a', title: 'What if <b>', alternativeOf: { nodeId: 'node-a', questionId: 'q-1' }, questions: [{ id: 'q-2', text: 'How often <q>?', answer: 'Hourly <i>.', copiedFrom: { nodeId: 'node-a', questionId: 'q-1' } }], sources: [], status: 'queued', reviewState: 'unreviewed', stale: true, summary: 'S2', prompt: 'P', body: 'P' };
  const map = { nodes: [origin, alternative] };
  assert.match(whatIfItem(origin, question, { esc })[0], /data-what-if="q-1" data-node-id="node-a">Try a different answer</);
  assert.deepEqual([whatIfItem(alternative, alternative.questions[0], { esc }), whatIfItem(origin, { ...question, supersededAt: 'x' }, { esc }), whatIfItem(origin, question, { esc, completed: true })], [[], [], []], 'on a finished branch, Change answer offers it instead');
  assert.equal(tryBesideButton(origin, question, { esc }), '<button type="button" class="primary" data-save-change="fork" data-question-id="q-1" data-node-id="node-a">Try it beside the original</button>');
  assert.equal(tryBesideButton(alternative, alternative.questions[0], { esc }), '', 'an alternative\'s answers are tried on its original');
  const finished = (node, q) => changeEditorHtml(node, q, { esc, completed: true });
  assert.match(finished(origin, question), /data-save-change="fork" data-question-id="q-1" data-node-id="node-a">Try it beside the original<\/button><button type="button" class="text-button" data-restart-preview data-question-id="q-1" data-node-id="node-a">Restart from this answer/);
  const besideAlternative = finished(alternative, alternative.questions[0]);
  assert.doesNotMatch(besideAlternative, /data-save-change/); assert.match(besideAlternative, /class="primary" data-restart-preview[^>]*>Restart from this answer/);
  assert.equal(whatIfEditorHtml(origin, question, { esc, open: false }), '');
  assert.match(whatIfEditorHtml(origin, question, { esc, open: true, drafts: { 'what-if:q-1': 'Hourly <x>' } }), /<form class="what-if" data-what-if-form="q-1" data-node-id="node-a">[\s\S]*data-draft="what-if:q-1">Hourly &lt;x&gt;<\/textarea>[\s\S]*nothing is flagged unless you make the new one your current direction[\s\S]*Try this answer[\s\S]*data-what-if-cancel="q-1"/);
  assert.deepEqual(whatIfRequest({ dataset: { whatIfForm: 'q-1' } }, { answer: 'Hourly.' }), { type: 'fork-alternative', input: { questionId: 'q-1', answer: 'Hourly.' }, closes: 'whatIf', focus: '[data-compare]' });
  assert.equal(whatIfRequest({ id: 'suggest-form', dataset: {} }, {}), null);
  let html = scenarioHtml(map, alternative, { esc, live: true });
  assert.match(html, /<strong>A what-if alternative<\/strong> · no current direction chosen yet: what if you had answered “Hourly &lt;i&gt;\.”/);
  assert.match(html, /data-compare="node-b" data-with="node-a">Compare with Notes &lt;a&gt;<\/button><button type="button" class="secondary" data-prefer="node-b" data-origin="node-a">Make this the current direction/);
  origin.scenarioPreference = { preferred: 'node-b', at: 'x' };
  html = scenarioHtml(map, alternative, { esc, live: true });
  assert.match(html, /class="scenario current"[\s\S]*your current direction[\s\S]*data-prefer="" data-origin="node-a">No current direction/);
  assert.doesNotMatch(scenarioHtml(map, alternative, { esc, live: false }), /data-compare|data-prefer/, 'history only shows');
  assert.match(scenarioHtml(map, origin, { esc, live: true }), /<strong>The original<\/strong> · not your current direction\./);
  const comparison = compareAlternatives(map, 'node-a', 'node-b');
  assert.deepEqual(comparison.sides.map(side => [side.openQuestions, side.findings, side.state]), [[0, 'Findings <f>', 'Explored'], [0, '', 'Queued · needs review']], 'a superseded question is not open; a premise is no finding');
  const compared = compareHtml(comparison, { esc });
  assert.match(compared, /<h3>Notes &lt;a&gt;<\/h3>[\s\S]*<dt>How often &lt;q&gt;\?<\/dt><dd>Daily\.<\/dd><dt>Summary<\/dt><dd>S &lt;s&gt;<\/dd><dt>Findings<\/dt><dd>Findings &lt;f&gt;<\/dd>/);
  assert.match(compared, /<h3>What if &lt;b&gt;<\/h3><p class="form-note">A what-if alternative · your current direction<\/p>[\s\S]*<dd>Hourly &lt;i&gt;\.<\/dd>[\s\S]*<dt>Work and review<\/dt><dd>Queued · needs review<\/dd>/);
  assert.match(compareHtml({ sides: [{ title: 'T', role: 'original', question: 'Q', answer: 'A', summary: '', findings: '', state: 'Explored <s>', sources: 0, openQuestions: 0, directions: 0 }] }, { esc }), /<dd>Explored &lt;s&gt;<\/dd>/);
  assert.match(compareHtml(null, { esc }), /no longer in one what-if group/);
});

test('What if, Cancel, the current direction and Compare act through the app', async () => {
  const calls = [], toasts = [], focused = [], compared = [], state = { drafts: { 'what-if:q-1': 'Typed', other: 'Kept' }, whatIf: null }; let rendered = 0;
  const ctx = { state, act: async (...args) => { calls.push(args); return true; }, toast: message => toasts.push(message), renderDetail: () => rendered++, compare: (a, b) => compared.push([a, b]) };
  const click = dataset => alternativeClick({ target: { closest: selector => { const name = selector.match(/^\[data-([a-z-]+)\]$/)[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return name in dataset ? { dataset } : null; } } }, ctx);
  globalThis.document = { querySelector: selector => ({ focus: () => focused.push(selector) }) };
  try {
    assert.equal(await click({ whatIf: 'q-1', nodeId: 'node-a' }), true);
    assert.equal(state.whatIf, 'q-1'); assert.equal(focused.at(-1), '#detail [data-what-if-form] textarea'); assert.equal(calls.length, 0, 'opening saves nothing');
    await click({ whatIfCancel: 'q-1' });
    assert.deepEqual([state.whatIf, state.drafts], [null, { other: 'Kept' }]); assert.equal(focused.at(-1), '#detail [data-menu="q-1"]');
    await click({ prefer: 'node-b', origin: 'node-a' });
    assert.deepEqual(calls.at(-1), ['node-a', 'prefer-alternative', { preferred: 'node-b' }]);
    await click({ prefer: '', origin: 'node-a' });
    assert.deepEqual(calls.at(-1), ['node-a', 'prefer-alternative', { preferred: null }]); assert.deepEqual(toasts, ['This is now your current direction.', 'No current direction is chosen.']);
    await click({ compare: 'node-b', with: 'node-a' });
    assert.deepEqual(compared, [['node-b', 'node-a']]);
    assert.equal(await click({ explore: 'x' }), false);
  } finally { delete globalThis.document; }
});

test('later answers are never copied, a choice naming an idea no longer there counts as none, and fork-revision is unchanged', async () => {
  const ctx = await setup();
  await ctx.act({ type: 'answer', nodeId: ctx.map.rootId, questionId: ctx.phones.id, answer: 'Older Android phones.' });
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf);
  assert.deepEqual(alternative.questions.map(q => q.text), ['Who edits notes?', 'How often do teams sync?'], 'the answer to a later question stays with the original');
  const two = { nodes: [{ id: 'a', questions: [], scenarioPreference: { preferred: 'gone' } }, { id: 'b', alternativeOf: { nodeId: 'a', questionId: 'q' }, questions: [] }] };
  assert.equal(scenarioGroup(two, two.nodes[1]).preferred, null, 'a choice naming an idea no longer there is no choice');
  // fork-revision still flags the original and records its own event, through the shared placement step.
  map = await ctx.act({ type: 'activate', nodeId: map.nodes.find(node => node.title === 'Storage').id });
  let run = await ctx.store.claim('agent', map.id);
  while (run && run.selected.title !== 'Storage') { await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'Done.', body: 'Fixture.' }); run = await ctx.store.claim('agent', map.id); }
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A week fits.', body: 'Fixture.' });
  const storage = map.nodes.find(node => node.title === 'Storage');
  map = await ctx.act({ type: 'fork-revision', nodeId: storage.id, body: 'Store a month instead.' });
  const child = map.nodes.find(node => node.revises === storage.id);
  assert.equal(child.parentId, storage.id); assert.equal(child.status, 'suggested');
  assert.deepEqual(map.history.filter(event => event.nodeId === child.id).map(event => event.type), ['revision-suggested']);
  assert.ok(map.growth.batches.at(-1).nodeIds.includes(child.id), 'one growth batch');
});

test('preferring a what-if of the first idea marks only that idea\'s own work; a sibling alternative still follows its parent', async () => {
  const ctx = await setup();
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf), storage = map.nodes.find(node => node.title === 'Storage');
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: alternative.id, reason: 'Hourly.' });
  assert.equal(scenarioForPacket(map, map.nodes[0]).scenario.role, 'unchosen', 'the first idea\'s own work');
  assert.deepEqual(scenarioForPacket(map, storage), {}, 'a direction below it is not the road not chosen');
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: alternative.id, reason: 'Hourly fits the team.' });
  assert.equal(map.nodes[0].scenarioPreference.reason, 'Hourly fits the team.', 'a new reason for the same choice is kept');
  const graph = { nodes: [{ id: 'root' }, { id: 'storage', parentId: 'root' }, { id: 'alt', parentId: 'root', alternativeOf: { nodeId: 'storage', questionId: 'q' } }, { id: 'own', parentId: 'root', alternativeOf: { nodeId: 'root', questionId: 'q' } }, { id: 'odd', parentId: 'root', alternativeOf: { nodeId: 'root' } }],
    edges: ['storage', 'alt', 'own', 'odd'].map(to => ({ from: 'root', to, type: 'contains' })) };
  assert.deepEqual([...downstreamOf(graph, 'root')].sort(), ['alt', 'odd', 'root', 'storage'], 'a sibling alternative follows the first idea; its own does not; a malformed record is an ordinary child');
  assert.deepEqual([...downstreamOf(graph, 'storage')], ['storage'], 'nor does its original reach it');
});

test('the scenario names the preferred alternative, shortens a long question, and has no answer for a copy that is gone', async () => {
  const ctx = await setup();
  let { map, storage } = await exploreStorage(ctx);
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A year of notes.' });
  const second = map.nodes.find(node => node.title === 'What if: A year of notes.');
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: second.id });
  const cache = map.nodes.find(node => node.title === 'Cache');
  assert.equal(scenarioForPacket(map, cache).scenario.alternativeAnswer, 'A year of notes.', 'the one preferred');
  const long = structuredClone(map), origin = long.nodes.find(node => node.id === storage.id);
  origin.questions[0].text = 'How much? '.repeat(100);
  long.nodes.find(node => node.id === second.id).questions = [];
  const scenario = scenarioForPacket(long, long.nodes.find(node => node.id === second.id)).scenario;
  assert.equal(scenario.question.length, 300); assert.equal(scenario.alternativeAnswer, null, 'no copy, no answer: null, not empty');
});

test('restoring a branch keeps the choice as it is now, even when that is none', async () => {
  const ctx = await setup();
  let { map, storage } = await exploreStorage(ctx);
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  const alternative = map.nodes.find(node => node.alternativeOf?.nodeId === storage.id);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: storage.id, preferred: alternative.id });
  const [version, before] = (await ctx.store.versions.list(map.id)).versions;
  map = await ctx.act({ type: 'restore-version', version: before.id, undo: true }); // Undo: no choice at all now.
  assert.equal('scenarioPreference' in map.nodes.find(node => node.id === storage.id), false);
  map = await ctx.act({ type: 'suggest', nodeId: storage.id, title: 'Late idea', body: 'Added after the version.' });
  const preview = await previewBranchRestore(ctx.store, map.id, version.id, { nodeId: storage.id });
  map = await ctx.act({ type: 'restore-branch', nodeId: storage.id, version: version.id, previewHash: preview.hash });
  assert.equal(map.nodes.some(node => node.title === 'Late idea'), false);
  assert.equal('scenarioPreference' in map.nodes.find(node => node.id === storage.id), false, 'the version\'s choice does not come back');
});
