import test from 'node:test';
import assert from 'node:assert/strict';
import { pinnedAnswersHtml } from '../skills/explore/assets/pinned-answers.js';
import { closeSavedEditor, ideaEditorClick } from '../skills/explore/assets/idea-editors.js';
import { answerSavedText, listensFor } from '../skills/explore/assets/listening.js';
import { detailPanel, detailFocusKey, openFolds, rememberFold } from '../skills/explore/assets/detail-panel.js';
import { createSync } from '../skills/explore/assets/sync.js';
import { createRouting } from '../skills/explore/assets/routing.js';
import { selection } from '../skills/explore/assets/selection.js';
import { createMapDialog } from '../skills/explore/assets/create-map.js';

// The inspector (detail-panel.js), the poll and change queue (sync.js), routing, selection and the create dialog,
// imported and run with the page and the server replaced by fakes (UICODE-9). This verifies control replacement
// decisions, not browser-native undo or IME behavior itself.
const listeningFor = state => (mapId = state.map?.id) => listensFor(state.bridge, mapId);
function harness({ question = false, hypothesis = false, formAs = null, preferences = {} } = {}) {
  const actCalls = [];
  const node = id => ({ id, kind: 'research', title: id, summary: 'Saved premise', body: 'Saved premise',
    status: 'suggested', reviewState: 'unreviewed', questions: [], sources: [] });
  const state = { map: { id: 'map-a' }, selected: 'node-a', historyStep: null, helpSeen: new Set(),
    visibleMap: { nodes: [node('node-a'), node('node-b')], edges: [], jobs: [] },
    editors: {}, drafts: { 'node-a-title': 'Submitted title', 'node-a-branch': 'Submitted body' }, bridge: {} };
  const document = { activeElement: null };
  let writes = 0, complete, markup = '', menuOpen = false;
  const fields = new Map(), controlSpecs = [];
  let controls = [];
  const field = (key, value, name) => ({ owner: detail, dataset: { draft: key }, value, name,
    readOnly: false, selectionStart: 2, selectionEnd: 2,
    focus() { document.activeElement = this; }, setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; } });
  const control = spec => ({ owner: detail, dataset: {}, ...spec,
    getAttribute(name) { return this[name] ?? null; },
    closest(selector) { return selector === 'form' ? this.form : this.editor; },
    focus() { document.activeElement = this; } });
  const detail = { dataset: { nodeId: 'node-a', history: 'false' }, scrollTop: 0,
    contains: element => !!element && element.owner === detail,
    querySelectorAll: selector => selector === '[data-draft]' ? [...fields.values()] : selector === 'button, a[href], summary' ? controls : [],
    querySelector: selector => (selector === '.item-menu:not([hidden])' && menuOpen ? { hidden: false } : null),
    focus() { document.activeElement = this; },
    set innerHTML(value) {
      writes++; markup = value; document.activeElement = null;
      for (const [key, previous] of fields) fields.set(key, field(key, state.drafts[key] ?? '', previous.name));
      controls = controlSpecs.map(control);
    } };
  const focusDraft = (key, value) => {
    state.drafts[key] = value;
    if (!fields.has(key)) fields.set(key, field(key, value));
    const current = fields.get(key); current.value = value; current.focus();
    return current;
  };
  fields.set('node-a-title', field('node-a-title', 'Submitted title', 'title'));
  fields.set('node-a-branch', field('node-a-branch', 'Submitted body', 'body'));
  if (hypothesis) { fields.set('node-a-kind', field('node-a-kind', 'hypothesis', 'kind')); fields.set('node-a-test', field('node-a-test', '  Time it.  ', 'test')); }
  focusDraft('node-a-title', 'Submitted title');
  const pending = new Promise(resolve => { complete = resolve; });
  const selectors = [];
  const panel = detailPanel({ $: selector => { selectors.push(selector); return detail; }, state, document,
    act: (...args) => { actCalls.push(args); return pending; }, toast: () => {}, listening: listeningFor(state),
    briefStatus: () => null, branchRestoreHtml: () => '', rememberHelp: () => {}, read: key => preferences[key] ?? null,
    FormData: class {
      constructor(form) { this.entries = form.querySelectorAll().map(field => [field.name, field.value]); }
      [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
    } });
  const button = { disabled: false };
  const submittedFields = question ? [field('question-a', 'Submitted answer', 'answer')] : [...fields.values()];
  if (question) { fields.set('question-a', submittedFields[0]); focusDraft('question-a', 'Submitted answer'); }
  const form = { id: 'suggest-form', dataset: { nodeId: 'node-a' },
    querySelectorAll: () => submittedFields };
  if (question) { form.id = ''; form.dataset.question = 'question-a'; }
  if (formAs) Object.assign(form, formAs); // Another form of the inspector, with its own fields.
  const focusControl = spec => { controlSpecs.push(spec); const current = control(spec); controls.push(current); current.focus(); return current; };
  return { state, document, detail, button, complete, focusDraft, focusControl, render: panel.render, actCalls,
    clearControls: () => { controlSpecs.length = 0; }, markup: () => markup, selectors,
    writes: () => writes, submit: () => panel.submit({ preventDefault() {}, target: form, submitter: button }),
    // form.requestSubmit() and some keyboard submissions give no submitter (#153).
    submitWithoutSubmitter: () => panel.submit({ preventDefault() {}, target: Object.assign(form, { querySelector: selector => (selector === 'button[type="submit"]' ? button : null) }), submitter: null }),
    openMenu: open => { menuOpen = open; } };
}

// #153: a focused select has no caret to restore, a submission may have no submitter, and a poll leaves an open ⋯ menu.
test('a focused control without a caret is refocused without setting one', () => {
  const h = harness(), select = h.document.activeElement;
  select.selectionStart = select.selectionEnd = undefined; delete select.setSelectionRange;
  h.render(true);
  assert.equal(h.writes(), 1);
  assert.equal(h.document.activeElement.dataset.draft, select.dataset.draft);
  assert.equal(h.document.activeElement.selectionStart, 2, 'setSelectionRange is not called with no caret');
});
test('a submission without a submitter disables and restores the form\'s submit button', async () => {
  const h = harness(), saving = h.submitWithoutSubmitter();
  assert.equal(h.button.disabled, true);
  h.complete(true); await saving;
  assert.equal(h.button.disabled, false);
  assert.equal(h.actCalls.length, 1);
});
test('a poll leaves an open ⋯ menu in the inspector alone, and renders once it closes', () => {
  const h = harness(); h.document.activeElement = null; h.openMenu(true);
  h.render();
  assert.equal(h.writes(), 0); assert.equal(h.state.detailDeferred, true);
  h.render(true);
  assert.equal(h.writes(), 1, 'a forced render, after the user acts, still draws');
  h.openMenu(false); h.render();
  assert.equal(h.writes(), 2); assert.equal(h.state.detailDeferred, false);
});

test('polling preserves an active draft control and renders deferred detail after focus leaves', () => {
  const h = harness(), field = h.document.activeElement;
  h.render();
  assert.equal(h.writes(), 0);
  assert.equal(h.document.activeElement, field);
  assert.equal(h.state.detailDeferred, true);
  h.document.activeElement = null;
  h.render();
  assert.equal(h.writes(), 1);
  assert.equal(h.state.detailDeferred, false);
});

test('selection and history changes bypass draft rendering deferral', () => {
  for (const change of [h => { h.state.selected = 'node-b'; }, h => { h.state.historyStep = 0; }]) {
    const h = harness();
    change(h); h.render();
    assert.equal(h.writes(), 1);
    assert.equal(h.state.detailDeferred, false);
    assert.equal(h.detail.dataset.history, String(h.state.historyStep !== null));
  }
});

test('a successful submission clears its drafts and forces detail cleanup on the same node', async () => {
  const h = harness(), saving = h.submit();
  assert.equal(h.button.disabled, true);
  h.complete(true); await saving;
  assert.equal(h.state.drafts['node-a-title'], undefined);
  assert.equal(h.state.drafts['node-a-branch'], undefined);
  assert.equal(h.writes(), 1);
  assert.equal(h.button.disabled, false);
});

test('a pending submission cannot replace the active draft after node or map navigation', async () => {
  for (const differentMap of [false, true]) {
    const h = harness(), saving = h.submit();
    // Keeping the same selected ID across maps independently exercises the map guard.
    if (differentMap) h.state.map = { id: 'map-b' };
    else h.state.selected = 'node-b';
    h.detail.dataset.nodeId = h.state.selected;
    const key = `${h.state.selected}-revision`, field = h.focusDraft(key, 'New unsaved draft');
    h.complete(true); await saving;
    assert.equal(h.writes(), 0);
    assert.equal(h.document.activeElement, field);
    assert.equal(h.state.drafts[key], 'New unsaved draft');
    assert.equal(h.button.disabled, false);
  }
});

