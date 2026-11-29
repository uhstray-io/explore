import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml } from '../skills/explore/assets/html.js';
import { claimsHtml } from '../skills/explore/assets/claims.js';
import { limitationsHtml, optionLimitationNotes } from '../skills/explore/assets/limitations.js';
import { discussionHtml } from '../skills/explore/assets/discussions.js';
import { doneWhenSection } from '../skills/explore/assets/done-when.js';
import { homeHtml, homeCards } from '../skills/explore/assets/home.js';
import { railHtml } from '../skills/explore/assets/rail.js';
import { sourceLibrary, sourcesHtml } from '../skills/explore/assets/sources.js';
import { notesHtml, earlierThoughtsHtml } from '../skills/explore/assets/jot.js';
import { hypothesisHtml } from '../skills/explore/assets/hypothesis.js';
import { pinnedAnswersHtml } from '../skills/explore/assets/pinned-answers.js';
import { goalSectionHtml, goalEditorHtml } from '../skills/explore/assets/guidance.js';
import { outlineRows, outlineHtml } from '../skills/explore/assets/outline.js';
import { branchBarHtml } from '../skills/explore/assets/folds.js';
import { assumptionRegister, assumptionsHtml } from '../skills/explore/assets/assumptions.js';
import { elsewhereBarHtml } from '../skills/explore/assets/queued-elsewhere.js';
import { importConflictHtml } from '../skills/explore/assets/import-dialog.js';
import { glossaryHtml } from '../skills/explore/assets/glossary-dialog.js';
import { scenarioHtml } from '../skills/explore/assets/alternatives.js';
import { changeEditorHtml } from '../skills/explore/assets/change-answer.js';
import { promptedByHtml } from '../skills/explore/assets/project-brief.js';
import { optionsHtml, connectionsHtml, linkEditorHtml, reviewStepHtml, importanceHtml } from '../skills/explore/assets/workspace-view.js';
import { recoverHtml } from '../skills/explore/assets/recover-dialog.js';
import { sinceVisitHtml } from '../skills/explore/assets/since-visit.js';
import { impactHtml } from '../skills/explore/assets/impact.js';
import { nextQuestionPanel } from '../skills/explore/assets/next-question.js';
import { draftStatusHtml, draftReviewHtml, draftAskHtml } from '../skills/explore/assets/record-drafts.js';
import { answerReviewHtml } from '../skills/explore/assets/answer-review.js';
import { branchRestoreHtml } from '../skills/explore/assets/branch-restore.js';
import { moreFiltersHtml } from '../skills/explore/assets/more-filters.js';
import { commandPalette } from '../skills/explore/assets/command-palette.js';
import { minimapPanel } from '../skills/explore/assets/minimap.js';

// UICODE-18 (#226): each module that builds HTML escapes every field a map file, a collaborator or the user controls.
// The fixture puts markup into each such field; no helper may pass it through as a tag or break out of an attribute.
const bad = '<img src=x onerror=alert(1)>', quoteBad = `x" onmouseover="alert(1)`;
const clean = html => {
  assert.ok(!html.includes('<img'), `markup passed through: ${html}`);
  assert.ok(!html.includes('" onmouseover="'), `an attribute was broken out of: ${html}`);
  return html;
};
const escaped = html => { clean(html); assert.ok(html.includes('&lt;img'), `the text is not shown escaped: ${html}`); return html; };
const at = '2026-11-20T10:00:00.000Z';
function poisonedMap() {
  const root = { id: 'root', parentId: null, kind: 'research', title: bad, summary: bad, body: bad, prompt: bad, status: 'explored', reviewState: 'unreviewed',
    stale: true, doneWhen: bad, sources: [{ id: 's1', title: bad, url: `https://example.com/${quoteBad}`, note: bad, stance: 'supports' }],
    claims: [{ text: bad, support: [{ sourceId: 's1', passage: bad }] }], limitations: [{ kind: 'conflict', summary: bad, nextStep: bad, sourceIds: ['s1'], optionId: 'o1' }],
    options: [{ id: 'o1', title: bad, summary: bad, pros: [bad], cons: [bad] }], recommendation: { optionId: 'o1', reason: bad },
    notes: [{ text: bad, at }],
    questions: [{ id: 'q1', text: bad, answer: bad, answerState: 'decided', importance: 'high', why: bad, gloss: bad, promptedBy: [{ id: 'f1', text: bad }] }],
    hypothesis: { test: bad, history: [] } };
  const child = { ...root, id: `child${quoteBad}`, parentId: 'root', kind: 'hypothesis', status: 'suggested', questions: [], hypothesis: { test: bad, history: [] } };
  return { id: 'map-1', title: bad, rootId: 'root', revision: 1, nodes: [root, child], edges: [{ from: 'root', to: child.id, type: 'contains' }, { from: 'root', to: child.id, type: 'depends_on', note: bad, by: 'user' }],
    jobs: [{ id: 'job-1', status: 'queued', queuedElsewhere: true, nodeId: 'root', label: bad }], history: [],
    objective: bad, successCriteria: bad,
    glossary: [{ id: 't1', term: bad, definition: bad, status: 'agreed' }, { id: 't2', term: bad, definition: `${bad}.`, status: 'proposed' }], inbox: [{ id: `i1${quoteBad}`, text: bad, at, state: 'open' }],
    discussions: { threads: [{ id: 'th1', nodeId: 'root', status: 'open', for: { name: bad }, messages: [{ id: 'm1', text: bad, by: { name: bad }, at }] }] },
    view: { pinnedAnswers: [{ nodeId: 'root', questionId: 'q1' }] } };
}

