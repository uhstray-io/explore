import test from 'node:test';
import assert from 'node:assert/strict';
import { mapOverview, progressChips, visibleSelection } from '../skills/explore/assets/workspace-view.js';
import { bridgeLabel } from '../skills/explore/assets/connection-view.js';
import { ideaSearch, ideaMatches, commandResults } from '../skills/explore/assets/idea-search.js';

test('Find an idea searches findings, questions, answers and sources, title matches first, and says which field matched (UX-12)', () => {
  const nodes = [
    { id: 'body', title: 'Conflict handling', summary: '', body: 'Silent merging loses edits.', questions: [], sources: [] },
    { id: 'answered', title: 'Field notes', summary: '', body: '', questions: [{ id: 'q', text: 'What may leave the device?', answer: 'Only anonymised counts may leave the device.' }], sources: [{ title: 'Offline-first guide', note: 'CRDT notes' }] },
    { id: 'titled', title: 'Merging strategies', summary: 'How to merge', body: '', questions: [], sources: [] },
  ];
  assert.deepEqual(ideaSearch(nodes, 'anonymised'), [{ node: nodes[1], field: 'answer' }]);
  assert.deepEqual(ideaSearch(nodes, 'LEAVE THE device').map(hit => hit.field), ['question'], 'the first matching field of an idea names it');
  assert.deepEqual(ideaSearch(nodes, 'crdt').map(hit => hit.field), ['source']);
  assert.deepEqual(ideaSearch(nodes, 'merging').map(hit => [hit.node.id, hit.field]), [['titled', 'title'], ['body', 'premise']], 'a title match ranks above a body match');
  assert.deepEqual(ideaMatches(nodes, 'merg').map(node => node.id), ['titled', 'body'], 'the palette uses the same matcher');
  assert.deepEqual(commandResults([], nodes, 'anonymised').ideas.map(node => node.id), ['answered']);
  assert.equal(ideaSearch(nodes, '').length, 3, 'no text lists every idea');
  nodes[0].body = 'Changed in place.';
  assert.deepEqual(ideaSearch(nodes, 'silent').map(hit => hit.node.id), ['body'], 'the index is built once per list of ideas; a fetched map is a new list');
  assert.deepEqual(ideaSearch([...nodes], 'silent'), []);
});

test('overview distinguishes awaiting input, queue, inactive ideas and stale findings without editing the map', () => {
  const map = { nodes: [
    { id: 'answer', status: 'awaiting-answer', questions: [] }, { id: 'queued', status: 'queued', questions: [] },
    { id: 'future', status: 'suggested', questions: [] }, { id: 'running', status: 'running', questions: [] },
    { id: 'accepted', status: 'explored', reviewState: 'accepted', questions: [] },
    { id: 'changed', status: 'explored', reviewState: 'accepted', stale: true, questions: [] },
    { id: 'retry', status: 'interrupted', questions: [] },
  ] };
  const before = structuredClone(map), result = mapOverview(map);
  assert.deepEqual(result.groups.filter(group => group.kind === 'progress').map(group => [group.id, group.nodes.map(node => node.id)]), [
    ['answer', ['answer']], ['queued', ['queued']], ['unexplored', ['future']], ['stale', ['changed']],
  ]);
  assert.equal(result.total, 7); assert.equal(result.explored, 2); assert.equal(result.accepted, 1); assert.equal(result.running, 1);
  assert.deepEqual(map, before);
  assert.equal(mapOverview({ nodes: [] }).groups.every(group => group.nodes.length === 0), true);
});