test('a pending submission can finish after navigation to the welcome screen', async () => {
  const h = harness(), saving = h.submit();
  h.state.map = null; h.state.visibleMap = null; h.state.selected = null;
  h.document.activeElement = null;
  h.complete(true); await saving;
  assert.equal(h.writes(), 0);
  assert.equal(h.state.drafts['node-a-title'], undefined);
  assert.equal(h.button.disabled, false);
});

test('failed submissions keep the active draft and do not force rendering', async () => {
  const h = harness(), field = h.document.activeElement, saving = h.submit();
  h.complete(false); await saving;
  assert.equal(h.writes(), 0);
  assert.equal(h.document.activeElement, field);
  assert.equal(h.state.drafts['node-a-title'], 'Submitted title');
  assert.equal(h.button.disabled, false);
});

test('edits made while a save is pending remain in their original focused control', async () => {
  const h = harness(), saving = h.submit();
  const current = h.focusDraft('node-a-title', 'A newer direction');
  h.complete(true); await saving;
  assert.equal(h.state.drafts['node-a-title'], 'A newer direction');
  assert.equal(h.state.drafts['node-a-branch'], undefined);
  assert.equal(h.document.activeElement, current);
  assert.equal(h.writes(), 0);
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /value="A newer direction"/);
});

test('finishing one form does not replace an active draft in another form on the same node', async () => {
  const h = harness(), saving = h.submit();
  const current = h.focusDraft('node-a-revision', 'A newly changed premise');
  h.complete(true); await saving;
  assert.equal(h.state.drafts['node-a-title'], undefined);
  assert.equal(h.state.drafts['node-a-revision'], 'A newly changed premise');
  assert.equal(h.document.activeElement, current);
  assert.equal(h.writes(), 0);
});

test('an answer cannot be edited while saving and becomes editable again on failure', async () => {
  const h = harness({ question: true }), current = h.document.activeElement, saving = h.submit();
  assert.equal(current.readOnly, true);
  h.complete(false); await saving;
  assert.equal(current.readOnly, false);
  assert.equal(h.state.drafts['question-a'], 'Submitted answer');
});

test('saving the last open answer moves focus to that saved answer, not the whole inspector (UX-30)', async () => {
  const h = harness({ question: true });
  h.state.visibleMap.nodes[0].questions = [{ id: 'question-a', text: 'Which phones?' }];
  h.state.map.nodes = h.state.visibleMap.nodes;
  const records = () => [...h.markup().matchAll(/data-answer-for="([^"]+)" tabindex="-1"/g)].map(([, id]) => ({ owner: h.detail, tagName: 'DIV', dataset: { answerFor: id }, closest: () => null, getAttribute: () => null, focus() { h.document.activeElement = this; } }));
  const all = h.detail.querySelectorAll;
  h.detail.querySelectorAll = selector => (selector === '[data-answer-for]' ? records() : all(selector));
  const saving = h.submit();
  assert.equal(h.document.activeElement?.dataset?.answerFor, 'question-a', 'the pending answer shows as saved and takes focus at once');
  h.state.visibleMap.nodes[0].questions[0].answer = 'Submitted answer'; // What the saved map brings back.
  h.complete(true); await saving;
  assert.equal(h.document.activeElement?.dataset?.answerFor, 'question-a', 'after the save, focus is still on the saved answer');
});

test('refresh restores keyboard focus to the same detail action, submit button, summary, or source', () => {
  const specs = [
    { tagName: 'BUTTON', dataset: { explore: 'node-a' } },
    { tagName: 'BUTTON', form: { id: 'suggest-form', dataset: {} } },
    { tagName: 'SUMMARY', editor: { dataset: { editor: 'suggest' } } },
    { tagName: 'A', href: 'https://example.test/evidence' },
  ];
  for (const spec of specs) {
    const h = harness(); h.render();
    const before = h.focusControl(spec);
    h.render();
    assert.equal(h.writes(), 1);
    assert.notEqual(h.document.activeElement, before, 'The refreshed DOM uses a new control.');
    assert.equal(h.document.activeElement?.tagName, spec.tagName);
    assert.deepEqual(h.document.activeElement?.dataset, spec.dataset || {});
    assert.equal(h.state.detailDeferred, false);
  }
});

