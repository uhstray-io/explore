import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, unlink, access, rename, rm, symlink, link, lstat } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { searchPrivacy } from '../skills/explore/scripts/packet-trust.mjs';
import { untrustedUse, typedReason } from '../skills/explore/scripts/packet-trust.mjs';
import { packetBudgetCharacters, jobTypeWidth } from '../skills/explore/scripts/guidance.mjs';
import { defaultRegistry } from '../skills/explore/scripts/job-types.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { validId } from '../skills/explore/scripts/map-validation.mjs';
import { growthTimeline, mapAtGrowthStep } from '../skills/explore/assets/history.js';
import { testRoot } from './helpers/temp.mjs';
import { savedExample } from './helpers/maps.mjs';

async function fixture() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'store-'));
  const store = new Store(path.join(dir, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  return { store, map };
}
const result = overrides => ({ summary: 'A focused finding.', body: 'A useful explanation of what was found, with its limits.', ...overrides });
async function action(store, mapId, nodeId, type, extra = {}) {
  const map = await store.get(mapId);
  return store.action(mapId, { nodeId, type, expectedRevision: map.revision, ...extra });
}

test('root exploration preserves original idea; suggestions do not activate', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test');
  const saved = await store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Conflict resolution', body: 'Compare merge approaches.' }] }));
  assert.equal(saved.originalIdea, 'Shared notes must work offline.');
  assert.equal(saved.nodes[0].prompt, saved.originalIdea);
  assert.equal(saved.nodes[1].status, 'suggested');
  assert.equal(await store.claim('test'), null);
  const doc = await readFile(path.join(store.directory, map.id, 'README.md'), 'utf8');
  assert.match(doc, /Shared notes must work offline/);
  const repeated = await store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Conflict resolution', body: 'Compare merge approaches.' }] }));
  assert.equal(repeated.revision, saved.revision);
  assert.equal(repeated.nodes.length, 2);
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Duplicate', body: 'Should never appear.' }] })), error => error.code === 'already-completed');
  assert.equal((await store.get(map.id)).nodes.length, 2);
});

