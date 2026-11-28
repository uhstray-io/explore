import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { versionLabel } from '../skills/explore/assets/workspace-view.js';
import { scenarioGroup, scenarioOf, scenarioTag, compareAlternatives, whatIfItem, whatIfEditorHtml, whatIfRequest, scenarioHtml, compareHtml, alternativeClick } from '../skills/explore/assets/alternatives.js';

// "What if" alternatives (E3, #22). Illustrative fixtures only, never ideas/.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
// A map whose root asked three questions; the first two are answered, so the root still waits on the third.
async function setup() {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'what-if-')), 'ideas'));
  let map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const run = await store.claim('agent', map.id);
  map = await store.complete(map.id, run.jobId, run.claimKey, { summary: 'Sync is the hard part.', body: 'Phones keep notes locally.', questions: ['Who edits notes?', 'How often do teams sync?', 'Which phones?'], suggestions: [{ title: 'Storage', body: 'What lives on the phone.' }] });
  const act = async input => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input }, { actor: { name: 'Ben' } });
  const [who, often, phones] = map.nodes[0].questions;
  await act({ type: 'answer', nodeId: map.rootId, questionId: who.id, answer: 'The field team.' });
  map = await act({ type: 'answer', nodeId: map.rootId, questionId: often.id, answer: 'Once a day.' });
  return { store, map, act, root: map.nodes[0], who, often, phones };
}
const whatIf = (ctx, answer = 'Every hour.', extra = {}) => ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.often.id, answer, ...extra });
const others = (map, id) => JSON.stringify(map.nodes.filter(node => node.id !== id));

test('a what-if leaves the original exactly as it is, copies the answers up to that question, and is queued at once', async () => {
  const ctx = await setup(), before = await ctx.store.get(ctx.map.id);
  const map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf);
  assert.equal(others(map, alternative.id), JSON.stringify(before.nodes), 'the original, its answers, findings, review state and everything below: unchanged, nothing flagged');
  assert.deepEqual(alternative.alternativeOf, { nodeId: ctx.map.rootId, questionId: ctx.often.id });
  assert.deepEqual([alternative.parentId, alternative.kind, alternative.prompt, alternative.status], [ctx.map.rootId, 'idea', ctx.root.prompt, 'queued'], 'the first idea\'s alternative is its child');
  assert.deepEqual(alternative.questions.map(q => [q.text, q.answer, q.copiedFrom.questionId]), [['Who edits notes?', 'The field team.', ctx.who.id], ['How often do teams sync?', 'Every hour.', ctx.often.id]], 'earlier answers verbatim; later questions not copied');
  assert.ok(alternative.questions.every(q => !ctx.root.questions.some(original => original.id === q.id)), 'new ids');
  assert.equal(map.history.filter(event => event.type === 'alternative-suggested').length, 1); assert.equal(versionLabel({ labels: ['alternative-suggested'] }), 'What-if alternative added');
  const packet = await ctx.store.claim('agent', map.id);
  assert.equal(packet.selected.id, alternative.id);
  assert.deepEqual(packet.scenario, { question: 'How often do teams sync?', originalAnswer: 'Once a day.', alternativeAnswer: 'Every hour.', preferred: null });
  assert.match(packet.instruction, /This is a hypothetical alternative\. Explore as if the user had answered this way/);
  assert.deepEqual(validateMap(await ctx.store.get(map.id)).errors, []);
});

