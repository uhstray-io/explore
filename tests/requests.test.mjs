import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { testDirectory } from './helpers/temp.mjs';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { validateMap, readProblem } from '../skills/explore/scripts/map-validation.mjs';
import { compareVersion } from '../skills/explore/scripts/versions.mjs';
import { discussionLines, discussionRecords } from '../skills/explore/scripts/discussions.mjs';
import { mapOverview, versionLabel, restoreSummary } from '../skills/explore/assets/workspace-view.js';
import { discussionHtml, discussionRequest, openDiscussionsFilter, threadsOf } from '../skills/explore/assets/discussions.js';
import { formerRequestsOf } from '../skills/explore/assets/former-requests.js';

// A request to look at a branch is a discussion thread for someone (#365, folding H7's assignments into H6's
// discussions). Illustrative fixtures only, never ideas/.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const ben = { name: 'Ben' }, ana = { name: 'Ana' };

async function setup() {
  const store = new Store(path.join(await testDirectory('requests-'), 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const first = await store.claim('agent', map.id);
  const saved = await store.complete(map.id, first.jobId, first.claimKey, { summary: 'Sync is the hard part.', body: 'Phones keep notes locally.', questions: ['Who edits notes?'], suggestions: [{ title: 'Storage', body: 'What lives on the phone.' }] });
  const branch = saved.nodes.find(node => node.title === 'Storage');
  const act = async (input, actor = ben) => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, nodeId: branch.id, ...input }, { actor });
  return { store, map, branch, act };
}
// A map saved before #365: an open request on the branch and a done one, as a pull would bring them.
const oldRequests = branch => ({ version: 1, items: [
  { id: 'assignment-open', nodeId: branch.id, requestedFor: 'Ana', note: 'Check <older> phones.', status: 'taken', takenBy: { name: 'Ana' }, events: [{ at: '2026-11-04T10:00:00.000Z', type: 'requested', by: { name: 'Ben' }, to: 'Ana', note: 'Check <older> phones.' }, { at: '2026-11-05T10:00:00.000Z', type: 'taken', by: { name: 'Ana' } }] },
  { id: 'assignment-done', nodeId: branch.id, requestedFor: 'Cy', status: 'done', events: [{ at: '2026-11-01T10:00:00.000Z', type: 'requested', to: 'Cy' }, { at: '2026-11-02T10:00:00.000Z', type: 'done', by: { name: 'Cy' } }] }] });
async function withOldRequests() {
  const fixture = await setup(), file = path.join(fixture.store.directory, fixture.map.id, 'map.json');
  const json = JSON.parse(await readFile(file, 'utf8')); json.assignments = oldRequests(fixture.branch);
  await writeFile(file, JSON.stringify(json, null, 2) + '\n');
  return fixture;
}

test('the H7 actions are gone; a new thread can be for someone, and only when it starts', async () => {
  const { store, map, branch, act } = await setup();
  for (const type of ['assign', 'take-assignment', 'pass-assignment', 'complete-assignment']) await assert.rejects(act({ type, to: 'Ana', assignmentId: 'assignment-1' }), /Unknown action/, `${type} is refused as unknown`);
  let saved = await act({ type: 'comment', text: 'Can you check what fits on older phones?', for: ' Ana ' });
  const thread = threadsOf(saved)[0];
  assert.deepEqual([thread.nodeId, thread.status, thread.for, thread.messages[0].by], [branch.id, 'open', { name: 'Ana' }, { name: 'Ben' }]);
  saved = await act({ type: 'comment', text: 'No for.' });
  assert.equal('for' in threadsOf(saved)[1], false, 'an ordinary thread is for nobody');
  for (const [input, message] of [[{ type: 'comment', text: 'x', for: 'x'.repeat(81) }, /at most 80/], [{ type: 'comment', text: 'x', for: 'A\nB' }, /one line/], [{ type: 'comment', text: 'x', for: '  ' }, /For is required/],
    [{ type: 'comment', text: 'Re', threadId: thread.id, for: 'Cy' }, /set when it starts/]]) await assert.rejects(act(input), message, message.source);
  assert.equal(threadsOf(await store.get(map.id)).length, 2, 'nothing refused was saved');
  assert.deepEqual(validateMap(await store.get(map.id)).errors, []);
});