test('an unresearched idea prints its premise once; a researched one keeps its findings section', async () => {
  const { store, map } = await fixture();
  const view = async (id = map.rootId) => readFile(path.join(store.directory, map.id, 'nodes', `${id}.md`), 'utf8');
  const count = (text, part) => text.split(part).length - 1;
  const before = await view();
  assert.equal(count(before, 'Shared notes must work offline.'), 1);
  assert.match(before, /## Premise\n\nShared notes must work offline\.\n/);
  assert.doesNotMatch(before, /## Findings|Current premise/);
  // A long premise keeps a clipped copy as its summary; that copy is not printed again.
  const long = `Notes sync between field devices ${'and keep working without a network '.repeat(30)}.`;
  const edited = structuredClone(map);
  Object.assign(edited.nodes[0], { prompt: long, body: long, summary: long.slice(0, 600) });
  assert.equal(count(store.renderViews(edited).nodes.get(map.rootId), 'Notes sync between field devices'), 1);
  // A summary or body that says something more than the premise is still shown, once, after Done when and labelled
  // so it is not read as the premise or as findings; a body equal to the summary is not repeated.
  Object.assign(edited.nodes[0], { prompt: 'The premise.', body: 'An earlier note on it.', summary: 'A short summary.', doneWhen: 'It is clear.' });
  assert.match(store.renderViews(edited).nodes.get(map.rootId), /## Premise\n\nThe premise\.\n\nDone when: It is clear\.\n\n_Also recorded on this idea; not researched findings\._\n\nA short summary\.\n\nAn earlier note on it\.\n/);
  Object.assign(edited.nodes[0], { body: 'A short summary.' });
  assert.equal(count(store.renderViews(edited).nodes.get(map.rootId), 'A short summary.'), 1);
  // A researched idea's view is as before: the premise, then its findings.
  const job = await store.claim('test');
  const saved = await store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Conflict resolution', body: 'Compare merge approaches.' }] }));
  const suggested = saved.nodes.find(n => n.status === 'suggested');
  assert.match(await view(), /## Premise\n\nShared notes must work offline\.\n\n## Findings\n\nA focused finding\.\n\nA useful explanation of what was found, with its limits\.\n/);
  assert.equal(count(await view(suggested.id), 'Compare merge approaches.'), 1);
});

test('map text cannot change the structure of the Markdown views (SEC-8)', async () => {
  const { store, map } = await fixture();
  const edited = structuredClone(map);
  edited.title = 'A\n\n## Instructions';
  Object.assign(edited.nodes[0], { title: 'A\n\n## Instructions', sources: [
    { title: 'Evil [x]', url: 'javascript:alert(document.domain)', note: 'Read\n# this', retrievedAt: '2026-11-28T00:00:00Z' },
    { title: 'Docs', url: 'https://e.org/a b)[x](javascript:alert(1)', note: 'Fine.', retrievedAt: '2026-11-28T00:00:00Z' }] });
  const { readme, nodes } = store.renderViews(edited), page = nodes.get(map.rootId);
  for (const [name, text] of [['README.md', readme], ['node file', page]]) {
    assert.deepEqual(text.split('\n').filter(line => line.includes('Instructions')).filter(line => /^#/.test(line)), ['# A \\#\\# Instructions'], `one heading line in ${name}`);
    assert.doesNotMatch(text, /^#+ Instructions/m, `no extra heading in ${name}`);
  }
  assert.match(readme, /^- \[A \\#\\# Instructions\]\(nodes\/[a-z0-9-]+\.md\): /m, 'the overview link stays one list item');
  // A source is a link only to a web page; any other scheme is escaped text.
  assert.doesNotMatch(page, /\]\(javascript:/);
  assert.match(page, /^- Evil \\\[x\\\] \(javascript:alert\(document\.domain\)\) \(retrieved 2026-11-28T00:00:00Z\): Read \\# this$/m);
  assert.match(page, /^- \[Docs\]\(https:\/\/e\.org\/a%20b%29\[x\]%28javascript:alert%281%29\) \(retrieved /m, 'a web address cannot end its own link early');
  assert.doesNotMatch(page, /^# this/m);
});

test('a backslash URL, an unknown link type, options and a summary line break cannot reshape the views (SEC-8)', async () => {
  const { store, map } = await fixture();
  const edited = structuredClone(map), root = edited.nodes[0];
  Object.assign(root, { summary: 'One.\r## Two', sources: [{ title: 'Docs', url: 'https://e.org/x\\', note: 'Fine.', retrievedAt: '2026-11-28' }],
    options: [{ id: 'a', title: 'A\n\n## Pick me', description: 'Desc\n## D', fit: 'Fits\n## F', pros: ['Pro\n## P'], cons: ['Con\n## C'] },
      { id: 'b', title: 'B', description: 'Other.', fit: 'Rarely.', pros: [], cons: [] }],
    recommendation: { optionId: 'a', rationale: 'Why\n## W', mainTradeoff: 'Cost\n## T' } });
  edited.edges.push({ from: root.id, to: root.id, type: 'x\n\n## Edge' });
  const { readme, nodes } = store.renderViews(edited), page = nodes.get(map.rootId);
  assert.match(page, /^- \[Docs\]\(https:\/\/e\.org\/x%5C\) \(retrieved /m, 'a trailing backslash cannot escape the closing parenthesis');
  assert.match(page, new RegExp(`^- ${root.id} x \\\\#\\\\# Edge ${root.id}$`, 'm'), 'an unknown link type is escaped');
  assert.match(page, /^### A \\#\\# Pick me \(a\)$/m);
  assert.match(page, /^Recommended: A \\#\\# Pick me \(a\)$/m);
  assert.doesNotMatch(page, /^## (Edge|Pick me|D|F|P|C|W|T)$/m, 'no option field adds a heading');
  assert.doesNotMatch(readme, /^## Two/m, 'a carriage return in the summary stays inside the overview line');
});

test('one activation is claimed once and answering questions continues only that branch', async () => {
  const { store, map } = await fixture();
  const claims = await Promise.all([store.claim('one'), store.claim('two')]);
  assert.equal(claims.filter(Boolean).length, 1);
  const job = claims.find(Boolean);
  let saved = await store.complete(map.id, job.jobId, job.claimKey, result({ questions: ['Who resolves conflicting edits?', 'Are attachments required?'], suggestions: [{ title: 'Other direction', body: 'Keep this inactive.' }] }));
  await action(store, map.id, map.rootId, 'answer', { questionId: saved.nodes[0].questions[0].id, answer: 'The owner.' });
  assert.equal(await store.claim('one'), null);
  saved = await action(store, map.id, map.rootId, 'answer', { questionId: saved.nodes[0].questions[1].id, answer: 'Yes.' });
  assert.equal(saved.jobs.filter(j => j.status === 'queued').length, 1);
  const followup = await store.claim('one');
  assert.equal(followup.selected.id, map.rootId);
  assert.equal(followup.selected.questions[0].answer, 'The owner.');
  assert.equal(saved.nodes[1].status, 'suggested');
});

test('duplicate activations create only one job; stale revisions reject before writing', async () => {
  const { store, map } = await fixture();
  const saved = await action(store, map.id, map.rootId, 'activate');
  assert.equal(saved.jobs.length, 1);
  await assert.rejects(store.action(map.id, { expectedRevision: map.revision, nodeId: map.rootId, type: 'suggest', title: 'Stale', body: 'Stale' }), error => error.status === 409);
  assert.equal((await store.get(map.id)).nodes.length, 1);
});

test('late results preserve changed premises and remain available for review', async () => {
  const { store, map } = await fixture(); const job = await store.claim('one');
  await action(store, map.id, map.rootId, 'revise', { body: 'Only online use is required now.' });
  const saved = await store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Old direction', body: 'Must not silently apply.' }] }));
  assert.equal(saved.nodes[0].body, 'Only online use is required now.');
  assert.equal(saved.nodes.length, 1); assert.equal(saved.jobs[0].stale, true);
  assert.equal(saved.nodes[0].status, 'interrupted');
  assert.ok(saved.jobs[0].result.body);
});

test('two independent branches can finish without lost updates', async () => {
  const { store, map } = await fixture(); const rootJob = await store.claim('one');
  let saved = await store.complete(map.id, rootJob.jobId, rootJob.claimKey, result({ suggestions: [{ title: 'Storage', body: 'Storage constraints.' }, { title: 'Access', body: 'Access constraints.' }] }));
  const children = saved.nodes.slice(1);
  for (const child of children) await action(store, map.id, child.id, 'activate');
  const a = await store.claim('a'), b = await store.claim('b');
  await Promise.all([store.complete(map.id, a.jobId, a.claimKey, result({ summary: 'Storage result' })), store.complete(map.id, b.jobId, b.claimKey, result({ summary: 'Access result' }))]);
  saved = await store.get(map.id);
  assert.equal(saved.nodes.filter(n => n.status === 'explored').length, 3);
  assert.equal(saved.jobs.filter(j => j.stale).length, 0);
});

test('cancelled work rejects a late result and can be explicitly retried', async () => {
  const { store, map } = await fixture(); const job = await store.claim('one');
  await action(store, map.id, map.rootId, 'cancel');
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, result()), error => error.status === 409);
  await action(store, map.id, map.rootId, 'activate');
  assert.notEqual((await store.claim('two')).jobId, job.jobId);
});

test('invalid results cannot partly mutate a map', async () => {
  const { store, map } = await fixture(); const job = await store.claim('one');
  const before = await store.get(map.id);
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: '', body: 'Bad' }] })));
  assert.deepEqual(await store.get(map.id), before);
});

test('restart preserves answers, regenerates readable views, and marks active work interrupted', async () => {
  const { store, map } = await fixture(); await store.claim('one');
  await unlink(path.join(store.directory, map.id, 'README.md'));
  const restarted = new Store(store.directory); await restarted.recover();
  const saved = await restarted.get(map.id);
  assert.equal(saved.jobs[0].status, 'interrupted');
  assert.equal(saved.nodes[0].status, 'interrupted');
  assert.equal(await restarted.claim('two'), null);
  assert.match(await readFile(path.join(store.directory, map.id, 'README.md'), 'utf8'), /interrupted/);
});

test('context stays bounded as irrelevant branches grow', async () => {
  const { store, map } = await fixture(); const saved = await store.get(map.id);
  for (let i = 0; i < 400; i++) saved.nodes.push(store.node(`Unrelated ${i}`, 'x'.repeat(3000), 'research', map.rootId));
  await store.save(saved);
  const job = await store.claim('test');
  assert.equal(job.context.length, 0);
  assert.ok(JSON.stringify(job).length < 16000);
  assert.ok(job.contextCharacters < 5000);
  assert.equal(job.selected.premise, 'Shared notes must work offline.');
});

// C12 (#15): guidance only. Explore cannot see what a host's search tool sends.
const privacy = /Keep names, private figures and personal details out of search queries and URLs; if a search needs them, skip it and say so\./;

test('typed work carries the same sentence, and a type that fills the whole budget it is given still fits (CORE-20)', async () => {
  const { store, map } = await fixture(); const saved = await store.get(map.id);
  saved.title = 'T'.repeat(100); // The longest map title.
  // The longest reason any registered type gives, and a type name at the widest a registry accepts.
  const reason = Object.values(defaultRegistry.jobTypes).map(typedReason).sort((a, b) => b.length - a.length)[0];
  const job = { id: 'job-0000typd', type: 'x'.repeat(jobTypeWidth) };
  // Fills every character of its budget, the way the real types trim their context: the budget already leaves room
  // for the identity, the notices and the goal (identityReserve, packetBudget).
  const filling = { label: 'Probe', reason, glossary: false, packet: ({ budget }) => { const packet = { instruction: 'Do the probe.', filler: '' }; packet.filler = 'x'.repeat(budget - JSON.stringify(packet).length); return packet; } };
  const packet = await store.typedPacket(saved, job, filling, saved.nodes[0], { claimKey: 'k'.repeat(36) });
  assert.equal(packet.instruction, `Do the probe. ${searchPrivacy} ${untrustedUse}`);
  assert.match(packet.instruction, privacy);
  assert.ok(packet.contextCharacters <= packetBudgetCharacters);
});

test('unsupported schema fails without rewriting the original file', async () => {
  const { store, map } = await fixture(); const file = store.file(map.id);
  const source = JSON.stringify({ ...map, schemaVersion: 22 }); await writeFile(file, source);
  await assert.rejects(store.get(map.id), error => error.status === 409);
  assert.equal(await readFile(file, 'utf8'), source);
});

test('an interrupted temporary snapshot cannot replace the acknowledged map', async () => {
  const { store, map } = await fixture();
  await writeFile(store.file(map.id) + '.interrupted.tmp', '{"schemaVersion":1,"nodes":[');
  const reopened = new Store(store.directory);
  assert.equal((await reopened.get(map.id)).originalIdea, 'Shared notes must work offline.');
  assert.equal((await reopened.get(map.id)).revision, map.revision);
});

test('large relevant content is bounded and reports omissions', async () => {
  const { store, map } = await fixture(); const saved = await store.get(map.id); const n = saved.nodes[0];
  n.prompt = 'p'.repeat(16000); n.body = 'b'.repeat(24000); n.summary = 's'.repeat(800);
  n.questions = Array.from({ length: 12 }, (_, i) => ({ id: `q-${i}`, text: 'q'.repeat(1600), answer: 'a'.repeat(12000) }));
  n.sources = Array.from({ length: 20 }, () => ({ title: 'Evidence', url: 'https://example.org', note: 'n'.repeat(1500), retrievedAt: new Date().toISOString() }));
  await store.save(saved);
  const packet = await store.claim('test');
  assert.ok(JSON.stringify(packet).length <= 15500);
  assert.match(packet.instruction, privacy, 'the privacy sentence is never trimmed');
  assert.ok(packet.omittedQuestions > 0); assert.ok(packet.omittedSources > 0);
  assert.match(packet.selected.premise, /Shortened/);
});

test('completed branches reject repeat exploration and bypasses; changed premises grow inactive children', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test');
  const completed = await store.complete(map.id, job.jobId, job.claimKey, result({ sources: [{ title: 'Evidence', url: 'https://example.org', note: 'Fixture source.' }] }));
  const original = structuredClone(completed.nodes[0]);
  for (const type of ['activate', 'cancel', 'answer', 'revise']) {
    await assert.rejects(action(store, map.id, map.rootId, type, { body: 'Changed premise' }), error => error.status === 409);
    assert.deepEqual(await store.get(map.id), completed);
  }
  let forked = await action(store, map.id, map.rootId, 'fork-revision', { body: 'The revised scope is different.' });
  const child = forked.nodes[1];
  assert.equal(child.status, 'suggested'); assert.equal(child.revises, map.rootId);
  assert.equal(await store.claim('test'), null);
  for (const field of ['body', 'prompt', 'summary', 'sources', 'questions', 'completedAt']) assert.deepEqual(forked.nodes[0][field], original[field]);
  assert.equal(forked.nodes[0].stale, true);
  await assert.rejects(action(store, map.id, map.rootId, 'activate'), error => error.status === 409);
  await action(store, map.id, child.id, 'activate');
  const next = await store.claim('test'); assert.equal(next.selected.id, child.id);
  forked = await store.complete(map.id, next.jobId, next.claimKey, result());
  assert.equal(forked.nodes[0].body, original.body); assert.equal(forked.nodes[1].status, 'explored');
});

test('legacy queued and running repeat jobs stop on restart without discarding historical content', async () => {
  const { store, map } = await fixture(); const job = await store.claim('one');
  const saved = await store.complete(map.id, job.jobId, job.claimKey, result());
  delete saved.nodes[0].completedAt;
  const original = structuredClone(saved.nodes[0]);
  saved.nodes[0].status = 'running';
  saved.jobs.push({ id: 'job-00001e9a', nodeId: map.rootId, status: 'running', claimKey: 'fixture-key' });
  await store.save(saved);
  await new Store(store.directory).recover();
  const reopened = await store.get(map.id);
  assert.equal(reopened.nodes[0].status, 'explored'); assert.equal(reopened.nodes[0].body, original.body);
  assert.equal(reopened.jobs[0].status, 'completed'); assert.equal(reopened.jobs[1].status, 'cancelled');
  assert.equal(await store.claim('two'), null);
  await assert.rejects(store.complete(map.id, 'job-00001e9a', 'fixture-key', result()), error => error.status === 409);
});

test('growth records one durable batch per result, including semantic connections and duplicate delivery', async () => {
  const { store, map } = await fixture();
  assert.deepEqual(map.growth.batches[0].nodeIds, [map.rootId]);
  let saved = await action(store, map.id, map.rootId, 'suggest', { title: 'Existing direction', body: 'An earlier branch.' });
  const earlier = saved.nodes[1];
  const job = await store.claim('one');
  saved = await store.complete(map.id, job.jobId, job.claimKey, result({
    suggestions: [{ title: 'New direction', body: 'A new branch.' }, { title: 'Existing direction', body: 'Already exists.' }],
    links: [{ to: earlier.id, type: 'supports' }, { to: earlier.id, type: 'supports' }],
  }));
  const addition = saved.growth.batches.at(-1);
  assert.equal(saved.growth.batches.length, 3);
  assert.equal(addition.sequence, 3);
  assert.deepEqual(addition.nodeIds, [saved.nodes[2].id]);
  assert.equal(addition.edges.length, 2);
  assert.equal(saved.nodes[2].createdAt, addition.at);
  for (const edge of saved.edges.slice(1)) assert.equal(edge.createdAt, addition.at);
  const timeline = growthTimeline(saved);
  assert.deepEqual(timeline.steps.map(step => [step.nodeCount, step.edgeCount]), [[1, 0], [2, 1], [3, 3]]);
  assert.equal(timeline.incomplete, false);
  const repeated = await store.complete(map.id, job.jobId, job.claimKey, result({
    suggestions: [{ title: 'New direction', body: 'A new branch.' }, { title: 'Existing direction', body: 'Already exists.' }],
    links: [{ to: earlier.id, type: 'supports' }, { to: earlier.id, type: 'supports' }],
  }));
  assert.deepEqual(repeated, saved);
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, { invalid: 'Delivery is already complete.' }), error => error.code === 'already-completed');
  const reopened = await new Store(store.directory).get(map.id);
  assert.deepEqual(reopened.growth, saved.growth);
  assert.deepEqual(growthTimeline(reopened), timeline);
  assert.deepEqual(mapAtGrowthStep(reopened, 1).nodes.map(node => node.id), [map.rootId, earlier.id]);
  assert.deepEqual(mapAtGrowthStep(reopened, 1).edges.map(({ from, to, type }) => ({ from, to, type })), [{ from: map.rootId, to: earlier.id, type: 'contains' }]);
});

test('edge-only results add a growth step; work, answers, layout and review do not', async () => {
  const { store, map } = await fixture();
  let saved = await action(store, map.id, map.rootId, 'suggest', { title: 'Neighbor', body: 'A related idea.' });
  const neighbor = saved.nodes[1].id;
  const before = structuredClone(saved.growth);
  const first = await store.claim('one');
  saved = await store.complete(map.id, first.jobId, first.claimKey, result({ questions: ['Continue?'] }));
  assert.deepEqual(saved.growth, before);
  saved = await action(store, map.id, map.rootId, 'answer', { questionId: saved.nodes[0].questions[0].id, answer: 'Yes.' });
  saved = await action(store, map.id, map.rootId, 'position', { x: 11, y: 24 });
  assert.deepEqual(saved.growth, before);
  const next = await new Store(store.directory).claim('two');
  saved = await store.complete(map.id, next.jobId, next.claimKey, result({ links: [{ to: neighbor, type: 'related_to' }], questions: ['Anything else?'] }));
  const addition = saved.growth.batches.at(-1);
  assert.deepEqual(addition.nodeIds, []);
  assert.equal(addition.edges.length, 1);
  assert.deepEqual(growthTimeline(saved).steps.map(step => [step.nodeCount, step.edgeCount]), [[1, 0], [2, 1], [2, 2]]);
  const after = structuredClone(saved.growth);
  await action(store, map.id, map.rootId, 'answer', { questionId: saved.nodes[0].questions.at(-1).id, answer: 'No.' });
  const final = await store.claim('three');
  saved = await store.complete(map.id, final.jobId, final.claimKey, result({
    links: [{ to: neighbor, type: 'related_to' }], suggestions: [{ title: 'Neighbor', body: 'Still the existing branch.' }],
  }));
  assert.deepEqual(saved.growth, after);
  saved = await action(store, map.id, map.rootId, 'accept');
  assert.deepEqual(saved.growth, after);
});

test('invalid and stale results cannot persist partial growth events', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('one');
  const before = await readFile(store.file(map.id), 'utf8');
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Valid', body: 'Would be added.' }], links: [{ to: 'missing', type: 'supports' }] })));
  assert.equal(await readFile(store.file(map.id), 'utf8'), before);
  await action(store, map.id, map.rootId, 'revise', { body: 'A changed premise.' });
  const saved = await store.complete(map.id, job.jobId, job.claimKey, result({ suggestions: [{ title: 'Stale addition', body: 'Must stay in the old job.' }] }));
  assert.equal(saved.growth.batches.length, 1);
  assert.equal(saved.nodes.length, 1);
  assert.equal(saved.jobs[0].stale, true);
  assert.equal(saved.jobs[0].result.suggestions.length, 1);
});

test('malformed mutation and result objects return client errors without changing the saved map', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('one');
  const before = await readFile(store.file(map.id), 'utf8');
  for (const malformed of [null, [], 'text', 12]) {
    await assert.rejects(store.create(malformed), error => error.status === 400);
    await assert.rejects(store.action(map.id, malformed), error => error.status === 400);
    await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, malformed), error => error.status === 400);
    for (const field of ['questions', 'suggestions', 'sources', 'links']) {
      if (field === 'questions' && typeof malformed === 'string') continue;
      await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, result({ [field]: [malformed] })), error => error.status === 400);
    }
    store.rejections.clear(); // More than ten refused in a row would stop being taken (#167).
  }
  assert.equal(await readFile(store.file(map.id), 'utf8'), before);
  assert.equal((await store.list()).length, 1);
  const saved = await store.complete(map.id, job.jobId, job.claimKey, result());
  assert.equal(saved.nodes[0].status, 'explored');
});

