import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { testDirectory } from './helpers/temp.mjs';
import { Store } from '../skills/explore/scripts/store.mjs';
import { searchPrivacy } from '../skills/explore/scripts/packet-trust.mjs';
import { untrustedUse } from '../skills/explore/scripts/packet-trust.mjs';
import { glossaryInstruction } from '../skills/explore/scripts/glossary.mjs';

// The investigation instruction carries only the clauses whose fields the packet has (AGENT-24). Illustrative maps only.
async function firstJob() {
  const store = new Store(path.join(await testDirectory('instruction-'), 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'An offline field notebook for survey crews.' });
  const saved = await store.get(map.id);
  return { store, map: saved, job: saved.jobs[0], node: saved.nodes[0] };
}
const question = (id, extra = {}) => ({ id, text: `Question ${id}?`, answer: null, ...extra });

test('a new map\'s first packet has a short core instruction, ending with the two sentences every packet ends with', async () => {
  const { store, map, job } = await firstJob();
  const { instruction } = store.packet(map, job);
  assert.ok(instruction.length < 600, `${instruction.length} characters`);
  assert.match(instruction, /^Explore only the selected branch\./);
  assert.ok(instruction.endsWith(`${searchPrivacy} ${untrustedUse}`));
  for (const absent of [/supersededAt/, /deferred/, /rated good/, /resend in full/, /doneWhen/, /glossary/, /Decided answers/]) assert.doesNotMatch(instruction, absent);
});

test('each clause appears when its field is present', async () => {
  const { store, map, job, node } = await firstJob();
  const clause = (change, pattern) => {
    const copy = structuredClone(map), idea = copy.nodes.find(n => n.id === node.id);
    change(idea, copy);
    const { instruction } = store.packet(copy, job);
    assert.match(instruction, pattern);
    assert.ok(instruction.endsWith(untrustedUse), 'the untrusted notice stays last');
  };
  clause(idea => { idea.questions = [question('q-a', { answer: 'Weekly.', answerState: 'decided' })]; }, /Build on Decided answers/);
  clause(idea => { idea.questions = [question('q-a', { answer: 'Weekly.', supersededAt: '2026-01-01T00:00:00.000Z' })]; }, /Answers marked supersededAt were given for an earlier premise/);
  clause(idea => { idea.questions = [question('q-a', { deferredAt: '2026-01-01T00:00:00.000Z' })]; }, /Questions marked deferred are saved for later/);
  clause(idea => { idea.questions = [question('q-a', { dismissedAt: '2026-01-01T00:00:00.000Z' })]; }, /selected\.dismissedQuestions show what not to ask/);
  clause(idea => { idea.questions = [question('q-a', { rating: 'good', ratedAt: '2026-01-01T00:00:00.000Z' })]; }, /Ask more like the questions the user rated good/);
  clause(idea => { idea.options = [{ id: 'opt-a', title: 'Paper' }, { id: 'opt-b', title: 'Tablet' }]; }, /resend in full those that still hold/);
  clause(idea => { idea.limitations = [{ id: 'lim-a', kind: 'evidence-gap', summary: 'No data.', nextStep: 'Ask.' }]; }, /resend in full those that still hold/);
  clause(idea => { idea.claims = [{ id: 'claim-a', text: 'Crews work offline.', sources: [] }]; }, /resend in full those that still hold/);
  clause(idea => { idea.doneWhen = 'a shortlist of two'; }, /selected\.doneWhen is the user's stopping point/);
  clause((idea, copy) => { copy.glossary = [{ id: 'term-a', term: 'Crew', definition: 'A survey team.', status: 'agreed' }]; }, new RegExp(glossaryInstruction.replace(/[.*+?^${}()|[\]\\`]/g, '\\$&')));
});

test('a fresh child under an answered root keeps the answer clauses, since its context carries the root\'s answers', async () => {
  const { store, map, job, node: root } = await firstJob();
  const copy = structuredClone(map), answered = copy.nodes.find(n => n.id === root.id);
  answered.questions = [question('q-a', { answer: 'Weekly.', answerState: 'decided' }), question('q-b', { answer: 'Paper forms.', supersededAt: '2026-01-01T00:00:00.000Z' })];
  const child = { ...structuredClone(answered), id: `${root.id}-child`, parentId: root.id, title: 'Sync schedule', prompt: 'How often crews sync.', body: '', summary: '', questions: [], sources: [] };
  copy.nodes.push(child);
  const packet = store.packet(copy, { ...job, nodeId: child.id });
  assert.deepEqual(packet.selected.questions, [], 'the child itself has no questions');
  assert.ok(packet.context.some(entry => entry.id === root.id && entry.answers.length), 'the root\'s answers are in the context');
  assert.match(packet.instruction, /Build on Decided answers/);
  assert.match(packet.instruction, /Answers marked supersededAt were given for an earlier premise/);
});