// UX-2 (#234): one row of chips; empty ones go, except the three that keep the row steady and the open filter.
test('progress chips leave out empty filters except Needs your answer, Queued, Unexplored and the open one', () => {
  const discussions = { id: 'discussions', kind: 'progress', label: 'Open discussions', matches: () => false, lines: () => [] };
  const empty = mapOverview({ nodes: [{ id: 'a', status: 'explored', questions: [] }] }, { filters: [discussions] });
  assert.deepEqual(progressChips(empty.groups).map(group => group.id), ['answer', 'queued', 'unexplored']);
  assert.deepEqual(progressChips(empty.groups, 'discussions').map(group => group.id), ['answer', 'queued', 'unexplored', 'discussions']);
  const flagged = mapOverview({ nodes: [{ id: 'a', status: 'explored', stale: true, questions: [] }] }, { filters: [{ ...discussions, matches: () => true }] });
  assert.deepEqual(progressChips(flagged.groups).map(group => group.id), ['answer', 'queued', 'unexplored', 'stale', 'discussions']);
  assert.ok(progressChips(flagged.groups).every(group => group.kind === 'progress'), 'More filters stay in their own panel');
});

test('scrubbing clears a selection absent from that growth step instead of displaying a future idea', () => {
  const early = { rootId: 'root', nodes: [{ id: 'root' }] };
  assert.equal(visibleSelection(early, 'future'), null);
  assert.equal(visibleSelection(early, 'root'), 'root');
  assert.equal(visibleSelection({ nodes: [] }, 'root'), null);
});

test('the open map is reported removed, unreadable or changed, comparing content rather than revision alone', async () => {
  const { openMapChange } = await import('../skills/explore/assets/map-changes.js');
  const shown = { id: 'map-a', revision: 4, fingerprint: 'f1' };
  assert.equal(openMapChange({ id: 'map-a', revision: 4, fingerprint: 'f1' }, shown), null);
  assert.equal(openMapChange(undefined, shown), 'removed');
  assert.equal(openMapChange({ id: 'map-a', unreadable: true, problem: 'conflict-markers' }, shown), 'unreadable');
  assert.equal(openMapChange({ id: 'map-a', revision: 4, fingerprint: 'f2' }, shown), 'changed', 'same revision, different content');
  assert.equal(openMapChange({ id: 'map-a', revision: 2, fingerprint: 'f0' }, shown), 'changed', 'a revision that goes backwards still counts');
  assert.equal(openMapChange({ id: 'map-a' }, null), null);
});