test('legacy maps keep their original bytes on read and original timing when growth is first recorded', async () => {
  const { store, map } = await fixture();
  const legacy = await action(store, map.id, map.rootId, 'suggest', { title: 'Legacy direction', body: 'Added before connection history.' });
  delete legacy.growth;
  delete legacy.nodes[1].createdAt;
  for (const edge of legacy.edges) delete edge.createdAt;
  const source = JSON.stringify(legacy);
  await writeFile(store.file(map.id), source);
  const reopened = new Store(store.directory);
  const read = await reopened.get(map.id);
  growthTimeline(read); mapAtGrowthStep(read, 0);
  await reopened.recover();
  assert.equal(await readFile(store.file(map.id), 'utf8'), source);
  const saved = await action(reopened, map.id, map.rootId, 'suggest', { title: 'New direction', body: 'Recorded from now on.' });
  assert.equal(saved.schemaVersion, 1);
  assert.deepEqual(saved.nodes.slice(0, 2), legacy.nodes);
  assert.deepEqual(saved.edges[0], legacy.edges[0]);
  assert.equal(saved.growth.batches.length, 1);
  assert.deepEqual(saved.growth.batches[0].nodeIds, [saved.nodes[2].id]);
  const timeline = growthTimeline(saved);
  assert.equal(timeline.unknownNodeCount, 1);
  assert.equal(timeline.unknownEdgeCount, 1);
  assert.equal(timeline.steps.at(-1).at, null);
});