test('the escape replaces every character that can start a tag, an entity or end an attribute', () => {
  assert.equal(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`), '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;');
  assert.equal(escapeHtml(null), ''); assert.equal(escapeHtml(undefined), ''); assert.equal(escapeHtml(0), '0');
});

test('the inspector helpers escape the idea, its findings, questions, connections and notes', () => {
  const map = poisonedMap(), [root, child] = map.nodes;
  escaped(claimsHtml(root));
  escaped(limitationsHtml(root, { live: true, map }));
  clean(optionLimitationNotes(root, root.options[0]));
  escaped(optionsHtml(root));
  escaped(discussionHtml(map, root, { live: true }));
  escaped(doneWhenSection(root, { live: true, completed: false }));
  escaped(notesHtml(root));
  escaped(hypothesisHtml(child));
  escaped(pinnedAnswersHtml(map, map.view.pinnedAnswers, { selectedId: child.id, open: true, live: true }));
  escaped(goalSectionHtml(map));
  clean(goalEditorHtml(map, { drafts: { 'guidance-objective': bad } }));
  escaped(connectionsHtml(child, map, { live: true }));
  clean(linkEditorHtml(root, map, { drafts: { [`link-note-root`]: bad }, shown: true }));
  clean(reviewStepHtml({ map, nodeId: 'root', index: 0, total: 1 }));
  escaped(importanceHtml(root.questions[0]));
  clean(promptedByHtml(root.questions[0], { status: { facts: [{ id: 'f1', text: bad }] } }));
  clean(changeEditorHtml(root, root.questions[0], { draft: bad }));
  clean(scenarioHtml(map, child, { live: true }));
});

test('the map-level panels escape titles, sources, terms, thoughts and queued work', () => {
  const map = poisonedMap();
  escaped(sourcesHtml(sourceLibrary(map)));
  escaped(outlineHtml(outlineRows(map), { glyphs: {} }));
  clean(branchBarHtml(map, 'root'));
  clean(assumptionsHtml(assumptionRegister(map), { live: true }));
  escaped(glossaryHtml(map));
  escaped(earlierThoughtsHtml(map, { live: true }));
  escaped(elsewhereBarHtml(map));
});

test('the home screen, the rail and the import conflict escape map titles', () => {
  const listed = [{ id: `map${quoteBad}`, title: bad, revision: 1, nodes: 1, updatedAt: at, library: {} }];
  escaped(homeHtml(homeCards(listed)));
  escaped(railHtml(listed, { currentId: null }));
  escaped(importConflictHtml({ existing: { title: bad, nodes: 1, revision: 1 }, incoming: { title: bad, nodes: 1, revision: 1 } }));
});

test('versions, recovery, since your visit, impact, the next question and record drafts escape map text', () => {
  const map = poisonedMap(), [root] = map.nodes;
  escaped(recoverHtml({ problem: 'invalid-json', versions: [{ id: quoteBad, at, revision: bad, labels: [], name: bad }], unusable: [] }));
  const ideas = items => ({ items, total: items.length });
  escaped(sinceVisitHtml({ newFindings: ideas([{ id: quoteBad, title: bad }]), newQuestions: 0, waitingNow: 0, flagged: ideas([{ id: quoteBad, title: bad }]), staleNow: 1, stopped: ideas([]), newDirections: 0 }, { when: bad }));
  escaped(impactHtml(map, root));
  const waiting = { ...map, nodes: [{ ...root, status: 'awaiting-answer', stale: false, questions: [{ id: `q2${quoteBad}`, text: bad, answer: null }] }, map.nodes[1]] };
  escaped(nextQuestionPanel({ focusNode() {}, rerender() {} }).html(waiting));
  const running = { id: quoteBad, status: 'running', worker: bad, startedAt: at };
  escaped(draftStatusHtml({ pending: running, failed: null }, { listening: true, live: true, prefix: 'adr', doing: 'drafting' }));
  escaped(draftStatusHtml({ pending: null, failed: { error: bad } }, { live: true, prefix: 'adr', failure: 'It failed.' }));
  escaped(draftReviewHtml({ prefix: 'adr', draft: { item: { id: quoteBad, text: bad }, proposal: { id: quoteBad } }, edits: {}, heading: 'Draft', note: 'Note', label: 'Text' }));
  escaped(draftAskHtml({ map, prefix: 'adr', chosen: [], preview: null, heading: 'Ask', intro: 'Choose', reads: () => '', empty: 'Nothing yet' }));
  escaped(answerReviewHtml({ map: { ...map, jobs: [{ id: quoteBad, type: 'check-answers', status: 'failed', error: bad }] }, listening: false, live: true }));
});

test('the branch restore preview and More filters escape titles and messages', () => {
  const titled = [{ title: bad }];
  escaped(branchRestoreHtml({ node: { title: bad }, conflicts: [{ message: bad, nodes: titled }], nodes: [{ title: bad, change: 'changed' }], nextOffset: null,
    counts: { changed: 1, readded: 0, removed: 0, linksAdded: 0, linksRemoved: 0, reopened: 1, flaggedInside: 1, affected: 1, flagged: 0, questionsSetAside: 0 },
    reopened: titled, flaggedInside: titled, affected: titled }));
  escaped(moreFiltersHtml([{ id: 'state:assumption', kind: 'state', short: bad, nodes: [] }]));
});

test('the command palette lists idea titles, and the minimap idea states, escaped', () => {
  const element = () => ({ value: '', attributes: {}, innerHTML: '', textContent: '', dataset: {}, hidden: true, handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; }, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
    showModal() {}, focus() {} });
  const dom = { '#command-dialog': element(), '#command-input': element(), '#command-list': element(), '#command-count': element(), '#commands-open': element() };
  globalThis.document = { activeElement: null, addEventListener() {}, querySelector: () => null };
  try {
    const palette = commandPalette({ $: selector => dom[selector], $$: () => [], state: { visibleMap: poisonedMap() }, focusNode() {}, openEditor() {}, toast() {} });
    palette.open();
    dom['#command-input'].value = 'img'; dom['#command-input'].handlers.input();
    escaped(dom['#command-list'].innerHTML);
  } finally { delete globalThis.document; }

  const parts = { '#minimap-toggle': element(), '#minimap': element(), '#minimap-dots': element(), '#minimap-view': element(), '#minimap-selected': element() };
  globalThis.localStorage = { getItem: () => 'on', setItem() {} };
  try {
    const map = poisonedMap(); map.nodes[0].status = bad;
    const state = { visibleMap: map, selected: null, positions: {}, x: 0, y: 0, scale: 1 };
    minimapPanel({ $: selector => parts[selector], state, positions: () => ({ root: { x: 0, y: 0 } }), viewport: () => ({ width: 900, height: 450 }), moveView() {} }).render();
    clean(parts['#minimap-dots'].innerHTML);
    assert.match(parts['#minimap-dots'].innerHTML, /class="&lt;img/);
  } finally { delete globalThis.localStorage; }
});