test('beside an idea that is not the first one, the alternative is its sibling, and work below an alternative is in the scenario too', async () => {
  const ctx = await setup();
  let map = await ctx.act({ type: 'activate', nodeId: ctx.map.nodes.find(node => node.title === 'Storage').id });
  let run = await ctx.store.claim('agent', map.id);
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A week fits.', body: 'Fixture.', questions: ['How much storage?'] });
  const storage = map.nodes.find(node => node.title === 'Storage');
  map = await ctx.act({ type: 'answer', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A week of notes.' });
  if (map.nodes.find(node => node.id === storage.id).status === 'queued') { run = await ctx.store.claim('agent', map.id); map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A week fits.', body: 'Fixture.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); }
  map = await ctx.act({ type: 'fork-alternative', nodeId: storage.id, questionId: storage.questions[0].id, answer: 'A month of notes.' });
  const alternative = map.nodes.find(node => node.alternativeOf?.nodeId === storage.id);
  assert.equal(alternative.parentId, ctx.map.rootId, 'a sibling of the original');
  run = await ctx.store.claim('agent', map.id);
  assert.equal(run.selected.id, alternative.id);
  map = await ctx.store.complete(map.id, run.jobId, run.claimKey, { summary: 'A month needs compression.', body: 'Fixture.', suggestions: [{ title: 'Compression', body: 'How to fit a month.' }] });
  map = await ctx.act({ type: 'activate', nodeId: map.nodes.find(node => node.title === 'Compression').id });
  run = await ctx.store.claim('agent', map.id);
  assert.equal(run.selected.title, 'Compression');
  assert.deepEqual(run.scenario, { question: 'How much storage?', originalAnswer: 'A week of notes.', alternativeAnswer: 'A month of notes.', preferred: null }, 'below an alternative too');
  const tag = id => run.context.find(entry => entry.id === id)?.scenario ?? null;
  assert.equal(tag(alternative.id), 'alternative'); assert.equal(tag(storage.id), null, 'the original, with nothing chosen, is the user\'s actual answer');
});

test('an unanswered, superseded or unchanged answer, a sixth alternative and an alternative of an alternative are refused', async () => {
  const ctx = await setup();
  await assert.rejects(ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.phones.id, answer: 'Older Android.' }), error => error.status === 409 && /saved, current answer/.test(error.message));
  await assert.rejects(whatIf(ctx, 'Once a day.'), /needs a different answer/);
  await assert.rejects(whatIf(ctx, '   '), /required/i);
  for (let i = 1; i <= 5; i++) await whatIf(ctx, `Every ${i} hours.`);
  await assert.rejects(whatIf(ctx, 'Every 6 hours.'), error => error.status === 409 && /at most 5 alternatives/.test(error.message));
  const map = await ctx.store.get(ctx.map.id), alternative = map.nodes.find(node => node.alternativeOf);
  await assert.rejects(ctx.act({ type: 'fork-alternative', nodeId: alternative.id, questionId: alternative.questions[1].id, answer: 'Never.' }), /already an alternative/);
  const superseded = structuredClone(map); superseded.nodes[0].questions[0].supersededAt = '2026-11-28T00:00:00.000Z';
  await ctx.store.save(superseded);
  await assert.rejects(ctx.act({ type: 'fork-alternative', nodeId: ctx.map.rootId, questionId: ctx.who.id, answer: 'Everyone.' }), /saved, current answer/);
});

test('a preference can be set, changed and cleared without changing any answer or finding', async () => {
  const ctx = await setup();
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf), content = m => JSON.stringify(m.nodes.map(({ scenarioPreference, ...node }) => node));
  const before = content(map);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: alternative.id, reason: 'Hourly fits the field team.' });
  assert.deepEqual([map.nodes[0].scenarioPreference.preferred, map.nodes[0].scenarioPreference.reason], [alternative.id, 'Hourly fits the field team.']);
  assert.equal(scenarioGroup(map, alternative).preferred, alternative.id); assert.equal(scenarioTag(map, map.nodes[0]).scenario, 'unchosen'); assert.equal(scenarioTag(map, alternative).scenario, 'preferred');
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: ctx.map.rootId });
  assert.equal(scenarioGroup(map, alternative).preferred, ctx.map.rootId); assert.equal('reason' in map.nodes[0].scenarioPreference, false);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: null });
  assert.equal(scenarioGroup(map, alternative).preferred, null);
  assert.equal(content(map), before, 'no answer, finding, review state or flag changed');
  await assert.rejects(ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: 'node-other000' }), /original or one of its alternatives/);
  await assert.rejects(ctx.act({ type: 'prefer-alternative', nodeId: alternative.id, preferred: alternative.id }), /original idea of a "what if"/);
  assert.equal(versionLabel({ labels: ['alternative-preferred'] }), 'Current direction chosen');
});

test('compare reads saved data only; briefs keep alternatives apart from the current direction', async () => {
  const ctx = await setup();
  let map = await whatIf(ctx);
  const alternative = map.nodes.find(node => node.alternativeOf), saved = JSON.stringify(map);
  const comparison = compareAlternatives(map, ctx.map.rootId, alternative.id);
  assert.equal(JSON.stringify(map), saved, 'nothing written');
  assert.equal(comparison.question, 'How often do teams sync?');
  assert.deepEqual(comparison.sides.map(side => [side.role, side.answer, side.status, side.openQuestions, side.current]), [['original', 'Once a day.', 'awaiting-answer', 1, false], ['alternative', 'Every hour.', 'queued', 0, false]]);
  assert.equal(comparison.sides[0].directions, 2, 'Storage and the alternative are below the first idea');
  assert.equal(compareAlternatives(map, ctx.map.rootId, map.nodes.find(node => node.title === 'Storage').id), null, 'not one group');
  let sections = Object.fromEntries(mapBrief(map).sections.map(section => [section.id, section]));
  assert.deepEqual(sections['undecided-alternatives'].items.map(item => [item.nodeId, item.text]), [[ctx.map.rootId, 'Original answer: Once a day.'], [alternative.id, 'What if: Every hour.']]);
  assert.equal(sections.alternatives.total, 0);
  map = await ctx.act({ type: 'prefer-alternative', nodeId: ctx.map.rootId, preferred: ctx.map.rootId });
  sections = Object.fromEntries(mapBrief(map).sections.map(section => [section.id, section]));
  assert.deepEqual(sections.alternatives.items.map(item => item.nodeId), [alternative.id], 'only what is not the current direction'); assert.equal(sections['undecided-alternatives'].total, 0);
});