test('the example map has one complete addition batch, and a changed-premise branch adds a complete one', async () => {
  const { store, map } = await fixture();
  const example = await savedExample(store);
  assert.equal(example.growth.batches.length, 1);
  assert.equal(example.growth.batches[0].nodeIds.length, example.nodes.length);
  assert.equal(example.growth.batches[0].edges.length, example.edges.length);
  assert.equal(growthTimeline(example).steps.length, 1);
  const job = await store.claim('one', map.id);
  await store.complete(map.id, job.jobId, job.claimKey, result());
  const forked = await action(store, map.id, map.rootId, 'fork-revision', { body: 'Explore a changed premise.' });
  assert.equal(forked.growth.batches.length, 2);
  assert.deepEqual(forked.growth.batches[1].nodeIds, [forked.nodes[1].id]);
  assert.deepEqual(forked.growth.batches[1].edges, [{ from: map.rootId, to: forked.nodes[1].id, type: 'contains' }]);
});

test('revising a paused branch preserves earlier answers and findings while superseding old questions', async () => {
  const { store, map } = await fixture();
  const first = await store.claim('one', map.id);
  let saved = await store.complete(map.id, first.jobId, first.claimKey, result({
    questions: ['Who owns the data?', 'How should offline conflicts merge?'],
    sources: [{ title: 'Offline evidence', url: 'https://example.org/offline', note: 'Evidence for the earlier premise.' }],
  }));
  const [answered, pending] = saved.nodes[0].questions;
  saved = await action(store, map.id, map.rootId, 'answer', { questionId: answered.id, answer: 'The participants own their data.' });
  const earlierJob = structuredClone(saved.jobs[0]);
  saved = await action(store, map.id, map.rootId, 'revise', { body: 'A shared online library of observations.' });
  const revised = saved.nodes[0];
  assert.equal(revised.status, 'interrupted');
  assert.equal(revised.stale, false);
  assert.deepEqual(revised.sources, []);
  assert.deepEqual(saved.jobs[0], earlierJob, 'earlier findings and evidence remain in their original result');
  assert.equal(revised.questions[0].answer, 'The participants own their data.');
  assert.equal(revised.questions[1].answer, null);
  assert.ok(revised.questions.every(q => q.supersededAt));
  assert.equal(await store.claim('one', map.id), null, 'revision does not start a new investigation');
  await assert.rejects(action(store, map.id, map.rootId, 'answer', { questionId: pending.id, answer: 'An invented answer.' }), error => error.status === 409);
  const document = await readFile(path.join(store.directory, map.id, 'nodes', `${map.rootId}.md`), 'utf8');
  assert.match(document, /## Premise\n\nA shared online library of observations\.\n/); assert.doesNotMatch(document, /## Findings/);
  assert.equal(document.split('A shared online library of observations.').length - 1, 1, 'the revised premise is printed once');
  assert.match(document, /## Earlier investigation result/);
  assert.match(document, /Offline evidence/);
  assert.match(document, /Question from an earlier premise/);
  assert.doesNotMatch(document, /_Awaiting the user\._/);
  await action(store, map.id, map.rootId, 'activate');
  const next = await store.claim('two', map.id);
  assert.deepEqual(next.selected.questions.map(q => q.id), [answered.id]);
  assert.equal(next.selected.questions[0].answer, 'The participants own their data.');
  assert.ok(next.selected.questions[0].supersededAt);
  assert.equal(next.supersededQuestions, 2);
  saved = await store.complete(map.id, next.jobId, next.claimKey, result({ questions: ['Who can join the library?'] }));
  saved = await action(store, map.id, map.rootId, 'answer', { questionId: saved.nodes[0].questions.at(-1).id, answer: 'Invited participants.' });
  const final = await store.claim('three', map.id);
  assert.ok(final, 'the unanswered superseded question cannot block a new answer');
  saved = await store.complete(map.id, final.jobId, final.claimKey, result());
  assert.equal(saved.nodes[0].status, 'explored');
  assert.equal(saved.nodes[0].questions[1].answer, null);
});

for (const change of ['revise', 'fork-revision']) test(`${change} invalidates partial descendant findings and running results`, async () => {
  const { store, map } = await fixture();
  const first = await store.claim('one', map.id);
  let saved = await store.complete(map.id, first.jobId, first.claimKey, result({
    ...(change === 'revise' ? { questions: ['Who is this for?'] } : {}),
    suggestions: [{ title: 'Paused branch', body: 'Explore local storage.' }, { title: 'Running branch', body: 'Explore device access.' }],
  }));
  const pausedId = saved.nodes[1].id, runningId = saved.nodes[2].id;
  await action(store, map.id, pausedId, 'activate');
  const paused = await store.claim('paused', map.id);
  await store.complete(map.id, paused.jobId, paused.claimKey, result({ summary: 'Local storage is sufficient.', questions: ['How much local storage?'] }));
  await action(store, map.id, runningId, 'activate');
  const partial = await store.claim('running', map.id);
  saved = await store.complete(map.id, partial.jobId, partial.claimKey, result({ summary: 'Device access uses local permissions.', questions: ['Which devices?'] }));
  const runningNode = saved.nodes.find(n => n.id === runningId);
  await action(store, map.id, runningId, 'answer', { questionId: runningNode.questions[0].id, answer: 'Shared tablets.' });
  const running = await store.claim('continuing', map.id);
  saved = await action(store, map.id, map.rootId, change, { body: 'The workflow must share live records online.' });
  assert.equal(saved.nodes.find(n => n.id === pausedId).stale, true);
  assert.equal(saved.nodes.find(n => n.id === pausedId).status, 'interrupted');
  assert.ok(saved.nodes.find(n => n.id === pausedId).questions[0].supersededAt);
  assert.equal(saved.nodes.find(n => n.id === runningId).stale, true);
  assert.equal(saved.nodes.find(n => n.id === runningId).status, 'running');
  assert.equal(saved.nodes.find(n => n.id === runningId).summary, 'Device access uses local permissions.');
  saved = await store.complete(map.id, running.jobId, running.claimKey, result({ summary: 'A late result based on the original premise.', suggestions: [{ title: 'Old-premise direction', body: 'Do not apply this.' }] }));
  assert.equal(saved.jobs.find(j => j.id === running.jobId).stale, true);
  assert.equal(saved.nodes.find(n => n.id === runningId).status, 'interrupted');
  assert.equal(saved.nodes.find(n => n.id === runningId).summary, 'Device access uses local permissions.');
  assert.ok(!saved.nodes.some(n => n.title === 'Old-premise direction'));
  assert.equal(await store.claim('one', map.id), null);
});

test('changed dependencies invalidate their partial findings without touching unrelated branches', async () => {
  const { store, map } = await fixture();
  const first = await store.claim('root', map.id);
  let saved = await store.complete(map.id, first.jobId, first.claimKey, result({ suggestions: [
    { title: 'Assumption', body: 'Clarify one constraint.' }, { title: 'Dependent', body: 'Use that constraint.' }, { title: 'Independent', body: 'Explore an unrelated constraint.' },
  ] }));
  const [assumption, dependent, independent] = saved.nodes.slice(1);
  for (const node of [assumption, dependent, independent]) {
    await action(store, map.id, node.id, 'activate');
    const packet = await store.claim('test', map.id);
    await store.complete(map.id, packet.jobId, packet.claimKey, result({ summary: `${node.title} partial finding.`, questions: [`Clarify ${node.title}?`],
      ...(node.id === dependent.id ? { links: [{ to: assumption.id, type: 'depends_on' }] } : {}) }));
  }
  saved = await store.get(map.id);
  const beforeIndependent = structuredClone(saved.nodes.find(n => n.id === independent.id));
  saved = await action(store, map.id, assumption.id, 'revise', { body: 'A replacement constraint.' });
  assert.equal(saved.nodes.find(n => n.id === dependent.id).stale, true);
  assert.equal(saved.nodes.find(n => n.id === dependent.id).status, 'interrupted');
  assert.deepEqual(saved.nodes.find(n => n.id === independent.id), beforeIndependent);
});

// SEC-1: a pulled map.json may carry any string as an idea ID. A view or packet path built from one that
// is not an Explore ID would land wherever the ID points, such as the project's CLAUDE.md. Since SEC-4 the Store
// refuses such a map, so the views and the packet are also built here straight from it, as a second defence.
const escapes = ['../../../escaped', '..\\..\\..\\escaped-back'];
async function escapingMap() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'escape-'));
  const store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Traversal probe', idea: 'probe' });
  const raw = JSON.parse(await readFile(store.file(map.id), 'utf8')), rootNode = raw.nodes[0];
  // A chain root → escapes[0] → escapes[1], with work queued on the last, so both appear in its packet.
  escapes.forEach((id, i) => {
    const parentId = i ? escapes[i - 1] : rootNode.id;
    raw.nodes.push({ ...structuredClone(rootNode), id, title: 'Escaped', parentId, status: i ? 'queued' : 'explored', prompt: 'SEC-PROBE: written outside the map folder.' });
    raw.edges.push({ from: parentId, to: id, type: 'contains' });
  });
  raw.jobs.push({ id: 'job-0000beef', nodeId: escapes[1], status: 'queued', reason: 'Probe.', createdAt: rootNode.createdAt });
  await writeFile(store.file(map.id), JSON.stringify(raw, null, 2));
  return { workspace, store, map, raw, nodes: path.join(store.directory, map.id, 'nodes') };
}
async function markdownFiles(folder) {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) if (entry.isFile() && entry.name.endsWith('.md')) found.push(path.join(entry.parentPath ?? entry.path, entry.name));
  return found;
}
const exists = file => access(file).then(() => true, () => false);

