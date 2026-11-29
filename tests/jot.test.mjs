import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { contextExcerpt } from '../skills/explore/scripts/context.mjs';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { noteLines } from '../skills/explore/scripts/thoughts.mjs';
import { jotParent, jotPayload, thoughtTitle, openThoughts, notesHtml, jotUnderHtml, earlierThoughtsHtml, jotField } from '../skills/explore/assets/jot.js';
import { testRoot } from './helpers/temp.mjs';
import { investigationResultFormat } from '../skills/explore/scripts/result-format.mjs';
// The room the investigation's resultFormat takes (AGENT-10), so fixtures tuned to the budget keep their room.
const formatRoom = JSON.stringify({ resultFormat: investigationResultFormat }).length - 1;

// Jot a direction (#371), which replaced the thought inbox (K8) and its agent sort. Illustrative fixtures only, never ideas/.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const thoughtIds = ['thought-0000000a', 'thought-0000000b', 'thought-0000000c'], sortJob = 'job-0000b001';

async function setup() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = path.join(await mkdtemp(path.join(root, 'jot-')), 'ideas');
  const store = new Store(dir);
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const job = await store.claim('agent', map.id);
  const saved = await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Sync is the hard part.', body: 'Details.', suggestions: [{ title: 'Storage', body: 'Local storage limits.' }] });
  const act = async input => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input });
  const rewrite = async change => { const raw = JSON.parse(await readFile(store.file(map.id), 'utf8')); change(raw); await writeFile(store.file(map.id), JSON.stringify(raw)); };
  return { dir, store, map, act, rewrite, storage: saved.nodes.find(node => node.title === 'Storage') };
}
// An old map: three thoughts (two open, one discarded), a sort still queued and an earlier sort's proposal.
async function oldMap() {
  const context = await setup(), at = '2026-01-01T00:00:00.000Z';
  await context.rewrite(raw => {
    raw.inbox = [{ id: thoughtIds[0], text: 'Paper backup\nfor when every phone is flat.', createdAt: at, state: 'open' }, { id: thoughtIds[1], text: 'Check whether phones encrypt local storage.', createdAt: at, state: 'open' },
      { id: thoughtIds[2], text: 'Never mind.', createdAt: at, state: 'discarded', discardedAt: at }];
    raw.jobs.push({ id: sortJob, type: 'sort-thoughts', nodeId: null, status: 'queued', createdAt: at });
    raw.proposals = [{ id: 'proposal-0000000a', jobId: 'job-0000b000', type: 'sort-thoughts', createdAt: at, items: [{ id: 'item-0000000a', thoughtId: thoughtIds[0], action: 'unplaced', reason: 'Unsure.', review: 'unreviewed' }] }];
  });
  return context;
}

test('a jotted direction goes under the selected idea, or else the starting idea, as an inactive suggestion', async () => {
  const { store, map, act, storage } = await setup();
  const shown = await store.get(map.id);
  assert.equal(jotParent(shown, null).id, shown.rootId, 'nothing selected: the starting idea');
  assert.equal(jotParent(shown, 'node-gone').id, shown.rootId, 'a selection no longer there: the starting idea');
  assert.equal(jotParent(shown, storage.id).id, storage.id);
  assert.deepEqual(jotPayload('  Paper   backup '), { title: 'Paper backup', body: 'Paper backup' });
  assert.equal(jotPayload('   '), null);
  for (const [parent, title] of [[jotParent(shown, null), 'Paper backup'], [jotParent(shown, storage.id), 'Encryption at rest']]) {
    const saved = await act({ type: 'suggest', nodeId: parent.id, ...jotPayload(title) });
    const added = saved.nodes.at(-1);
    assert.deepEqual([added.title, added.parentId, added.status], [title, parent.id, 'suggested']);
    assert.equal(saved.jobs.filter(job => job.nodeId === added.id).length, 0, 'nothing queued');
  }
  assert.match(jotUnderHtml(storage, { esc }), /Under: <strong>Storage<\/strong> <button[^>]*data-jot-change/);
});