test('replying takes a request up, Pass on changes who it is for and says so, and Resolve means done; the branch is never touched', async () => {
  const { store, map, act } = await setup();
  let saved = await act({ type: 'comment', text: 'Look at storage?', for: 'Ana' });
  const before = JSON.stringify([saved.nodes, saved.edges, saved.jobs, saved.growth]), id = threadsOf(saved)[0].id;
  saved = await act({ type: 'comment', text: 'On it.', threadId: id }, ana);
  assert.match(discussionHtml(saved, { id: threadsOf(saved)[0].nodeId }, { esc, live: true }), /<p class="discussion-for">For Ana · taken up<\/p>/, 'her reply takes it up');
  saved = await act({ type: 'pass-discussion', threadId: id, to: 'Cy', note: 'You know the phones.' }, ana);
  let thread = threadsOf(saved)[0];
  assert.deepEqual([thread.for, thread.messages.at(-1).text, thread.messages.at(-1).by], [{ name: 'Cy' }, 'Passed on to Cy: You know the phones.', { name: 'Ana' }]);
  saved = await act({ type: 'pass-discussion', threadId: id, to: 'Dee' });
  assert.equal(threadsOf(saved)[0].messages.at(-1).text, 'Passed on to Dee.');
  saved = await act({ type: 'resolve-discussion', threadId: id });
  await assert.rejects(act({ type: 'pass-discussion', threadId: id, to: 'Eve' }), error => error.status === 409 && /Reopen it to pass it on/.test(error.message));
  await assert.rejects(act({ type: 'pass-discussion', threadId: 'thread-nope', to: 'Eve' }), /no longer exists/);
  await assert.rejects(act({ type: 'pass-discussion', threadId: id, to: '' }), /Pass on to is required/);
  thread = threadsOf(await store.get(map.id))[0];
  assert.equal(thread.status, 'resolved'); assert.equal(JSON.stringify([saved.nodes, saved.edges, saved.jobs, saved.growth]), before, 'no work state, review state, question, link, job or growth changes');
  assert.deepEqual((await store.get(map.id)).history.filter(event => event.type === 'discussion-passed').length, 2);
  assert.equal(versionLabel({ labels: ['discussion-passed'] }), 'Discussion passed on');
  for (const [label, words] of [['assignment-requested', 'Someone asked to look at a branch'], ['assignment-done', 'Request marked done']]) assert.equal(versionLabel({ labels: [label] }), words, 'older versions keep their names');
});

test('one Open discussions filter lists threads and who they wait for, marking those for you', async () => {
  const { store, map, branch, act } = await setup();
  await act({ type: 'comment', text: 'For Ana.', for: 'Ana' });
  await act({ type: 'comment', text: 'For Ben.', for: 'Ben' });
  const saved = await store.get(map.id);
  const group = (me) => mapOverview(saved, { filters: [openDiscussionsFilter(saved, { me })] }).groups.find(entry => entry.id === 'discussions');
  assert.deepEqual(group('Ben').nodes.map(node => node.id), [branch.id]);
  assert.match(group('Ben').lines(group('Ben').nodes[0])[0].text, /^2 open discussions; for Ana, you; latest from Ben · /);
  assert.match(group(null).lines(group(null).nodes[0])[0].text, /^2 open discussions; for Ana, Ben; /);
  assert.equal(mapOverview(saved, { filters: [openDiscussionsFilter(saved)] }).groups.some(entry => entry.id === 'assigned'), false, 'no Assigned filter');
  assert.match(discussionHtml(saved, branch, { esc, live: true, me: 'Ben' }), /<p class="discussion-for">For Ben \(you\)<\/p>/);
});

