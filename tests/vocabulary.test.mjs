import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { retiredWordProblems, vocabularyProblems } from '../scripts/vocabulary.mjs';
import { modes } from '../skills/explore/assets/guidance.js';
import { workLabels } from '../skills/explore/assets/graph.js';
import { detailHtml } from '../skills/explore/assets/detail-view.js';

// UX-25 (#249): one user-facing vocabulary, published in CONTEXT.md.
const context = await readFile(new URL('../CONTEXT.md', import.meta.url), 'utf8');
// Each bold heading defines its term; "A / B" defines both, and "Term (aside)" defines Term.
const defined = new Set([...context.matchAll(/^\*\*(.+?)\*\*:$/gm)].flatMap(match => match[1].split(' / ').map(part => part.replace(/ \(.*\)$/, ''))));
const undefinedTerms = list => list.filter(term => !defined.has(term));

// The concepts a person meets. A new feature that names a new concept adds it here and to CONTEXT.md.
const terms = ['Map', 'Idea', 'Branch', 'Direction', 'Suggested idea', 'Explore this branch', 'Kind', 'State', 'Question', 'Answer', 'Importance', 'Answer later',
  'Dismiss', 'Bring back', 'Change answer', 'Try a different answer', 'Restart from this answer', 'Pinned answer', 'Notes & findings', 'Accept finding',
  'Sources & evidence', 'Limitations', 'Premise', 'Hypothesis', 'Impact', 'Connection', 'History', 'Version', 'Undo', 'Recover a version', 'Resolve the Git conflict',
  'Map tools', 'Review my answers', 'Assumptions', 'Glossary', 'Implementation handoff', 'Project context', 'Export', 'Answer in a file', 'Map brief', 'Branch brief',
  'Goal', 'Mode', 'Discussion', 'Jot a direction', 'Queued in another copy', 'Since you were last here', 'Usage', 'Minimap', 'Find an idea', 'Commands',
  'Connect your agent', 'Listening'];

test('CONTEXT.md defines every term a person meets, and names every mode and state the app shows', () => {
  assert.deepEqual(undefinedTerms(terms), []);
  for (const label of [...Object.values(modes).map(mode => mode.label), ...Object.values(workLabels)]) assert.ok(context.includes(label), `CONTEXT.md names ${label}`);
});

test('a term CONTEXT.md does not define is reported', () => {
  assert.deepEqual(undefinedTerms(['Map', 'Unheard-of feature']), ['Unheard-of feature']);
});

test('the renamed labels show in the app while stored values and element ids stay as they were', async () => {
  assert.equal(modes.challenge.label, 'Stress-test', 'the mode keeps its stored id');
  const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(page, /id="project-brief-open"[^>]*><strong>Project context<\/strong>/);
  const node = { id: 'node-a', title: 'An idea', summary: '', status: 'awaiting-answer', questions: [{ id: 'q-1', text: 'Leading?', dismissedAt: 't' }, { id: 'q-2', text: 'Open?' }], sources: [] };
  const shown = { nodes: [node], edges: [], jobs: [] };
  assert.match(detailHtml(node, { map: shown, visibleMap: shown, historyStep: null, shown: { shown: new Set(['node-a']) }, drafts: {}, editors: {}, helpSeen: new Set(), listening: false, branchRestoreHtml: () => '' }),
    /data-q-restore[^>]*>Bring back<\/button>/);
});

test('the check finds retired words in strings and HTML, never in comments or identifiers', () => {
  assert.deepEqual(retiredWordProblems('assets/x.js', "// The Constellation canvas\nconst label = 'Constellation. Drag a node'; // a node\nconst nodes = map.nodes; const labels = { activated: 'x' };"),
    ['assets/x.js:2: Constellation (say map, or Map canvas)', 'assets/x.js:2: node (say idea)']);
  assert.deepEqual(retiredWordProblems('assets/x.html', '<span>Needs you</span><span>Needs your answer</span>'), ['assets/x.html:1: Needs you (say Needs your answer)']);
});

test('the page and its modules use no retired word', async () => {
  assert.deepEqual(await vocabularyProblems(fileURLToPath(new URL('../skills/explore/assets', import.meta.url))), []);
});