test('an old map with open thoughts opens: each can be added as a direction once, and the old sort is cancelled', async () => {
  const { dir, map, storage } = await oldMap();
  const store = new Store(dir); await store.recover();
  let saved = await store.get(map.id);
  const sort = saved.jobs.find(job => job.id === sortJob);
  assert.deepEqual([sort.status, /no longer offers/.test(sort.error)], ['cancelled', true]);
  assert.deepEqual(openThoughts(saved).map(thought => thought.id), thoughtIds.slice(0, 2));
  const act = async input => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input });

  saved = await act({ type: 'add-thought', nodeId: storage.id, thoughtId: thoughtIds[0] });
  const added = saved.nodes.at(-1);
  assert.deepEqual([added.title, added.parentId, added.status, added.prompt ?? added.body], ['Paper backup', storage.id, 'suggested', 'Paper backup\nfor when every phone is flat.']);
  assert.deepEqual(saved.inbox[0].placement, { action: 'new-branch', nodeId: added.id });
  assert.deepEqual(openThoughts(saved).map(thought => thought.id), [thoughtIds[1]]);
  await assert.rejects(act({ type: 'add-thought', nodeId: storage.id, thoughtId: thoughtIds[0] }), error => error.status === 409, 'only once');
  await assert.rejects(act({ type: 'add-thought', nodeId: storage.id, thoughtId: thoughtIds[2] }), error => error.status === 409, 'a discarded thought');
  await assert.rejects(act({ type: 'add-thought', nodeId: storage.id, thoughtId: 'thought-ffffffff' }), error => error.status === 404);
  await act({ type: 'suggest', nodeId: storage.id, title: 'Check whether phones encrypt local storage.', body: 'Same words.' });
  await assert.rejects(act({ type: 'add-thought', nodeId: storage.id, thoughtId: thoughtIds[1] }), error => error.status === 409 && /already a direction/.test(error.message), 'a title the idea already has');
  saved = await store.get(map.id);
  await assert.rejects(act({ type: 'review-proposal', proposalId: 'proposal-0000000a', itemId: 'item-0000000a', decision: 'dismissed' }), /no longer offers/, 'an old sort is history only');
  for (const type of ['inbox-add', 'inbox-edit', 'inbox-discard', 'place-thought']) await assert.rejects(act({ type, text: 'x', thoughtId: thoughtIds[1] }), undefined, type);
  await assert.rejects(act({ type: 'request-map-job', jobType: 'sort-thoughts' }), /cannot be requested/);

  // The panel lists what is left, each with Add as direction; read-only shows them without it.
  const html = earlierThoughtsHtml(saved, { esc, live: true });
  assert.match(html, /Earlier thoughts \(1\)[\s\S]*Check whether phones encrypt[\s\S]*data-add-thought="thought-0000000b" aria-describedby="thought-text-thought-0000000b">Add as direction/);
  assert.doesNotMatch(earlierThoughtsHtml(saved, { esc, live: false }), /<button/);
  assert.equal(earlierThoughtsHtml({ nodes: [] }, { esc, live: true }), '');
  const brief = mapBrief(saved);
  assert.equal(brief.counts.openThoughts, 1); assert.match(brief.markdown, /1 open thought from the old inbox/);
});

test('a thought whose direction a branch restore removed is open again, never in neither place', async () => {
  const { map, store, act, storage } = await oldMap();
  const version = (await store.versions.list(map.id)).versions[0];
  let saved = await act({ type: 'add-thought', nodeId: storage.id, thoughtId: thoughtIds[1] });
  assert.equal(openThoughts(saved).some(thought => thought.id === thoughtIds[1]), false);
  const { previewBranchRestore } = await import('../skills/explore/scripts/branch-restore.mjs');
  const preview = await previewBranchRestore(store, map.id, version.id, { nodeId: storage.id });
  saved = await act({ type: 'restore-branch', nodeId: storage.id, version: version.id, previewHash: preview.hash });
  assert.equal(openThoughts(saved).some(thought => thought.id === thoughtIds[1]), true);
});

test('a thought\'s title is its first line, shortened to fit', () => {
  assert.equal(thoughtTitle('\n  Paper   backup \nmore'), 'Paper backup');
  assert.equal(thoughtTitle('x'.repeat(150)).length, 100);
  assert.equal(thoughtTitle('   '), 'An earlier thought');
});