// The controls in real Pinned answers markup, as focus specs: each button's data attributes and the details it sits in.
function pinSpecs(html) {
  const specs = [], open = [];
  const camel = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  for (const [tag] of html.matchAll(/<\/?details[^>]*>|<summary>|<button[^>]*>/g)) {
    if (tag.startsWith('</details')) { open.pop(); continue; }
    if (tag.startsWith('<details')) { open.push(tag.match(/data-editor="([^"]+)"/)?.[1] ?? null); continue; }
    const editor = open.at(-1) ? { dataset: { editor: open.at(-1) } } : undefined;
    if (tag === '<summary>') { specs.push({ tagName: 'SUMMARY', editor }); continue; }
    const dataset = Object.fromEntries([...tag.matchAll(/data-([a-z-]+)="([^"]*)"/g)].map(([, name, value]) => [camel(name), value]));
    specs.push({ tagName: 'BUTTON', dataset, editor });
  }
  return specs;
}

test('refresh restores focus to the same pin control, even when two pins come from one idea', () => {
  const map = { nodes: [{ id: 'node-b', title: 'Budget', questions: [{ id: 'q-1', text: 'How much?', answer: 'x'.repeat(400) }, { id: 'q-2', text: 'Who for?', answer: 'Rangers.' }] }] };
  const specs = pinSpecs(pinnedAnswersHtml(map, [{ nodeId: 'node-b', questionId: 'q-1' }, { nodeId: 'node-b', questionId: 'q-2' }], { selectedId: 'node-a', open: true, live: true }));
  assert.equal(specs.filter(spec => spec.tagName === 'BUTTON').length, 4); assert.equal(specs.filter(spec => spec.tagName === 'SUMMARY').length, 2);
  for (const target of specs) {
    const h = harness(); h.render();
    for (const spec of specs.filter(spec => spec !== target)) h.focusControl(spec);
    const before = h.focusControl(target);
    h.render();
    assert.notEqual(h.document.activeElement, before, 'The refreshed DOM uses a new control.');
    assert.equal(h.document.activeElement?.tagName, target.tagName);
    assert.deepEqual(h.document.activeElement?.dataset, target.dataset || {});
    assert.equal(h.document.activeElement?.editor?.dataset.editor, target.editor?.dataset.editor);
  }
});

test('a removed detail action returns keyboard focus to its panel, not an unrelated action', () => {
  const h = harness();
  h.focusControl({ tagName: 'BUTTON', dataset: { accept: 'node-a' } });
  h.clearControls(); h.render();
  assert.equal(h.document.activeElement, h.detail);
  assert.equal(h.detail.tabIndex, -1);
});

test('superseded questions stay readable without an answer control', () => {
  const h = harness();
  h.state.visibleMap.nodes[0].status = 'interrupted';
  h.state.visibleMap.nodes[0].questions = [{ id: 'old-question', text: 'The earlier question', answer: null, supersededAt: '2026-10-29T12:00:00Z' }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /The earlier question/);
  assert.match(h.markup(), /Superseded by a changed premise; no answer is needed/);
  assert.doesNotMatch(h.markup(), /data-question="old-question"|data-draft="old-question"/);
  h.state.visibleMap.nodes[0].questions[0].answer = 'The original user answer';
  h.render();
  assert.match(h.markup(), /Answer from an earlier premise/);
  assert.match(h.markup(), /The original user answer/);
  assert.doesNotMatch(h.markup(), /data-question="old-question"|data-draft="old-question"/);
});

test('the inspector says who answered and who accepted, and nothing for unattributed records', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'explored'; node.completed = true; node.reviewState = 'accepted'; node.acceptedBy = { name: 'Ana' };
  node.questions = [{ id: 'q-1', text: 'Who decides?', answer: 'The owner.', answeredAt: '2026-11-03T10:00:00Z', answeredBy: { name: 'Ana' } },
    { id: 'q-2', text: 'When?', answer: 'Soon.', answeredAt: '2026-11-04T10:00:00Z' }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /Answered by Ana · /);
  assert.equal(h.markup().match(/Answered by/g).length, 1);
  assert.match(h.markup(), /Accepted by Ana/);
  node.acceptedBy = 'user'; h.render();
  assert.doesNotMatch(h.markup(), /Accepted by/);
});

test('the inspector reads findings first, then what to do, then where the idea sits; empty sections are left out (UX-9)', () => {
  const h = harness();
  const [node, other] = h.state.visibleMap.nodes;
  Object.assign(node, { status: 'awaiting-answer', body: 'What the agent found.', sources: [{ title: 'A source', url: 'https://example.com', note: 'Why it matters' }],
    questions: [{ id: 'q-1', text: 'Which way?' }] });
  h.document.activeElement = null; h.render(true);
  const headings = markup => [...markup.matchAll(/<h3 class="section-label">([^<]+)<\/h3>/g)].map(match => match[1]);
  assert.deepEqual(headings(h.markup()), ['Notes & findings', 'Sources & evidence'], 'an idea with no neighbours, links, impact or threads shows none of those sections');
  assert.doesNotMatch(h.markup(), /Impact|Connected thinking|discussion-heading/);
  other.parentId = node.id; h.state.visibleMap = { ...h.state.visibleMap, edges: [{ from: node.id, to: other.id, type: 'contains' }, { from: other.id, to: node.id, type: 'depends_on', addedBy: 'user' }] }; // A new map object, as each fetch brings.
  h.render(true);
  const markup = h.markup(), at = text => markup.indexOf(text);
  assert.deepEqual(headings(markup), ['Notes & findings', 'Sources & evidence', 'Nearby ideas', 'Connected thinking', 'Impact']);
  assert.ok(at('detail-summary') < at('Notes & findings') && at('Sources & evidence') < at('class="detail-actions"') && at('class="detail-actions"') < at('Which way?')
    && at('Which way?') < at('Add a direction') && at('Add a direction') < at('Nearby ideas'), 'Read, then Act, then Context');
});

test('Nearby ideas and Impact are closed disclosures unless this browser keeps them open, for every idea (#237)', () => {
  const folded = preferences => {
    const h = harness({ preferences });
    const [node, other] = h.state.visibleMap.nodes;
    other.parentId = node.id; other.status = 'explored';
    h.state.visibleMap = { ...h.state.visibleMap, edges: [{ from: node.id, to: other.id, type: 'contains' }] };
    h.document.activeElement = null; h.render(true);
    return h.markup();
  };
  const closed = folded({});
  assert.match(closed, /<details class="context-fold" data-context-fold="nearby"><summary><h3 class="section-label">Nearby ideas<\/h3> <span class="fold-count">\(1\)<\/span><\/summary><button class="relationship" data-select="node-b">/);
  assert.match(closed, /<details class="context-fold" data-context-fold="impact"><summary><h3 class="section-label">Impact<\/h3> <span class="impact-band low">Low impact<\/span><\/summary>/);
  const open = folded({ 'explore-fold-nearby': 'open', 'explore-fold-impact': 'closed' });
  assert.match(open, /data-context-fold="nearby" open>/);
  assert.match(open, /data-context-fold="impact"><summary>/);
});

test('opening or closing a fold is remembered under its own name, and other disclosures are left alone (#237)', () => {
  const written = [];
  const write = (key, value) => written.push([key, value]);
  rememberFold({ target: { dataset: { contextFold: 'impact' }, open: true } }, write);
  rememberFold({ target: { dataset: { contextFold: 'nearby' }, open: false } }, write);
  rememberFold({ target: { dataset: { editor: 'suggest' }, open: true } }, write);
  assert.deepEqual(written, [['explore-fold-impact', 'open'], ['explore-fold-nearby', 'closed']]);
  assert.deepEqual(openFolds(key => ({ 'explore-fold-impact': 'open' })[key] ?? null), { nearby: false, impact: true });
  const inFold = name => ({ tagName: 'SUMMARY', dataset: {}, getAttribute: () => null,
    closest: selector => (selector === 'details[data-context-fold]' ? { dataset: { contextFold: name } } : null) });
  assert.notEqual(detailFocusKey(inFold('nearby')), detailFocusKey(inFold('impact')), 'focus comes back to the same fold after a redraw');
});

test('the inspector reports the branch investigation, not later helper work on the same idea', () => {
  const h = harness();
  h.state.visibleMap.nodes[0].status = 'interrupted';
  h.state.visibleMap.jobs = [
    { id: 'job-a', nodeId: 'node-a', status: 'failed', error: 'The investigation could not reach its sources.' },
    { id: 'job-b', type: 'question-help', nodeId: 'node-a', status: 'failed', error: 'Help was not available.' },
    { id: 'job-c', type: 'map-check', nodeId: null, status: 'queued' },
  ];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /could not reach its sources/);
  assert.doesNotMatch(h.markup(), /Help was not available/);
});

test('queued branches promise pickup only when a listener covers their map', () => {
  const cases = [
    [{ listening: true }, true],
    [{ listening: true, scopes: [{ mapId: 'map-b', listening: true }] }, false],
    [{ listening: true, scopes: [{ mapId: 'map-a', listening: true }] }, true],
    [{ listening: true, scopes: [{ mapId: null, listening: true }] }, true],
    [{ listening: false, scopes: [{ mapId: 'map-a', listening: true }] }, false],
  ];
  for (const [bridge, connected] of cases) {
    const h = harness(); h.state.bridge = bridge;
    h.state.visibleMap.nodes[0].status = 'queued';
    h.document.activeElement = null; h.render();
    assert.equal(h.markup().includes('Your agent will pick up this branch next.'), connected);
    assert.equal(h.markup().includes('Saved in the queue. Connect your agent to start exploring it.'), !connected);
  }
});

test('after the last answer nothing says the branch will continue unless an agent listens (UX-23)', () => {
  assert.equal(answerSavedText({ continues: true, listening: true }), 'Answer saved. Your agent will continue this branch.');
  assert.equal(answerSavedText({ continues: true, listening: false }), 'Answer saved. The branch is queued; connect your agent to continue it.');
  assert.equal(answerSavedText({ continues: false, listening: true }), 'Answer saved.');
  for (const [bridge, listening] of [[{ listening: true }, true], [{ listening: false }, false]]) {
    const h = harness(); h.state.bridge = bridge;
    Object.assign(h.state.visibleMap.nodes[0], { status: 'queued', questions: ['q-1', 'q-2'].map(id => ({ id, text: id, answer: 'Yes', jobId: 'job-1' })) });
    h.document.activeElement = null; h.render();
    assert.match(h.markup(), /That’s all for now\./);
    assert.equal(h.markup().includes('Your agent will continue this branch.'), listening);
    assert.equal(h.markup().includes('connect your agent to continue it'), !listening);
  }
});

// sync.js with the page replaced: what it draws, says and closes is recorded by the overrides.
function syncFor(state, overrides) {
  return createSync({ state, savedMap: () => state.map, busy: () => false, listening: listeningFor(state), document: { hidden: false },
    sinceVisit: { prune() {} }, alerts: { notice() {} }, home: { shown: () => false, show() {} }, connection() {}, checkGitStatus() {},
    toast() {}, showWelcome() {}, ...overrides, render: { rail() {}, map() {}, detail() {}, ...overrides.render } });
}

test('agent coverage changes refresh queued guidance even without a map revision', async () => {
  for (const [before, after, expectedRenders] of [[false, true, 1], [true, false, 1], [false, false, 0]]) {
    const bridge = covered => ({ listening: true, scopes: [{ mapId: covered ? 'map-a' : 'map-b', listening: true }] });
    const state = { map: { id: 'map-a', revision: 2 }, bridge: bridge(before), openVersion: 0 };
    let renders = 0;
    const sync = syncFor(state, { api: async () => ({ maps: [{ id: 'map-a', revision: 2 }], bridge: bridge(after) }), render: { detail() { renders++; } } });
    await sync.refresh();
    assert.equal(renders, expectedRenders);
  }
});

function refreshHarness({ listed, fetched, mutateDuringFetch = false }) {
  const state = { map: { id: 'map-a', revision: 5, fingerprint: 'f1', title: 'Shown' }, bridge: {}, mutations: 0, outsideSeen: {}, openVersion: 0 };
  const events = { renders: 0, toasts: [], welcome: 0, noticed: [] };
  const sync = syncFor(state, { alerts: { notice: (before, after) => events.noticed.push([before.title, after.title]) },
    api: async route => {
      if (route.startsWith('/maps?')) return { maps: listed ? [listed] : [], bridge: {} };
      if (mutateDuringFetch) state.mutations++;
      return fetched;
    },
    render: { map() { events.renders++; } },
    toast(message) { events.toasts.push(message); }, showWelcome() { events.welcome++; state.map = null; } });
  return { state, events, refresh: sync.refresh };
}