test('unreadable maps are explained in plain words without quoting the file', async () => {
  const { unreadableLabel } = await import('../skills/explore/assets/map-changes.js');
  assert.equal(unreadableLabel('conflict-markers'), "Can't open: unresolved Git conflict");
  for (const problem of ['invalid-json', 'unsupported-version', 'invalid-map', 'something-new']) assert.match(unreadableLabel(problem), /^Can't open/);
});

test('an outside change is announced once, quietly', async () => {
  const { outsideChangeNote } = await import('../skills/explore/assets/map-changes.js');
  const change = { at: '2026-11-27T10:00:00Z', preserved: 'preserved/a.json', inGit: false };
  assert.match(outsideChangeNote(change, null), /outside Explore, for example a pull.*earlier version was kept/);
  assert.equal(outsideChangeNote(change, change.at), null);
  assert.doesNotMatch(outsideChangeNote({ ...change, preserved: null, inGit: true }, null), /kept/);
  assert.equal(outsideChangeNote(null, null), null);
});

test('versions are described in plain words, never internal event names', async () => {
  const { versionLabel } = await import('../skills/explore/assets/versions-view.js');
  assert.equal(versionLabel({ labels: ['answered', 'activated'] }), 'Answer saved');
  assert.equal(versionLabel({ labels: ['result'] }), 'Agent result');
  assert.equal(versionLabel({ labels: ['version-restored'] }), 'Restored an earlier version');
  assert.equal(versionLabel({ labels: ['before-outside-change'] }), 'Before a pull or branch switch');
  assert.equal(versionLabel({ labels: ['branch-restarted', 'activated'] }), 'Branch restarted');
  assert.equal(versionLabel({ labels: ['answer-changed', 'activated'] }), 'Answer changed');
  assert.equal(versionLabel({ labels: ['reaffirmed'] }), 'Finding still holds');
  assert.equal(versionLabel({ labels: ['cleared'] }), 'Finding no longer relevant');
  assert.equal(versionLabel({ labels: ['something-new'] }), 'Saved change');
  assert.equal(versionLabel({ labels: ['suggested'], name: 'Before the workshop' }), 'Before the workshop');
});

test('undo goes back to the version before my latest change and names anything newer it also undoes', async () => {
  const { undoTarget } = await import('../skills/explore/assets/versions-view.js');
  const versions = [{ id: 'v4', author: 'Bo' }, { id: 'v3', author: 'Ana' }, { id: 'v2' }, { id: 'v1', author: 'Ana' }];
  assert.deepEqual(undoTarget(versions, 'Ana'), { target: versions[2], undoing: versions[1], alsoUndone: [versions[0]] });
  assert.deepEqual(undoTarget(versions, null), { target: versions[1], undoing: versions[0], alsoUndone: [] });
  assert.deepEqual(undoTarget(versions, 'Cy'), { target: versions[1], undoing: versions[0], alsoUndone: [] }, 'with no change of mine, undo the latest');
  assert.equal(undoTarget([{ id: 'v1', author: 'Ana' }], 'Ana'), null, 'nothing earlier to go back to');
  assert.equal(undoTarget([], 'Ana'), null);
});

test('undo never passes a version where an older Explore saved a decision record into the project', async () => {
  const { undoTarget } = await import('../skills/explore/assets/versions-view.js');
  const versions = [{ id: 'v3', author: 'Bo' }, { id: 'v2', author: 'Ana', labels: ['adr-saved'] }, { id: 'v1', author: 'Ana' }];
  assert.equal(undoTarget(versions, 'Ana'), null, 'my latest change saved the file: nothing is offered');
  assert.equal(undoTarget([{ id: 'v4', author: 'Ana' }, ...versions], 'Ana').target.id, 'v3', 'a later change of mine still undoes, back to the save');
  assert.deepEqual(undoTarget(versions, null), { target: versions[1], undoing: versions[0], alsoUndone: [] }, 'and the change after the save undoes as before');
});

test('a restore summary says what changes and that research does not start', async () => {
  const { restoreSummary } = await import('../skills/explore/assets/versions-view.js');
  const text = restoreSummary({ counts: { nodesAdded: 0, nodesRemoved: 2, nodesChanged: 1, linksAdded: 0, linksRemoved: 2 }, reopened: ['node-a'] });
  assert.match(text, /removes 2 ideas/); assert.match(text, /changes 1 idea\b/); assert.match(text, /removes 2 connections/);
  assert.match(text, /reopens 1 finished branch\b/); assert.match(text, /Nothing is explored until you choose Retry/);
  assert.doesNotMatch(text, /adds 0/);
  assert.match(restoreSummary({ counts: { nodesAdded: 0, nodesRemoved: 0, nodesChanged: 1, linksAdded: 0, linksRemoved: 0 }, reopened: [] }), /^Restoring changes 1 idea\./);
});

test('an undo summary speaks of undoing', async () => {
  const { restoreSummary } = await import('../skills/explore/assets/versions-view.js');
  assert.match(restoreSummary({ counts: { nodesAdded: 1, nodesRemoved: 0, nodesChanged: 0, linksAdded: 0, linksRemoved: 0 }, reopened: [], queuedCancelled: 1 }), / It cancels 1 queued exploration\./);
  const text = restoreSummary({ counts: { nodesAdded: 1, nodesRemoved: 0, nodesChanged: 0, linksAdded: 1, linksRemoved: 0 }, reopened: [] }, { undo: true });
  assert.match(text, /^Undoing brings back 1 idea and brings back 1 connection\./); assert.match(text, /you can undo this too/);
});

test('pressing undo again steps further back instead of redoing', async () => {
  const { undoTarget } = await import('../skills/explore/assets/versions-view.js');
  const T = { id: 'T' }, A = { id: 'A', author: 'Ana', labels: ['suggested'] }, B = { id: 'B', author: 'Ana', labels: ['suggested'] };
  const U1 = { id: 'U1', author: 'Ana', labels: ['change-undone'] };
  assert.deepEqual(undoTarget([U1, B, A, T], 'Ana'), { target: T, undoing: A, alsoUndone: [] });
  const U2 = { id: 'U2', author: 'Ana', labels: ['change-undone'] };
  assert.equal(undoTarget([U2, U1, B, A, T], 'Ana'), null, 'nothing of mine is left to undo');
  assert.deepEqual(undoTarget([U1, B, A, T], null), { target: T, undoing: A, alsoUndone: [] }, 'the same without a Git name');
});

test('copies kept around a pull are never the change that undo undoes', async () => {
  const { undoTarget } = await import('../skills/explore/assets/versions-view.js');
  const A = { id: 'A', author: 'Ana', labels: ['answered'] }, X = { id: 'X', author: 'Bo', labels: ['result'] };
  const P = { id: 'P', labels: ['before-outside-change'] }, K = { id: 'K', labels: ['preserved'] }, O = { id: 'O' };
  assert.deepEqual(undoTarget([P, X, A, O], 'Ana'), { target: O, undoing: A, alsoUndone: [X] });
  assert.deepEqual(undoTarget([P, K, X, A, O], null), { target: A, undoing: X, alsoUndone: [] });
});

test('option cards label only the recommended one, say it is the agent’s view, and escape text', async () => {
  const { optionsHtml } = await import('../skills/explore/assets/workspace-view.js');
  const node = { options: [
    { id: 'a', title: 'Hands-on <b>', description: 'Do it.', fit: 'Small groups.', pros: ['Fun'], cons: ['Tools'] },
    { id: 'b', title: 'Discussion', description: 'Talk.', fit: 'Big groups.', pros: [], cons: [] },
  ], recommendation: { optionId: 'a', rationale: 'Learning by doing.', mainTradeoff: 'Needs tools.', reconsiderIf: 'No hall.' } };
  const html = optionsHtml(node);
  assert.match(html, /Hands-on &lt;b&gt;/); assert.doesNotMatch(html, /<b>/);
  assert.equal(html.match(/Recommended/g).length, 1);
  assert.match(html, /not a decision/i); assert.match(html, /Main trade-off/); assert.match(html, /Reconsider if/);
  const none = optionsHtml({ ...node, recommendation: { optionId: null, missing: 'Budget.' } });
  assert.match(none, /No recommendation yet/); assert.match(none, /Budget\./); assert.doesNotMatch(none, /Recommended/);
  assert.equal(optionsHtml({}), '');
});

test('a suggested answer is added to the draft, never replacing it', async () => {
  const { appendSuggestion } = await import('../skills/explore/assets/workspace-view.js');
  assert.equal(appendSuggestion('', 'I would start hands-on.'), 'I would start hands-on.');
  assert.equal(appendSuggestion('My own thoughts.  ', 'I would start hands-on.'), 'My own thoughts.\n\nI would start hands-on.');
});

test('the answer chooser lists saved, current answers by idea, with nothing chosen at first', async () => {
  const { answerChoices } = await import('../skills/explore/assets/review-items.js');
  const map = { rootId: 'a', nodes: [
    { id: 'a', title: 'Root', parentId: null, questions: [{ id: 'q1', text: 'Budget?', answer: 'None.' }, { id: 'q2', text: 'Old?', answer: 'x', supersededAt: 't' }, { id: 'q3', text: 'Open?', answer: null }] },
    { id: 'b', title: 'Venue', parentId: 'a', questions: [{ id: 'q4', text: 'Hall?', answer: 'Church.' }] },
    { id: 'c', title: 'Empty', parentId: 'a', questions: [] },
  ] };
  assert.deepEqual(answerChoices(map), [
    { nodeId: 'a', title: 'Root', answers: [{ questionId: 'q1', question: 'Budget?' }] },
    { nodeId: 'b', title: 'Venue', answers: [{ questionId: 'q4', question: 'Hall?' }] },
  ]);
});

test('a question’s gloss shows under Why?, with or without a reason (#364)', async () => {
  const { importanceHtml } = await import('../skills/explore/assets/workspace-view.js');
  const gloss = 'A <CRDT> merges offline edits, like a shared document.';
  assert.equal(importanceHtml({ id: 'q1', importance: 'high', why: 'It decides sync.', gloss }),
    '<details class="question-importance question-why" data-editor="why-q1"><summary><span>High importance</span> · <span class="why-link">Why?</span></summary><p>It decides sync.</p><p class="question-gloss">A &lt;CRDT&gt; merges offline edits, like a shared document.</p></details>');
  assert.match(importanceHtml({ gloss }), /^<details class="question-importance question-why" data-editor="why-"><summary><span class="why-link">Why\?<\/span><\/summary><p class="question-gloss">/, 'a gloss alone still sits under Why?');
  assert.equal(importanceHtml({ importance: 'low' }), '<p class="question-importance"><span>Low importance</span></p>', 'nothing changes without one');
});

// #153: a poll waits while the user types a reason or a premise to re-explore, as it does for every other draft, and
// keeps each flagged cause's Show what changed open or closed.
test('the reason and re-explore fields are drafts, and each review disclosure keeps its state', async () => {
  const { questionMenuHtml, reviewStepHtml } = await import('../skills/explore/assets/workspace-view.js');
  assert.match(questionMenuHtml({ id: 'q1', text: 'Budget?' }, { nodeId: 'n1', kind: 'open' }), /<input id="reason-q1" maxlength="600" data-draft="reason-q1"/);
  const node = { id: 'n1', title: 'Idea', body: 'Premise', stale: true, questions: [{ id: 'q1', text: 'Budget?', answer: 'Now', previousAnswers: [{ answer: 'Before' }] }],
    reviewCauses: [{ kind: 'answer-changed', sourceId: 'n1' }, { kind: 'answer-changed', sourceId: 'n1' }] };
  const html = reviewStepHtml({ map: { nodes: [node] }, nodeId: 'n1', index: 0, total: 1 });
  assert.match(html, /<textarea id="reexplore-n1" rows="3" maxlength="16000" data-draft="reexplore-n1">/);
  assert.deepEqual([...html.matchAll(/<details class="review-more" data-editor="(review-more-\d)">/g)].map(match => match[1]), ['review-more-0', 'review-more-1']);
});

test('the question menu lists its items in the agreed order and is labelled for assistive technology', async () => {
  const { questionMenuHtml } = await import('../skills/explore/assets/workspace-view.js');
  const open = questionMenuHtml({ id: 'q1', text: 'Budget?', answer: null }, { nodeId: 'n1', kind: 'open', lastBlocking: false });
  assert.match(open, /<button[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*aria-label="More for this question"/);
  assert.match(open, /role="menu"[^>]*hidden/);
  const labels = [...open.matchAll(/role="menuitem"[^>]*>([^<]+)</g)].map(match => match[1]);
  assert.deepEqual(labels, ['Help me answer', 'Answer later', 'Regenerate', 'Dismiss', 'Good question', 'Bad question']);
  assert.doesNotMatch(open, /role="menuitem"[^>]*hidden/, 'no item waits hidden');
  assert.match(questionMenuHtml({ id: 'q1', answer: null }, { nodeId: 'n1', kind: 'open', lastBlocking: true }), />Dismiss and continue</);
  const answered = questionMenuHtml({ id: 'q2', answer: 'Yes' }, { nodeId: 'n1', kind: 'answered', completed: true });
  assert.deepEqual([...answered.matchAll(/role="menuitem"[^>]*>([^<]+)</g)].map(match => match[1]), ['Change answer', 'Good question', 'Bad question']);
  assert.match(open, /data-reason-for="q1"[^>]*hidden/); assert.match(open, /What was wrong\? \(optional\)/);
  const rated = questionMenuHtml({ id: 'q3', answer: 'Yes', rating: 'bad', ratingReason: 'Leading.' }, { nodeId: 'n1', kind: 'answered' });
  assert.match(rated, /You rated this a bad question/); assert.match(rated, /data-q-rate=""[^>]*>Undo</);
});

test('arrow keys move around the menu and wrap; Home and End jump to the ends', async () => {
  const { menuFocusIndex } = await import('../skills/explore/assets/workspace-view.js');
  assert.equal(menuFocusIndex(0, 'ArrowDown', 5), 1);
  assert.equal(menuFocusIndex(4, 'ArrowDown', 5), 0);
  assert.equal(menuFocusIndex(0, 'ArrowUp', 5), 4);
  assert.equal(menuFocusIndex(2, 'Home', 5), 0);
  assert.equal(menuFocusIndex(2, 'End', 5), 4);
  assert.equal(menuFocusIndex(2, 'x', 5), 2);
});

test('the question sequence follows the newest batch and counts what is handled', async () => {
  const { questionSequence } = await import('../skills/explore/assets/workspace-view.js');
  const old = { id: 'q0', text: 'Earlier?', answer: 'Yes.', jobId: 'job-1' };
  const a = { id: 'q1', text: 'One?', answer: 'Done.', jobId: 'job-2' }, b = { id: 'q2', text: 'Two?', answer: null, jobId: 'job-2' }, c = { id: 'q3', text: 'Three?', answer: null, jobId: 'job-2' };
  let sequence = questionSequence({ questions: [old, a, b, c] });
  assert.deepEqual([sequence.current.id, sequence.index, sequence.total, sequence.remaining], ['q2', 2, 3, 2]);
  sequence = questionSequence({ questions: [old, a, { ...b, deferredAt: 't' }, c] });
  assert.deepEqual([sequence.current.id, sequence.index, sequence.total], ['q3', 3, 3], 'answer later advances');
  sequence = questionSequence({ questions: [old, a, { ...b, dismissedAt: 't', replacedBy: 'pending' }, c] });
  assert.equal(sequence.current.id, 'q3'); assert.equal(sequence.total, 3, 'a pending regeneration still counts');
  const replacement = { id: 'q4', text: 'Better two?', answer: null, jobId: 'job-9', replaces: 'q2' };
  sequence = questionSequence({ questions: [old, a, { ...b, dismissedAt: 't', replacedBy: 'q4' }, { ...c, answer: 'x' }, replacement] });
  assert.deepEqual([sequence.current.id, sequence.index, sequence.total], ['q4', 3, 3], 'a replacement takes its original’s place');
  sequence = questionSequence({ questions: [old, { ...a }, { ...b, answer: 'x' }, { ...c, answer: 'y' }] });
  assert.equal(sequence.current, null); assert.equal(sequence.total, 3); assert.equal(sequence.remaining, 0);
  const legacy = questionSequence({ questions: [{ id: 'l1', text: 'A?', answer: null }, { id: 'l2', text: 'B?', answer: null }] });
  assert.deepEqual([legacy.current.id, legacy.index, legacy.total], ['l1', 1, 2], 'older maps: all open questions are one batch');
});

test('the connection label puts a tab that cannot reconnect first, then a lost server, then the agent', () => {
  const all = { stale: 'Reload this page to continue.', offline: true, connected: true, listening: true };
  assert.equal(bridgeLabel(all), 'Not connected');
  assert.equal(bridgeLabel({ ...all, stale: '' }), 'Server disconnected');
  assert.equal(bridgeLabel({ connected: true, listening: true }), 'Agent is listening');
  assert.equal(bridgeLabel({ listening: true }), 'Agent on another map');
  assert.equal(bridgeLabel({}), 'Connect your agent');
  // This machine's runner (#358): working first, then a listening agent, then how its last run ended.
  const runner = { enabled: true, working: [] };
  assert.equal(bridgeLabel({ connected: true, runner: { ...runner, working: ['map-1'] } }), 'Runner working');
  assert.equal(bridgeLabel({ connected: true, runner: { ...runner, failed: { exitCode: 3 } } }), 'Agent is listening');
  assert.equal(bridgeLabel({ runner: { ...runner, failed: { exitCode: 3 } } }), 'Runner failed (exit 3)');
  assert.equal(bridgeLabel({ runner: { ...runner, failed: { exitCode: null } } }), 'Runner failed (could not start)');
  assert.equal(bridgeLabel({ listening: true, runner }), 'Runner idle');
  assert.equal(bridgeLabel({ runner: { ...runner, paused: 'stopped', failed: { exitCode: 3 } } }), 'Runner paused');
  assert.equal(bridgeLabel({ offline: true, runner: { ...runner, working: ['map-1'] } }), 'Server disconnected');
});