test('the field adds under the idea shown, opens Find an idea to change it, adds an earlier thought, and is read-only in history', async () => {
  const elements = new Map(), listeners = {};
  const element = id => { if (!elements.has(id)) elements.set(id, { id, value: '', innerHTML: '', hidden: false, disabled: false, focused: false, focus() { this.focused = true; }, querySelector: () => null, querySelectorAll: () => [elements.get('#jot-text')] }); return elements.get(id); };
  const form = element('#jot-form'); form.addEventListener = (type, handler) => { listeners[type] = handler; };
  const map = { rootId: 'root', nodes: [{ id: 'root', title: 'Root' }, { id: 'a', title: 'A <idea>' }], inbox: [{ id: 'thought-1', text: 'Later.', state: 'open' }] };
  let selected = null, live = true; const calls = [], toasts = [];
  const jot = jotField({ $: element, esc, toast: text => toasts.push(text), act: async (...args) => { calls.push(args); return true; }, map: () => map, selected: () => selected, live: () => live });
  jot.render();
  assert.match(element('#jot-under').innerHTML, /Under: <strong>Root<\/strong>/);
  assert.equal(element('#jot-thoughts').hidden, false);
  selected = 'a'; jot.render();
  assert.match(element('#jot-under').innerHTML, /A &lt;idea&gt;/);
  element('#jot-text').value = ' Paper backup ';
  await listeners.submit({ preventDefault() {} });
  assert.deepEqual(calls.at(-1), ['a', 'suggest', { title: 'Paper backup', body: 'Paper backup' }]);
  assert.equal(element('#jot-text').value, '', 'cleared after adding');
  await listeners.click({ target: { closest: () => ({ dataset: { jotChange: '' } }) } });
  assert.equal(element('#find-node').focused, true, 'Change opens Find an idea');
  await listeners.click({ target: { closest: () => ({ dataset: { addThought: 'thought-1' } }) } });
  assert.deepEqual(calls.at(-1), ['a', 'add-thought', { thoughtId: 'thought-1' }]);
  live = false; jot.render(); calls.length = 0;
  assert.equal(element('#jot-text').disabled, true);
  element('#jot-text').value = 'Not now'; await listeners.submit({ preventDefault() {} });
  assert.equal(calls.length, 0, 'history adds nothing');
});

test('notes placed from the old inbox stay the user\'s own context: shown, read and sent within their room', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'jot-')), 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.', mode: 'decide', objective: 'o'.repeat(2000), successCriteria: 's'.repeat(500) }); // Shorter criteria leave room for the notice naming map text (SEC-7).
  const first = await store.claim('agent', map.id); await store.fail(map.id, first.jobId, first.claimKey, 'Stopped for the test.');
  const raw = JSON.parse(await readFile(store.file(map.id), 'utf8')), node = raw.nodes[0];
  Object.assign(node, { prompt: 'p'.repeat(2400 - formatRoom), body: 'b'.repeat(4000), summary: 'S.', // Dismissed questions are always listed, so they fill the room the shorter instruction left (AGENT-24).
    questions: [...Array.from({ length: 3 }, (_, i) => ({ id: `q-d${i}`, text: 'd'.repeat(300), answer: null, dismissedAt: '2026-01-01T00:00:00.000Z' })),
      ...Array.from({ length: 8 }, (_, i) => ({ id: `q-${i}`, text: 'q'.repeat(600), answer: 'a'.repeat(1000) }))],
    notes: Array.from({ length: 3 }, (_, i) => ({ id: `note-${i}`, text: `${i}${'n'.repeat(499)}`, createdAt: '2026-01-01T00:00:00.000Z' })) }); // Exactly their own room.
  await writeFile(store.file(map.id), JSON.stringify(raw));
  const saved = await store.get(map.id), packet = store.packet(saved, { id: 'job-x', nodeId: saved.rootId, reason: 'Test.' }, { claimKey: 'k' });
  assert.equal(packet.selected.questions.length, 3, 'the questions the budget keeps');
  assert.deepEqual([packet.selected.userNotes.length, packet.selected.omittedNotes], [2, 1], 'a note went first');
  assert.match(packet.selected.userNotes.at(-1).text, /^2n+$/, 'the newest stays');
  assert.match(packet.instruction, /userNotes are the user's own notes/);
  assert.equal(contextExcerpt(saved, saved.rootId, { section: 'notes' }).totalRecords, 3);
  assert.ok(noteLines({ notes: [{ text: 'Mine *bold* <b>.' }] }).includes(String.raw`- Mine \*bold\* \<b\>.`), 'escaped');
  assert.match(notesHtml({ notes: [{ text: '<b>' }] }, { esc }), /Your notes[\s\S]*&lt;b&gt;/);
});

test('maps without an inbox or notes load unchanged; malformed ones are reported', () => {
  const base = { schemaVersion: 1, id: 'map-1', title: 'T', rootId: 'root', edges: [], jobs: [], history: [], revision: 1, updatedAt: '2026-01-01' };
  const idea = (extra = {}) => ({ id: 'root', title: 'Root', kind: 'idea', status: 'explored', reviewState: 'unreviewed', summary: 'S', questions: [], sources: [], ...extra });
  assert.deepEqual(validateMap({ ...base, nodes: [idea()] }).errors, []);
  assert.ok(validateMap({ ...base, inbox: 'x', nodes: [idea()] }).errors.some(error => error.at === 'inbox'));
  assert.ok(validateMap({ ...base, inbox: [{ id: 'thought-1', text: 'T', state: 'lost' }], nodes: [idea()] }).errors.some(error => /inbox\[0\]/.test(error.at)));
  assert.ok(validateMap({ ...base, nodes: [idea({ notes: [{ text: 5 }] })] }).errors.some(error => /notes/.test(error.at)));
  assert.deepEqual(openThoughts({ nodes: [] }), []);
});