test('a pull with the same or an older revision replaces the shown map and says so once', async () => {
  for (const revision of [5, 3]) {
    const pulled = { id: 'map-a', revision, fingerprint: 'f2', title: 'Pulled', outsideChange: { at: 't1', preserved: null } };
    const h = refreshHarness({ listed: { id: 'map-a', revision, fingerprint: 'f2' }, fetched: pulled });
    await h.refresh();
    assert.equal(h.state.map.title, 'Pulled', `revision ${revision}`);
    assert.equal(h.events.renders, 1);
    assert.deepEqual(h.events.toasts, ['Updated from a change outside Explore, for example a pull.']);
    await h.refresh();
    assert.equal(h.events.toasts.length, 1, 'the note appears once');
  }
});

test('a fetched map never replaces a save made in this tab meanwhile', async () => {
  const h = refreshHarness({ listed: { id: 'map-a', revision: 5, fingerprint: 'f2' }, fetched: { id: 'map-a', revision: 5, fingerprint: 'f2', title: 'Older' }, mutateDuringFetch: true });
  await h.refresh();
  assert.equal(h.state.map.title, 'Shown'); assert.equal(h.events.renders, 0);
});

test('a removed or unreadable open map is explained instead of reported as a lost connection', async () => {
  let h = refreshHarness({ listed: null });
  await h.refresh();
  assert.equal(h.events.welcome, 1); assert.match(h.events.toasts[0], /no longer in the workspace/);
  h = refreshHarness({ listed: { id: 'map-a', unreadable: true, problem: 'conflict-markers' } });
  await h.refresh();
  assert.equal(h.events.welcome, 1); assert.match(h.events.toasts[0], /unresolved Git conflict/);
});

function createHarness() {
  const requests = [], opened = [], messages = [];
  let submit, resets = 0, refreshes = 0;
  const button = { disabled: false }, error = { textContent: '' };
  const idea = { value: 'Submitted idea', focus() {} }, title = { value: 'Submitted title' };
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const form = { querySelector: () => button, reset() { resets++; idea.value = ''; title.value = ''; },
    addEventListener(event, callback) { if (event === 'submit') submit = callback; } };
  const elements = { '#create-form': form, '#create-dialog': dialog, '#create-error': error, '#idea': idea, '#title': title };
  const state = { openVersion: 0 };
  const create = createMapDialog({ $: selector => elements[selector], state,
    api: async () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    refresh: async () => { refreshes++; }, openMap: async id => { opened.push(id); state.openVersion++; },
    toast: message => messages.push(message), FormData: class {
      constructor() { this.values = { idea: idea.value, title: title.value }; }
      get(key) { return this.values[key]; }
    } });
  assert.equal(submit, create.submit, 'the dialog saves on its form\'s submit');
  create.show();
  return { dialog, idea, title, error, button, requests, opened, messages, open: create.show,
    resets: () => resets, refreshes: () => refreshes, navigate: () => { state.openVersion++; },
    submit: () => submit({ preventDefault() {}, target: form, submitter: button }) };
}

test('creating an unchanged exploration closes the dialog and opens the saved map', async () => {
  const h = createHarness(), saving = h.submit();
  h.requests[0].resolve({ id: 'created-a', title: 'Submitted title' }); await saving;
  assert.equal(h.dialog.open, false);
  assert.equal(h.resets(), 1);
  assert.deepEqual(h.opened, ['created-a']);
  assert.equal(h.refreshes(), 1);
  assert.equal(h.button.disabled, false);
});

test('a delayed creation preserves an edited or reopened dialog without changing navigation', async () => {
  for (const change of [h => { h.idea.value = 'Newer idea'; }, h => { h.dialog.close(); h.open(); }, h => { h.dialog.close(); h.open(); h.idea.value = 'Newer idea'; }]) {
    const h = createHarness(), saving = h.submit();
    change(h); const newerIdea = h.idea.value;
    h.requests[0].resolve({ id: 'created-a', title: 'Submitted title' }); await saving;
    assert.equal(h.dialog.open, true);
    assert.equal(h.idea.value, newerIdea);
    assert.equal(h.resets(), 0);
    assert.deepEqual(h.opened, []);
    assert.equal(h.refreshes(), 1, 'The saved exploration still refreshes the map list.');
    assert.equal(h.button.disabled, false);
    assert.match(h.messages.at(-1), /saved/);
  }
});

test('closing creation or navigating while it saves prevents a later navigation takeover', async () => {
  for (const change of [h => h.dialog.close(), h => h.navigate()]) {
    const h = createHarness(), saving = h.submit();
    change(h);
    h.requests[0].resolve({ id: 'created-a', title: 'Submitted title' }); await saving;
    assert.deepEqual(h.opened, []);
    assert.equal(h.resets(), 0);
    assert.equal(h.refreshes(), 1);
  }
});

test('an older creation cannot enable a newer pending submission', async () => {
  const h = createHarness(), earlier = h.submit();
  h.dialog.close(); h.open(); h.idea.value = 'Newer idea';
  assert.equal(h.button.disabled, false);
  const newer = h.submit();
  h.requests[0].resolve({ id: 'created-a', title: 'Submitted title' }); await earlier;
  assert.equal(h.button.disabled, true);
  assert.equal(h.dialog.open, true);
  h.requests[1].resolve({ id: 'created-b', title: 'Newer title' }); await newer;
  assert.deepEqual(h.opened, ['created-b']);
  assert.equal(h.button.disabled, false);
});

test('creation errors attach only to the unchanged submitted dialog', async () => {
  for (const newerDraft of [false, true]) {
    const h = createHarness(), saving = h.submit();
    if (newerDraft) { h.dialog.close(); h.open(); h.idea.value = 'Newer idea'; }
    h.requests[0].reject(new Error('Disk unavailable')); await saving;
    assert.equal(h.error.textContent, newerDraft ? '' : 'Disk unavailable');
    assert.equal(h.dialog.open, true);
    assert.equal(h.resets(), 0);
    assert.equal(h.button.disabled, false);
    if (newerDraft) assert.match(h.messages.at(-1), /Disk unavailable/);
  }
});

test('a map list that was requested before another map opened never closes the new map', async () => {
  const state = { map: { id: 'map-a', revision: 5, fingerprint: 'f1' }, bridge: {}, mutations: 0, outsideSeen: {}, openVersion: 0 };
  const events = { welcome: 0, toasts: [] };
  const sync = syncFor(state, {
    api: async () => {
      // While this list is in flight the user creates and opens a new map.
      state.openVersion++; state.map = { id: 'map-new', revision: 1, fingerprint: 'f9' };
      return { maps: [{ id: 'map-a', revision: 5, fingerprint: 'f1' }], bridge: {} };
    },
    toast(message) { events.toasts.push(message); }, showWelcome() { events.welcome++; } });
  await sync.refresh();
  assert.equal(events.welcome, 0); assert.deepEqual(events.toasts, []);
});

test('after an edit is refused because of a pull, the pull is not announced again later', async () => {
  const state = { map: { id: 'map-a', revision: 5, fingerprint: 'f1' }, historyStep: null, mutations: 0, outsideSeen: {}, openVersion: 0 };
  const toasts = [];
  const sync = syncFor(state, {
    api: async route => {
      if (route.endsWith('/action')) throw new Error('This map changed outside Explore, for example after a pull.');
      return { id: 'map-a', revision: 5, fingerprint: 'f2', outsideChange: { at: 't1', preserved: null } };
    },
    toast(message) { toasts.push(message); } });
  assert.equal(await sync.act('node-a', 'suggest', { title: 'Mine' }), false);
  assert.equal(state.map.fingerprint, 'f2');
  assert.equal(state.outsideSeen['map-a'], 't1');
  assert.equal(toasts.length, 1);
});

test('changes go to the server one at a time, in order, and a saved one replaces the shown map', async () => {
  const state = { map: { id: 'map-a', revision: 1 }, historyStep: null, mutations: 0, outsideSeen: {}, openVersion: 0 };
  const sent = [], replies = [];
  let renders = 0, checks = 0;
  const sync = syncFor(state, { api: (route, body) => new Promise(resolve => { sent.push(body.type); replies.push(resolve); }),
    render: { map() { renders++; } }, checkGitStatus() { checks++; } });
  const first = sync.act('node-a', 'accept'), second = sync.act('node-a', 'cancel');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, ['accept'], 'the second waits for the first');
  assert.equal(state.mutating, true);
  replies[0]({ id: 'map-a', revision: 2 }); assert.equal(await first, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, ['accept', 'cancel']);
  replies[1]({ id: 'map-a', revision: 3 }); assert.equal(await second, true);
  assert.equal(state.map.revision, 3); assert.equal(state.mutations, 2); assert.equal(renders, 2); assert.equal(checks, 2);
  assert.equal(state.mutating, false);
  state.historyStep = 0; assert.equal(await sync.act('node-a', 'accept'), false, 'nothing is sent while History shows');
  assert.deepEqual(sent, ['accept', 'cancel']);
});