test('maps without these fields load unchanged; the UI offers what if only on an original\'s saved answers, and only shows in history', () => {
  const plain = { nodes: [{ id: 'node-a', title: 'A', questions: [], sources: [] }] };
  assert.equal(scenarioGroup(plain, plain.nodes[0]), null); assert.equal(scenarioOf(plain, plain.nodes[0]), null); assert.deepEqual(scenarioTag(plain, plain.nodes[0]), {});
  assert.equal(scenarioHtml(plain, plain.nodes[0], { esc, live: true }), '');
  const question = { id: 'q-1', text: 'How often?', answer: 'Daily.' }, origin = { id: 'node-a', title: 'Notes <a>', questions: [question], sources: [], status: 'explored', reviewState: 'unreviewed', summary: 'S', prompt: 'P', body: 'B' };
  const alternative = { id: 'node-b', parentId: 'node-a', title: 'What if <b>', alternativeOf: { nodeId: 'node-a', questionId: 'q-1' }, questions: [{ id: 'q-2', text: 'How often?', answer: 'Hourly <i>.', copiedFrom: { nodeId: 'node-a', questionId: 'q-1' } }], sources: [], status: 'queued', reviewState: 'unreviewed', summary: 'S2', prompt: 'P', body: 'P' };
  const map = { nodes: [origin, alternative] };
  assert.match(whatIfItem(origin, question, { esc, live: true })[0], /data-what-if="q-1" data-node-id="node-a">What if I'd answered differently\?</);
  assert.deepEqual([whatIfItem(origin, question, { esc, live: false }), whatIfItem(alternative, alternative.questions[0], { esc, live: true }), whatIfItem(origin, { ...question, supersededAt: 'x' }, { esc, live: true })], [[], [], []]);
  assert.equal(whatIfEditorHtml(origin, question, { esc, open: false }), '');
  assert.match(whatIfEditorHtml(origin, question, { esc, open: true, drafts: { 'what-if:q-1': 'Hourly <x>' } }), /<form class="what-if" data-what-if-form="q-1" data-node-id="node-a">[\s\S]*data-draft="what-if:q-1">Hourly &lt;x&gt;<\/textarea>[\s\S]*nothing is flagged[\s\S]*data-what-if-cancel="q-1"/);
  assert.deepEqual(whatIfRequest({ dataset: { whatIfForm: 'q-1' } }, { answer: 'Hourly.' }), { type: 'fork-alternative', input: { questionId: 'q-1', answer: 'Hourly.' } });
  assert.equal(whatIfRequest({ id: 'suggest-form', dataset: {} }, {}), null);
  let html = scenarioHtml(map, alternative, { esc, live: true });
  assert.match(html, /<strong>A what-if alternative<\/strong> · no current direction chosen yet: what if you had answered “Hourly &lt;i&gt;\.”/);
  assert.match(html, /data-compare="node-b" data-with="node-a">Compare with Notes &lt;a&gt;<\/button><button type="button" class="secondary" data-prefer="node-b" data-origin="node-a">Make this the current direction/);
  origin.scenarioPreference = { preferred: 'node-b', at: 'x' };
  html = scenarioHtml(map, alternative, { esc, live: true });
  assert.match(html, /class="scenario current"[\s\S]*your current direction[\s\S]*data-prefer="" data-origin="node-a">No current direction/);
  assert.doesNotMatch(scenarioHtml(map, alternative, { esc, live: false }), /data-compare|data-prefer/, 'history only shows');
  assert.match(scenarioHtml(map, origin, { esc, live: true }), /<strong>The original<\/strong> · not your current direction\./);
  const compared = compareHtml(compareAlternatives(map, 'node-a', 'node-b'), { esc });
  assert.match(compared, /<h3>Notes &lt;a&gt;<\/h3>[\s\S]*<dd>Daily\.<\/dd>[\s\S]*<h3>What if &lt;b&gt;<\/h3><p class="form-note">A what-if alternative · your current direction<\/p>[\s\S]*<dd>Hourly &lt;i&gt;\.<\/dd>/);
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