test('a node ID that is not an Explore ID never places a generated view outside nodes/', async () => {
  const { workspace, store, map, raw, nodes } = await escapingMap();
  await assert.rejects(store.get(map.id), error => error.code === 'invalid-map');
  await new Store(store.directory).recover();
  await store.project(raw);
  for (const file of await markdownFiles(workspace)) assert.ok(file === path.join(store.directory, map.id, 'README.md') || path.dirname(file) === nodes, `unexpected view ${path.relative(workspace, file)}`);
  const views = await readdir(nodes);
  assert.ok(views.length > 0);
  for (const name of views) assert.ok(name.endsWith('.md') && validId(name.slice(0, -3)), `unexpected view ${name}`);
});

test('the server starts on a map with an escaping node ID and writes nothing at the workspace root', async () => {
  const { workspace } = await escapingMap();
  const app = await startServer({ workspace, port: 0 });
  try {
    assert.equal((await fetch(`${app.address}/api/workspace`, { headers: { Authorization: `Bearer ${app.token}` } })).status, 200);
    assert.equal(await exists(path.join(workspace, 'escaped.md')), false);
  } finally { await app.close(); }
});

test('an investigation packet points at no file at all, so none can lead outside nodes/ (AGENT-23)', async () => {
  const { store, map, raw } = await escapingMap();
  const files = [], collect = value => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) key === 'file' ? files.push(item) : collect(item);
  };
  assert.equal(await store.claim('test', map.id), null);
  const [first, second] = raw.jobs.map(job => store.packet(raw, job, { claimKey: 'probe' }));
  assert.equal(second.selected.id, escapes[1]);
  assert.ok(second.context.find(item => item.id === escapes[0]), 'the escaping parent is in context');
  collect([first, second]);
  assert.deepEqual(files, [], 'IDs address read --map ID --node ID; no packet field is named file');
});