test('answers show how sure they are, open questions can wait, and waiting ones collapse', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [
    { id: 'q-decided', text: 'Who decides?', answer: 'The owner.', answerState: 'decided' },
    { id: 'q-old', text: 'Older one?', answer: 'Before certainty existed.' },
    { id: 'q-open', text: 'What budget?', answer: null },
    { id: 'q-later', text: 'Which venue?', answer: null, deferredAt: '2026-11-27T10:00:00Z' },
  ];
  h.document.activeElement = null; h.render();
  const markup = h.markup();
  assert.match(markup, /data-certainty="q-decided"[^>]*>.*<option value="decided" selected>Decided<\/option>/s);
  assert.match(markup, /data-certainty="q-old"[^>]*title="Certainty not recorded"/);
  assert.match(markup, /data-answer-later="q-open"/);
  assert.doesNotMatch(markup, /data-answer-later="q-later"/);
  assert.match(markup, /<details class="saved-for-later" data-editor="saved-for-later"><summary>Saved for later \(1\)<\/summary>.*data-question="q-later"/s);
  node.status = 'explored'; node.completed = true; h.render();
  assert.doesNotMatch(h.markup(), /data-answer-later/);
  assert.match(h.markup(), /data-certainty="q-decided"/, 'certainty can still be set on a finished branch');
});

test('an open question offers each option’s suggested answer as a starting point', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.options = [{ id: 'hands-on', title: 'Hands-on', description: 'd', fit: 'f', pros: [], cons: [], suggestedAnswer: 'I would start hands-on.' },
    { id: 'talk', title: 'Discussion', description: 'd', fit: 'f', pros: [], cons: [] }];
  node.recommendation = { optionId: null, missing: 'Budget.' };
  node.questions = [{ id: 'q-format', text: 'Which format?', answer: null }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /Start from a suggested answer/);
  assert.match(h.markup(), /data-suggest-answer="hands-on" data-question-id="q-format"/);
  assert.doesNotMatch(h.markup(), /data-suggest-answer="talk"/, 'only options with a draft are offered');
  assert.match(h.markup(), /No recommendation yet/);
});

test('each question has one ⋯ menu; dismissed ones collapse and a regenerating one shows its placeholder', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [
    { id: 'q-open', text: 'Budget?', answer: null },
    { id: 'q-done', text: 'Audience?', answer: 'Everyone.', answerState: 'decided', rating: 'good' },
    { id: 'q-gone', text: 'Leading one?', answer: null, dismissedAt: 't', ratingReason: 'Leading.' },
    { id: 'q-new', text: 'Vague one?', answer: null, dismissedAt: 't', replacedBy: 'pending' },
  ];
  h.document.activeElement = null; h.render();
  const markup = h.markup();
  assert.equal(markup.match(/aria-label="More for this question">/g).length, 2, 'the open and the answered question each have one menu');
  assert.match(markup, /data-menu="q-open"/); assert.match(markup, />Dismiss</, 'a regeneration is still pending, so dismissing does not continue the branch yet');
  assert.doesNotMatch(markup, /class="text-button" data-answer-later/, 'Answer later lives in the menu now');
  assert.match(markup, /You rated this a good question/);
  assert.match(markup, /<summary>Dismissed \(1\)<\/summary>.*Leading one\?.*data-q-restore/s);
  assert.match(markup, /Getting a new question…/); assert.match(markup, /Queued for your agent/);
});

test('questions come one at a time with a counter, earlier answers collapse, and Show all lists the batch', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [
    { id: 'q1', text: 'One?', answer: 'Done.', jobId: 'job-2' },
    { id: 'q2', text: 'Two?', answer: null, jobId: 'job-2' },
    { id: 'q3', text: 'Three?', answer: null, jobId: 'job-2' },
  ];
  h.document.activeElement = null; h.render();
  let markup = h.markup();
  assert.match(markup, /aria-live="polite"[^>]*>Question 2 of 3</);
  assert.match(markup, /data-question="q2"/); assert.doesNotMatch(markup, /data-question="q3"/, 'only the current question');
  assert.match(markup, /<summary>Your answers \(1\)<\/summary>/);
  assert.match(markup, /data-show-all-questions/); assert.match(markup, />Save</); assert.doesNotMatch(markup, /Save answer &amp; continue|Save answer & continue/);
  h.state.showAllQuestions = true; h.render();
  markup = h.markup();
  assert.match(markup, /data-question="q2"/); assert.match(markup, /data-question="q3"/); assert.match(markup, /data-show-one-question/);
  h.state.showAllQuestions = false; h.state.pendingAnswers = { q2: 'Saving…' }; h.render();
  assert.match(h.markup(), /Question 3 of 3/, 'a saved answer shows the next question before the server replies');
  assert.match(h.markup(), /data-question="q3"/);
});

test('a saved answer can be changed in place, and on a finished branch it is tried beside the original', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [{ id: 'q-a', text: 'Budget?', answer: 'Forty pounds.', answerState: 'tentative', previousAnswers: [{ answer: 'Ten pounds.', replacedAt: '2026-11-20T10:00:00Z' }] }, { id: 'q-b', text: 'When?', answer: null }];
  h.document.activeElement = null; h.render();
  let markup = h.markup();
  assert.match(markup, /data-q-change[^>]*data-question-id="q-a"/);
  assert.match(markup, /data-change-for="q-a"[^>]*hidden/);
  assert.match(markup, /data-save-change="change"[^>]*>Save</); assert.match(markup, /data-save-wording[^>]*>Save without re-running</);
  assert.match(markup, /Earlier answer/);
  node.questions[0].answeredBy = { name: 'Ana' }; node.questions[0].answeredAt = '2026-11-01T10:00:00Z'; node.questions[0].changedAt = '2026-11-20T10:00:00Z'; h.render();
  assert.match(h.markup(), /Answered by Ana · (20 Nov|Nov 20)/, 'the date is when the current answer was given');
  node.status = 'explored'; node.completed = true; node.questions = [node.questions[0]]; h.render();
  markup = h.markup();
  assert.match(markup, /data-save-change="fork"[^>]*>Try it beside the original</);
  assert.doesNotMatch(markup, /data-save-wording/);
  assert.doesNotMatch(markup, /data-what-if=|Explore beside the original/, 'one way to try a different answer, plus Restart');
});

test('a flagged finding offers Review this, and reviewing shows the step at the top of the inspector', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'explored'; node.completed = true; node.stale = true;
  node.reviewCauses = [{ sourceId: 'node-b', kind: 'premise-revised', at: '2026-11-27T10:00:00Z' }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /data-review-start="node-a"[^>]*>Review this</);
  h.state.map = { ...h.state.visibleMap, rootId: 'node-a', history: [] }; h.state.reviewing = {};
  h.render();
  assert.match(h.markup(), /^<section class="review-step"/);
  assert.match(h.markup(), /Item 1 of 1/); assert.match(h.markup(), /premise was revised/);
  assert.doesNotMatch(h.markup(), />Review this</, 'no second entry point while reviewing');
});

test('resolving a flag re-renders without ending the review, so the next flagged finding can follow', () => {
  const h = harness();
  const [first, second] = h.state.visibleMap.nodes;
  for (const node of [first, second]) { node.status = 'explored'; node.completed = true; node.stale = true; }
  h.state.map = { ...h.state.visibleMap, rootId: 'node-a', edges: [{ from: 'node-a', to: 'node-b' }], history: [] };
  h.state.reviewing = {}; h.document.activeElement = null;
  h.render();
  assert.match(h.markup(), /Item 1 of 2/);
  // The save re-renders the selected node after its flag is gone, before the walk-through moves on.
  first.stale = false; h.render();
  assert.ok(h.state.reviewing, 'review mode survives the re-render of a resolved finding');
  assert.doesNotMatch(h.markup(), /review-step/);
});

test('an open question shows its importance and a Why? link; an answered one keeps a quieter label', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [{ id: 'q-a', text: 'Offline for days?', answer: null, importance: 'high', why: 'Decides the sync design.' }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /<summary><span>High importance<\/span> · <span class="why-link">Why\?<\/span><\/summary><p>Decides the sync design\.<\/p>/);
  node.questions[0].answer = 'Yes.'; node.status = 'queued'; h.render();
  assert.match(h.markup(), /<small class="certainty-label">High importance<\/small>/);
  assert.doesNotMatch(h.markup(), /question-why/);
});