test('an old map with requests opens, and shows each one read-only in its idea\'s discussion section and Markdown view', async () => {
  const { store, map, branch, act } = await withOldRequests();
  const saved = await store.get(map.id);
  assert.equal(readProblem(saved), null); assert.deepEqual(validateMap(saved).errors, [], 'validation still accepts `assignments`');
  const html = discussionHtml(saved, branch, { esc, live: true });
  assert.match(html, /<h3 class="section-label"[^>]*>Discussion<\/h3><details class="discussion-resolved" data-editor="discussion-resolved"><summary>Resolved and earlier requests \(2\)<\/summary><article class="discussion-thread former-request resolved" data-request="assignment-open" aria-label="Earlier request for Ana"><p class="discussion-for">Request for Ana, taken by Ana<\/p><p class="discussion-text">Check &lt;older&gt; phones\.<\/p>/, 'an open request is closed history, collapsed with the resolved threads');
  assert.match(html, /<article class="discussion-thread former-request resolved" data-request="assignment-done"[^>]*><p class="discussion-for">Request for Cy, done<\/p>/, 'and so is a done one');
  assert.deepEqual(mapOverview(saved, { filters: [openDiscussionsFilter(saved)] }).groups.find(group => group.id === 'discussions').nodes, [], 'never in Open discussions');
  assert.doesNotMatch(html.slice(html.indexOf('former-request'), html.indexOf('</section>')), /<form|data-discussion-action|data-assignment/, 'nothing to do on an earlier request');
  assert.match(discussionHtml(saved, branch, { esc, live: false }), /Request for Ana, taken by Ana/, 'and in history');
  const lines = discussionLines(saved, branch).join('\n');
  assert.match(lines, /## Discussion \(not answers\)\n\n### Request for Ana, taken by Ana\n\n```text\nCheck <older> phones\.\n```\n\n- Requested for Ana by Ben · 2026-11-04/);
  assert.match(lines, /### Request for Cy, done\n\n- Requested for Cy · 2026-11-01\n\n- Marked done by Cy · 2026-11-02/);
  assert.match(discussionRecords(saved, branch).join('\n'), /## assignment-open \(earlier request\)\nRequest for Ana, taken by Ana\. Between people, not an answer\./);
  // The next save writes the view; requests stay as they are, and a new thread joins them.
  const commented = await act({ type: 'comment', text: 'Ana, still on it?', for: 'Ana' });
  assert.deepEqual(commented.assignments, oldRequests(branch), 'never changed');
  assert.match(await readFile(path.join(store.directory, map.id, 'nodes', `${branch.id}.md`), 'utf8'), /### Open, for Ana, started \d{4}-\d{2}-\d{2}[\s\S]*### Request for Ana, taken by Ana/);
  // Requests never reach the agent.
  await act({ type: 'activate' });
  const packet = await store.claim('agent', map.id);
  assert.equal(JSON.stringify(packet).includes('older> phones'), false, 'never in a work packet');
  assert.equal(JSON.stringify(mapBrief(await store.get(map.id))).includes('older> phones'), false, 'or a brief');
});

test('restoring a version brings its requests back, and Undo names them as discussions', async () => {
  const { store, map, branch } = await withOldRequests();
  const withRequests = await store.get(map.id), plain = structuredClone(withRequests); delete plain.assignments;
  const counts = compareVersion(plain, withRequests, () => false).counts;
  assert.equal(counts.assignmentsChanged, 2);
  assert.match(restoreSummary({ counts, reopened: [] }, { undo: true }), /^Undoing changes discussions\. /);
  assert.equal(formerRequestsOf(withRequests).filter(item => item.nodeId === branch.id).length, 2);
});

test('a hand-edited or newer assignments block the views cannot read is still refused, never overwritten', async () => {
  const { store, map } = await withOldRequests();
  const saved = await store.get(map.id);
  for (const [name, spoil, at] of [['no events', m => { delete m.assignments.items[0].events; }, 'assignments.items[0].events'], ['who it is for, not text', m => { m.assignments.items[0].requestedFor = ['Ana']; }, 'assignments.items[0].requestedFor']]) {
    const copy = structuredClone(saved); spoil(copy);
    assert.equal(readProblem(copy), 'invalid-map', name); assert.ok(validateMap(copy).errors.some(error => error.at === at && error.unreadable), `${name}: reported at ${at}`);
  }
  const newer = structuredClone(saved); newer.assignments = { version: 2, requests: [] };
  assert.equal(readProblem(newer), 'unsupported-version');
  const badFor = structuredClone(saved); badFor.discussions = { version: 1, threads: [{ id: 'thread-1', nodeId: saved.rootId, createdAt: 'x', status: 'open', for: { name: 3 }, messages: [] }] };
  assert.ok(validateMap(badFor).errors.some(error => error.at === 'discussions.threads[0].for' && error.unreadable), 'a thread for someone without a name the views can read');
  assert.deepEqual(formerRequestsOf({ assignments: { items: [null, 3, { id: 'x' }, { id: 'y', events: [] }] } }).map(item => item.id), ['y'], 'the views skip what they cannot read');
});

test('the Start a discussion form asks who it is for; a thread for someone offers Pass on; the forms ask for the right action', () => {
  const map = { discussions: { version: 1, threads: [{ id: 'thread-1', nodeId: 'node-a', createdAt: '2026-11-04T10:00:00.000Z', status: 'open', for: { name: 'Ana <b>' }, messages: [{ id: 'm-1', at: '2026-11-04T10:00:00.000Z', by: { name: 'Ben' }, text: 'Look?' }] }] } };
  const html = discussionHtml(map, { id: 'node-a' }, { esc, live: true, starting: true, drafts: { 'discussion-new:node-a-for': 'Cy <i>', 'discussion-pass:thread-1-to': 'Dee' } });
  assert.match(html, /<label for="discussion-for">For \(optional\)<\/label><input id="discussion-for" name="for" maxlength="80" data-draft="discussion-new:node-a-for" value="Cy &lt;i&gt;">/);
  assert.match(html, /aria-label="Discussion Ben started for Ana &lt;b&gt;"><p class="discussion-for">For Ana &lt;b&gt;<\/p>/);
  assert.match(html, /<details class="discussion-pass" data-editor="pass:thread-1"><summary>Pass on<\/summary><form data-pass-thread="thread-1" data-node-id="node-a"><label for="to-thread-1">Pass on to<\/label><input id="to-thread-1" data-draft="discussion-pass:thread-1-to" name="to" maxlength="80" required value="Dee">/);
  assert.doesNotMatch(discussionHtml(map, { id: 'node-a' }, { esc, live: false }), /discussion-pass|<form/, 'nothing to do in history');
  const plain = { discussions: { version: 1, threads: [{ ...map.discussions.threads[0], for: undefined }] } };
  assert.doesNotMatch(discussionHtml(plain, { id: 'node-a' }, { esc, live: true }), /discussion-pass|discussion-for/, 'a thread for nobody has no Pass on');
  assert.deepEqual(discussionRequest({ id: 'discussion-form', dataset: {} }, { text: 'Hi', for: 'Ana' }), { type: 'comment', input: { text: 'Hi', for: 'Ana' } });
  assert.deepEqual(discussionRequest({ id: 'discussion-form', dataset: {} }, { text: 'Hi', for: ' ' }), { type: 'comment', input: { text: 'Hi' } });
  assert.deepEqual(discussionRequest({ id: '', dataset: { passThread: 'thread-1' } }, { to: 'Cy', note: '' }), { type: 'pass-discussion', input: { threadId: 'thread-1', to: 'Cy' } });
  assert.deepEqual(discussionRequest({ id: '', dataset: { passThread: 'thread-1' } }, { to: 'Cy', note: 'Hi.' }), { type: 'pass-discussion', input: { threadId: 'thread-1', to: 'Cy', note: 'Hi.' } });
});