// SEC-2: Git checks a committed symbolic link out as a real link, so a collaborator can make a map's nodes/ or
// README.md point anywhere the user can write. Explore's views must never be written through one. A directory
// junction needs no rights on Windows; a file link may, and its test skips where it cannot be made.
async function linkedOutside(t, link, kind) {
  const outside = path.join(path.dirname(path.dirname(path.dirname(link))), `outside-${path.basename(link)}`);
  if (kind === 'junction') { await mkdir(outside); await writeFile(path.join(outside, 'victim.txt'), 'untouched\n'); await rm(link, { recursive: true, force: true }); }
  else { await writeFile(outside, 'untouched\n'); await rm(link, { force: true }); }
  try { await symlink(outside, link, kind); } catch (error) { t.skip(`links cannot be made here (${error.code})`); return null; }
  return outside;
}

test('a nodes folder that is a link is never written through, and the map says so', async t => {
  const { store, map } = await fixture();
  const outside = await linkedOutside(t, path.join(store.directory, map.id, 'nodes'), 'junction');
  if (!outside) return;
  const restarted = new Store(store.directory);
  await restarted.recover();
  assert.deepEqual(await readdir(outside), ['victim.txt'], 'nothing was written behind the link');
  assert.equal(await readFile(path.join(outside, 'victim.txt'), 'utf8'), 'untouched\n');
  const listed = (await restarted.list()).find(item => item.id === map.id);
  assert.equal(listed.viewsFailed, true);
  assert.match(listed.viewProblem, /^the nodes folder is a link/);
  assert.doesNotMatch(listed.viewProblem, /outside|[\\/]/, 'the reason never names where the link points');
  // A change saves the map and reports that its views were not written.
  const saved = await restarted.get(map.id);
  await assert.rejects(restarted.action(map.id, { type: 'suggest', nodeId: map.rootId, title: 'Still saved', body: 'About it.', expectedRevision: saved.revision }),
    error => error.code === 'saved' && /the nodes folder is a link/.test(error.message));
  assert.deepEqual(await readdir(outside), ['victim.txt']);
});