test('a finished branch offers Restart from this answer, and its preview keeps the change editor open', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'explored'; node.completed = true;
  node.questions = [{ id: 'q-a', text: 'Budget?', answer: 'Forty pounds.' }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /data-save-change="fork"[^>]*>Try it beside the original</);
  assert.match(h.markup(), /data-restart-preview[^>]*data-question-id="q-a"[^>]*>Restart from this answer</);
  assert.match(h.markup(), /data-change-for="q-a" hidden/);
  h.state.restartPreview = { nodeId: 'node-a', questionId: 'q-a', answer: 'Ten pounds.', preview: { deleteCount: 1, deleted: [{ id: 'node-b', title: 'node-b' }], nextOffset: null,
    superseded: [], flagged: [], linksRemoved: 1, checkpointName: 'Before restarting node-a, 2026-11-27' } };
  h.render();
  assert.doesNotMatch(h.markup(), /data-change-for="q-a" hidden/);
  assert.match(h.markup(), /Delete 1 idea and restart/);
  node.status = 'queued'; node.completed = false; h.render();
  assert.doesNotMatch(h.markup(), /Delete 1 idea and restart/, 'a branch that is no longer finished shows no restart preview');
  assert.match(h.markup(), /data-change-for="q-a" hidden/);
});

test('every idea has a ⋯ menu with Copy link, and a clipboard failure shows the link to copy by hand', () => {
  const h = harness();
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /data-menu="node-a"[^>]*aria-label="More for this idea"/);
  assert.match(h.markup(), /data-copy-link="node-a">Copy link</);
  h.state.linkFallbackFor = 'node-a'; h.render();
  assert.match(h.markup(), /<input id="link-fallback" readonly value="Explore idea map-a\/node-a: &quot;node-a&quot; \(ideas\/map-a\/nodes\/node-a\.md\)">/, 'built from today\'s title');
});

test('an old map’s explanation shows under the question, read-only, and never touches the answer or its draft', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [{ id: 'q-a', text: 'What counts as offline?', answer: null }];
  h.state.drafts['q-a'] = 'My half-typed answer';
  h.state.visibleMap.jobs = [{ id: 'job-help0001', type: 'question-help', nodeId: 'node-a', subjectId: 'q-a', status: 'completed', stale: false, result: { help: 'It means no signal at all.' } }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /Help from your agent, not an answer<\/summary><p class="question-help-text">It means no signal at all\.<\/p><\/details>/);
  assert.doesNotMatch(h.markup(), /Explain this question|data-reuse-again="help"/);
  assert.match(h.markup(), /data-draft="q-a" required>My half-typed answer<\/textarea>/);
  assert.equal(h.state.drafts['q-a'], 'My half-typed answer');
});

test('research shows under an open or answered question with copy buttons, and never fills the answer', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'awaiting-answer';
  node.questions = [{ id: 'q-a', text: 'Which sync model?', answer: null }, { id: 'q-b', text: 'Who edits?', answer: 'Only me.', answerState: 'tentative' }];
  h.state.drafts['q-a'] = 'My half-typed answer';
  const research = (id, subjectId) => ({ id, type: 'question-research', nodeId: 'node-a', subjectId, status: 'completed', stale: false,
    result: { options: [{ id: 'crdt', title: 'Merge automatically', description: 'd', fit: 'f', pros: [], cons: [], suggestedAnswer: 'Merge it.' }], optionsLimit: 'Only one fits.', recommendation: { optionId: 'crdt', rationale: 'r', mainTradeoff: 't' }, sources: [] } });
  h.state.visibleMap.jobs = [research('job-r1', 'q-a'), research('job-r2', 'q-b')];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /Research from your agent, not your answer/);
  assert.match(h.markup(), /data-copy-answer="crdt" data-research-job="job-r1" data-question-id="q-a">Copy to my answer/);
  assert.match(h.markup(), /data-copy-answer="crdt" data-research-job="job-r2" data-question-id="q-b">Copy to my answer/, 'answered questions of an unfinished branch show their research');
  assert.match(h.markup(), /data-q-research data-question-id="q-b"/);
  assert.match(h.markup(), /data-draft="q-a" required>My half-typed answer<\/textarea>/);
  assert.equal(node.questions[0].answer, null);
  node.status = 'explored'; node.completed = true; h.render();
  assert.doesNotMatch(h.markup(), /data-q-research data-question-id="q-b"/, 'a finished branch offers no research');
});

test('each changed snapshot of the open map reaches the alerts with the one shown before it', async () => {
  const pulled = { id: 'map-a', revision: 6, fingerprint: 'f2', title: 'Changed', outsideChange: null };
  const h = refreshHarness({ listed: { id: 'map-a', revision: 6, fingerprint: 'f2' }, fetched: pulled });
  await h.refresh();
  assert.deepEqual(h.events.noticed, [['Shown', 'Changed']]);
});

test('a refresh asked for while one runs waits for that one instead of starting another', async () => {
  const pulled = { id: 'map-a', revision: 6, fingerprint: 'f2', title: 'Changed', outsideChange: null };
  const h = refreshHarness({ listed: { id: 'map-a', revision: 6, fingerprint: 'f2' }, fetched: pulled });
  const first = h.refresh(), second = h.refresh();
  assert.equal(first, second);
  await second;
  assert.equal(h.events.noticed.length, 1, 'one run, one snapshot');
});

test('opening Add a connection from the idea menu shows its editor', () => {
  const h = harness();
  h.state.editors['node-a:link'] = true; h.document.activeElement = null; h.render();
  assert.match(h.markup(), /<details data-editor="link" open>/);
  h.state.editors['node-a:link'] = undefined; h.render();
  assert.match(h.markup(), /<details data-editor="link" hidden>/);
});

test('Add a direction sends a hypothesis with its test, trimmed', () => {
  const h = harness({ hypothesis: true });
  h.submit();
  assert.deepEqual(h.actCalls[0], ['node-a', 'suggest', { title: 'Submitted title', body: 'Submitted body', kind: 'hypothesis', test: 'Time it.' }]);
});

// Explore this as a direction (F2): selection.js, with the page and folds replaced.
test('Explore this as a direction opens Add a direction on that idea once it is shown, and never replaces a draft there', async () => {
  const run = ({ shown, drafts = {} }) => {
    const calls = [], state = { positions: { a: {}, b: {} }, visibleMap: { nodes: [{ id: 'a' }, { id: 'b' }] }, view: { shown: new Set(shown) }, selected: 'a', drafts, prefilled: {} };
    const chosen = selection({ $: () => ({ focus() {} }), state, nodeCard: () => ({ focus() {} }), closeOverview() {}, hideFinder() {}, centerSelected() {}, outline: () => ({ active: () => false }),
      toast: message => calls.push(['toast', message]), showAddress() {}, markCanvas() {},
      afterSelect: () => calls.push(['select', state.selected]),
      // A folded idea is revealed after a save's round trip, and only then chosen.
      reveal: async id => { await new Promise(resolve => setImmediate(resolve)); state.view.shown.add(id); calls.push(['reveal', id]); chosen.focusNode(id); },
      openEditor: name => calls.push(['open', name, state.selected]) });
    return { calls, state, explore: direction => chosen.exploreAsDirection(direction) };
  };
  let page = run({ shown: ['a'] });
  await page.explore({ nodeId: 'b', title: 'Evidence gap: No survey.', body: 'No survey.' });
  assert.deepEqual(page.calls, [['reveal', 'b'], ['select', 'b'], ['open', 'suggest', 'b']], 'the form opens on that idea, after it is shown');
  assert.deepEqual(page.state.drafts, { 'b-title': 'Evidence gap: No survey.', 'b-branch': 'No survey.' });
  page = run({ shown: ['a', 'b'], drafts: { 'b-branch': 'My own notes.' } });
  await page.explore({ nodeId: 'b', title: 'T', body: 'B' });
  assert.deepEqual(page.state.drafts, { 'b-branch': 'My own notes.' }, 'a draft the user has there is kept'); assert.deepEqual(page.calls.at(-1), ['open', 'suggest', 'b']);
  assert.match(page.calls.find(call => call[0] === 'toast')[1], /Your own draft there is kept/, 'and the user is told');
  // A second hypothesis on the same idea replaces the first one's prefill while the user has left it as it was.
  page = run({ shown: ['a', 'b'] });
  await page.explore({ nodeId: 'b', title: 'First', body: 'One.' }); await page.explore({ nodeId: 'b', title: 'Second', body: 'Two.' });
  assert.deepEqual(page.state.drafts, { 'b-title': 'Second', 'b-branch': 'Two.' });
  page.state.drafts['b-branch'] = 'Two, and my note.'; await page.explore({ nodeId: 'b', title: 'Third', body: 'Three.' });
  assert.deepEqual(page.state.drafts, { 'b-title': 'Second', 'b-branch': 'Two, and my note.' }, 'once edited it is theirs');
  page = run({ shown: ['a'] });
  await page.explore({ nodeId: 'gone', title: 'T', body: 'B' });
  assert.equal(page.calls.some(call => call[0] === 'open'), false, 'nothing opens for an idea that is not on the map');
});

test('an old map\'s request shows in the real inspector\'s Discussion section, read-only; Ask someone is Start a discussion for someone (#365)', async () => {
  const fields = [{ name: 'text', value: 'Can you look?', dataset: { draft: 'discussion-new:node-a' } }, { name: 'for', value: 'Ana', dataset: { draft: 'discussion-new:node-a-for' } }];
  const h = harness({ formAs: { id: 'discussion-form', dataset: { nodeId: 'node-a' }, querySelectorAll: () => fields } });
  h.state.visibleMap.assignments = { version: 1, items: [{ id: 'assignment-1', nodeId: 'node-a', requestedFor: 'Ana', status: 'requested', events: [{ at: '2026-11-04T10:00:00.000Z', type: 'requested', to: 'Ana' }] }] };
  h.document.activeElement = null; h.render(true);
  assert.match(h.markup(), />Discussion<\/h3><details class="discussion-resolved"[^>]*><summary>Resolved and earlier requests \(1\)<\/summary><article class="discussion-thread former-request resolved" data-request="assignment-1"[^>]*><p class="discussion-for">Request for Ana<\/p>/);
  assert.doesNotMatch(h.markup(), /data-open-editor="assign"|assignment-card|data-assignment-/, 'no Ask someone of its own, and no request card');
  h.state.editors['node-a:discussion'] = true; h.render(true);
  assert.match(h.markup(), /<input id="discussion-for" name="for"/, 'Start a discussion asks who it is for');
  const saving = h.submit(); h.complete(true); await saving;
  assert.deepEqual(h.actCalls.at(-1), ['node-a', 'comment', { text: 'Can you look?', for: 'Ana' }]);
  // A pass on returns focus to its thread too.
  const passFields = [{ name: 'to', value: 'Ben', dataset: { draft: 'discussion-pass:thread-1' } }];
  const pass = harness({ formAs: { id: '', dataset: { nodeId: 'node-a', passThread: 'thread-1' }, querySelectorAll: () => passFields } });
  pass.document.activeElement = null; pass.render(true);
  const passing = pass.submit(); pass.complete(true); await passing;
  assert.deepEqual(pass.actCalls.at(-1), ['node-a', 'pass-discussion', { threadId: 'thread-1', to: 'Ben' }]);
  assert.equal(pass.selectors.at(-1), '#detail [data-reply-form="thread-1"] textarea');
});

test('opening an idea\'s editor opens it on the page, remembers that it is open and focuses its first field', () => {
  const calls = [], editor = { open: false }, firstField = { focus: () => calls.push('focus') };
  const detail = { dataset: { nodeId: 'node-a', history: 'false' }, contains: () => false, querySelectorAll: () => [], set innerHTML(value) { calls.push('render'); },
    querySelector: selector => (selector === 'details[data-editor="link"]' ? editor : selector === 'details[data-editor="link"] :is(input, select, textarea)' ? firstField : null) };
  const state = { map: { id: 'map-a' }, selected: 'node-a', historyStep: null, editors: {}, drafts: {}, bridge: {}, helpSeen: new Set(),
    visibleMap: { nodes: [{ id: 'node-a', title: 'A', summary: '', status: 'suggested', questions: [], sources: [] }], edges: [], jobs: [] } };
  const panel = detailPanel({ $: () => detail, state, act: async () => true, toast() {}, listening: () => false, briefStatus: () => null, branchRestoreHtml: () => '', rememberHelp() {}, document: { activeElement: null } });
  panel.openEditor('link');
  assert.equal(editor.open, true); assert.equal(state.editors['node-a:link'], true);
  assert.deepEqual(calls, ['render', 'focus'], 'drawn first, then its first field takes focus');
});

test('Start a discussion and Revise this premise live in the idea\'s ⋯ menu and open their forms in place; Cancel keeps drafts (#352)', () => {
  const h = harness(); h.document.activeElement = null; h.render(true);
  assert.doesNotMatch(h.markup(), /<details data-editor="(assign|discussion|revise)"|>Discussion<\/h3>/, 'a quiet idea shows none of them, and no Discussion heading');
  for (const [name, label] of [['discussion', 'Start a discussion…'], ['revise', 'Revise this premise…']]) {
    assert.match(h.markup(), new RegExp(`<div class="item-menu" role="menu"[^>]*>[\\s\\S]*<button type="button" role="menuitem" tabindex="-1" data-open-editor="${name}">${label}</button>`), `${label} is in the menu`);
    h.state.editors[`node-a:${name}`] = true; h.render(true);
    assert.match(h.markup(), new RegExp(`<details data-editor="${name}" open>`), `choosing ${label} shows its form`);
    assert.match(h.markup(), new RegExp(`data-close-editor="${name}">Cancel</button>`));
    h.state.editors[`node-a:${name}`] = false; h.render(true);
  }
  assert.match(h.markup(), /data-open-editor="revise">Revise this premise…/);
  h.state.visibleMap.nodes[0].status = 'explored'; h.state.visibleMap.nodes[0].completed = true; h.render(true);
  assert.match(h.markup(), /data-open-editor="revise">Explore a changed premise…/, 'by completion, as before');
  h.state.visibleMap.nodes[0].completed = false; h.state.visibleMap.nodes[0].status = 'suggested';
  h.state.visibleMap.discussions = { version: 1, threads: [{ id: 'thread-1', nodeId: 'node-a', createdAt: '2026-11-04T10:00:00.000Z', status: 'open', messages: [{ id: 'm-1', at: '2026-11-04T10:00:00.000Z', text: 'Is this right?' }] }] };
  h.render(true);
  assert.match(h.markup(), />Discussion<\/h3>[\s\S]*Is this right\?[\s\S]*data-reply-form="thread-1"[\s\S]*data-discussion-action="resolve"/, 'a thread shows with Reply and Resolve, nothing opened');
  assert.doesNotMatch(h.markup(), /id="discussion-form"/);
  h.state.historyStep = 0; h.render(true);
  assert.doesNotMatch(h.markup(), /data-open-editor/, 'history offers none of them');
});

test('choosing a form from the idea\'s ⋯ menu opens and focuses it; Cancel closes it, keeps the draft and returns to the menu; saving closes it (#352)', () => {
  const calls = [], state = { selected: 'node-a', editors: { 'node-a:discussion': true }, drafts: { 'discussion-new:node-a': 'Half' } };
  const event = (attribute, dataset, editor) => ({ target: { closest: selector => (selector === `[${attribute}]` ? { dataset, closest: () => editor } : null) } });
  globalThis.document = { querySelector: selector => ({ focus: () => calls.push(['focus', selector]) }) };
  try {
    const context = { state, openEditor: name => calls.push(['open', name]), renderDetail: () => calls.push(['render']), closeMenus: () => calls.push(['close-menus']) };
    assert.equal(ideaEditorClick(event('data-open-editor', { openEditor: 'discussion' }), context), true);
    assert.deepEqual(calls.splice(0), [['close-menus'], ['open', 'discussion']]);
    const editor = { open: true };
    assert.equal(ideaEditorClick(event('data-close-editor', { closeEditor: 'discussion' }, editor), context), true);
    assert.equal(editor.open, false); assert.equal(state.editors['node-a:discussion'], false); assert.equal(state.drafts['discussion-new:node-a'], 'Half', 'the draft is kept');
    assert.deepEqual(calls.splice(0), [['render'], ['focus', '#detail [data-menu="node-a"]']]);
    assert.equal(ideaEditorClick({ target: { closest: () => null } }, context), false);
  } finally { delete globalThis.document; }
  const saved = { open: true, dataset: { editor: 'revise' } }; state.editors['node-a:revise'] = true;
  closeSavedEditor({ closest: () => saved, dataset: { nodeId: 'node-a' } }, state);
  assert.equal(saved.open, false); assert.equal(state.editors['node-a:revise'], false, 'saved: it closes');
  const suggest = { open: true, dataset: { editor: 'suggest' } }; closeSavedEditor({ closest: () => suggest, dataset: { nodeId: 'node-a' } }, state);
  assert.equal(suggest.open, true, 'Add a direction stays as it was');
});