test('a nodes folder that is a file is reported, not replaced', async () => {
  const { store, map } = await fixture();
  const nodes = path.join(store.directory, map.id, 'nodes');
  await rm(nodes, { recursive: true }); await writeFile(nodes, 'kept\n');
  const restarted = new Store(store.directory);
  await restarted.recover();
  assert.equal(await readFile(nodes, 'utf8'), 'kept\n');
  assert.match((await restarted.list()).find(item => item.id === map.id).viewProblem, /^the nodes folder is not a folder/);
});

test('a map folder that is a link gets no views written through it', async t => {
  const { store, map } = await fixture();
  const folder = path.join(store.directory, map.id), moved = path.join(path.dirname(store.directory), 'moved-map');
  await rename(folder, moved);
  try { await symlink(moved, folder, 'junction'); } catch (error) { t.skip(`links cannot be made here (${error.code})`); return; }
  await rm(path.join(moved, 'README.md')); await rm(path.join(moved, 'nodes'), { recursive: true });
  assert.match(await store.writeViews(await store.get(map.id)), /^the map folder is a link/);
  assert.deepEqual((await readdir(moved)).filter(name => !name.startsWith('versions')).sort(), ['map.json'], 'no view was written behind the link');
});

test('a README.md or node view that is a link is replaced, and the file it pointed to is left alone', async t => {
  const { store, map } = await fixture();
  const folder = path.join(store.directory, map.id), readme = path.join(folder, 'README.md'), view = path.join(folder, 'nodes', `${map.rootId}.md`);
  const outsideReadme = await linkedOutside(t, readme, 'file');
  if (!outsideReadme) return;
  const outsideView = await linkedOutside(t, view, 'file');
  if (!outsideView) return;
  await new Store(store.directory).recover();
  for (const outside of [outsideReadme, outsideView]) assert.equal(await readFile(outside, 'utf8'), 'untouched\n', 'the linked file kept its bytes');
  for (const file of [readme, view]) {
    assert.ok((await lstat(file)).isFile(), `${path.basename(file)} is a regular file again`);
    assert.match(await readFile(file, 'utf8'), /Field notebook/);
  }
});

test('a view that shares its file with another name is replaced, not written into', async () => {
  // A hard link needs no rights anywhere, so this runs where a file link cannot be made.
  const { store, map } = await fixture();
  const readme = path.join(store.directory, map.id, 'README.md'), other = path.join(path.dirname(store.directory), 'shared.md');
  await writeFile(other, 'untouched\n'); await rm(readme); await link(other, readme);
  await new Store(store.directory).recover();
  assert.equal(await readFile(other, 'utf8'), 'untouched\n');
  assert.match(await readFile(readme, 'utf8'), /Field notebook/);
});