test('a reply typed in a discussion survives a background refresh, and a reply sent goes to its thread (H6)', async () => {
  const thread = { id: 'thread-1', nodeId: 'node-a', createdAt: '2026-11-04T10:00:00.000Z', status: 'open', messages: [{ id: 'message-1', at: '2026-11-04T10:00:00.000Z', text: 'Is this right?' }] };
  const replyFields = [{ name: 'text', value: 'Yes, see the notes.', dataset: { draft: 'discussion-reply:thread-1' } }];
  const h = harness({ formAs: { id: '', dataset: { nodeId: 'node-a', replyForm: 'thread-1' }, querySelectorAll: () => replyFields } });
  h.state.visibleMap.discussions = { version: 1, threads: [thread] };
  h.document.activeElement = null; h.render(true);
  assert.match(h.markup(), /<form class="discussion-reply" data-reply-form="thread-1"/);
  const typing = h.focusDraft('discussion-reply:thread-1', 'Half typed');
  const writes = h.writes(); h.render();
  assert.equal(h.writes(), writes, 'a poll never redraws away the reply being typed'); assert.equal(h.document.activeElement, typing);
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /data-draft="discussion-reply:thread-1">Half typed<\/textarea>/, 'and it comes back once focus leaves');
  const saving = h.submit(); h.complete(true); await saving;
  assert.deepEqual(h.actCalls.at(-1), ['node-a', 'comment', { text: 'Yes, see the notes.', threadId: 'thread-1' }]);
  assert.equal(h.selectors.at(-1), '#detail [data-reply-form="thread-1"] textarea', 'focus goes back into that thread\'s box');
  // Typing elsewhere while it saves: focus stays where the user is.
  const another = harness({ formAs: { id: '', dataset: { nodeId: 'node-a', replyForm: 'thread-1' }, querySelectorAll: () => replyFields } });
  another.state.visibleMap.discussions = { version: 1, threads: [thread] }; another.document.activeElement = null; another.render(true);
  const saving2 = another.submit(); const elsewhere = another.focusDraft('node-a-other', 'Started typing'); another.complete(true); await saving2;
  assert.equal(another.document.activeElement, elsewhere); assert.equal(another.selectors.includes('#detail [data-reply-form="thread-1"] textarea'), false);
  h.state.historyStep = 0; h.render();
  assert.match(h.markup(), /Is this right\?/); assert.doesNotMatch(h.markup(), /data-reply-form|data-discussion-|id="discussion-form"/, 'history shows the thread with nothing to do');
});

test('Try a different answer opens its editor under the answer in the real inspector, and sending it starts the alternative and closes it (E3)', async () => {
  const fields = [{ name: 'answer', value: 'Hourly.', dataset: { draft: 'what-if:q-1' } }];
  const h = harness({ formAs: { id: '', dataset: { nodeId: 'node-a', whatIfForm: 'q-1' }, querySelectorAll: () => fields } });
  Object.assign(h.state.visibleMap.nodes[0], { status: 'queued', questions: [{ id: 'q-1', text: 'How often?', answer: 'Daily.', answerState: 'decided' }] }); // Unfinished: on a finished branch Change answer offers it.
  h.document.activeElement = null; h.render(true);
  assert.match(h.markup(), /data-what-if="q-1" data-node-id="node-a">Try a different answer</, 'in the saved answer\'s menu');
  assert.doesNotMatch(h.markup(), /data-what-if-form/, 'closed until asked');
  h.state.whatIf = 'q-1'; h.render(true);
  assert.match(h.markup(), /<form class="what-if" data-what-if-form="q-1" data-node-id="node-a">/);
  const saving = h.submit(); h.complete(true); await saving;
  assert.deepEqual(h.actCalls.at(-1), ['node-a', 'fork-alternative', { questionId: 'q-1', answer: 'Hourly.' }]);
  assert.equal(h.state.whatIf, null); assert.doesNotMatch(h.markup(), /data-what-if-form/, 'sent: it closes');
  h.state.whatIf = 'q-1'; h.state.selected = 'node-b'; h.render(); h.state.selected = 'node-a'; h.render();
  assert.equal(h.state.whatIf, null, 'showing another idea closes it');
});

test('an idea in a what-if group says what it is in the inspector, and only shows in history (E3)', () => {
  const h = harness();
  h.state.visibleMap.nodes.push({ ...h.state.visibleMap.nodes[1], id: 'node-c', alternativeOf: { nodeId: 'node-a', questionId: 'q-1' }, questions: [] });
  h.document.activeElement = null; h.render(true);
  assert.match(h.markup(), /<section class="scenario" aria-label="What if"><p><strong>The original<\/strong> · no current direction chosen yet\.<\/p>[\s\S]*data-compare="node-a" data-with="node-c"/);
  h.state.historyStep = 0; h.render();
  assert.match(h.markup(), /<strong>The original<\/strong>/); assert.doesNotMatch(h.markup(), /data-compare|data-prefer/);
});

test('an answered question still says which fact of the project brief prompted it', () => {
  const h = harness();
  const node = h.state.visibleMap.nodes[0];
  node.status = 'explored';
  node.questions = [{ id: 'q-a', text: 'Which phones?', answer: 'Android.', answerState: 'decided', promptedBy: [{ id: 'f2', text: 'Built with Node 20.', file: 'README.md', sha256: 'a' }] }];
  h.document.activeElement = null; h.render();
  assert.match(h.markup(), /Which phones\?<\/strong>[\s\S]*?Prompted by: Built with Node 20\./);
});

// Routing (routing.js) with the server, the page and the address bar replaced.
function routingHarness({ maps = { 'map-aaaaaaaa': { id: 'map-aaaaaaaa', rootId: 'node-00000000', nodes: [{ id: 'node-00000000' }, { id: 'node-00000001' }] } } } = {}) {
  const calls = [], state = { openVersion: 0, outsideSeen: {}, maps: Object.values(maps), map: null, selected: null, historyStep: null };
  const location = { hash: '' };
  const routing = createRouting({ state, toast: message => calls.push(['toast', message]), savedMap: () => state.map,
    api: async route => { const map = maps[route.split('/')[2]]; if (!map) throw new Error('No such map.'); return structuredClone(map); },
    leaveMap: () => calls.push(['leave']), rememberMap: id => calls.push(['remember', id]),
    renderMap: fit => calls.push(['render', fit]), renderRail: () => calls.push(['rail']), checkGitStatus: options => calls.push(['git', options]),
    sinceVisit: { open: map => calls.push(['since', map.id]) }, labels: { load: () => calls.push(['labels']) }, focusNode: id => calls.push(['focus', id]),
    historyView: { isOpen: () => false, close: () => calls.push(['close history']) }, location,
    browserHistory: { pushState: (data, title, address) => { calls.push(['push', address]); location.hash = address; }, replaceState: (data, title, address) => { calls.push(['replace', address]); location.hash = address; } } });
  return { calls, state, location, routing };
}

test('opening a map re-renders the rail and checks Git status, not only in a comment (#455)', async () => {
  const h = routingHarness();
  await h.routing.openMap('map-aaaaaaaa');
  assert.deepEqual(h.calls, [['leave'], ['remember', 'map-aaaaaaaa'], ['push', '#map-aaaaaaaa/node-00000000'], ['since', 'map-aaaaaaaa'], ['render', 'open'], ['rail'], ['git', { force: true }], ['labels']]);
  assert.equal(h.state.selected, 'node-00000000');
  h.calls.length = 0;
  await h.routing.openMap('map-aaaaaaaa', { nodeId: 'node-00000001', push: false });
  assert.deepEqual(h.calls.slice(1, 4), [['remember', 'map-aaaaaaaa'], ['replace', '#map-aaaaaaaa/node-00000001'], ['since', 'map-aaaaaaaa']]);
  assert.deepEqual(h.calls[4], ['render', true], 'a link to an idea centres on it');
});

test('a map opening that another one overtook is dropped, and a missing map or idea is explained', async () => {
  let h = routingHarness();
  const first = h.routing.openMap('map-aaaaaaaa'); h.state.openVersion++; await first;
  assert.deepEqual(h.calls, [], 'nothing of the older opening is shown');
  h = routingHarness();
  await h.routing.openReference({ mapId: 'map-bbbbbbbb', nodeId: null });
  assert.equal(h.calls[0][0], 'toast'); assert.equal(h.state.map, null);
  await h.routing.openReference({ mapId: 'map-aaaaaaaa', nodeId: 'not-there' });
  assert.equal(h.calls.filter(call => call[0] === 'toast').length, 2, 'a missing idea is said too');
  assert.deepEqual(h.calls.at(-1), ['focus', 'node-00000000'], 'and the map opens at its root');
  h.location.hash = '#map-aaaaaaaa/node-00000001'; h.calls.length = 0;
  assert.equal(await h.routing.followAddress(), true);
  assert.deepEqual(h.calls.at(-1), ['focus', 'node-00000001'], 'the address is followed');
  h.location.hash = '#not an address'; assert.equal(await h.routing.followAddress(), false);
});
