import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mapToolsState, mapToolsLauncher, toolGroups } from '../skills/explore/assets/map-tools.js';
import { openFromTools, backToTools } from '../skills/explore/assets/dialogs.js';

// Map tools (#351): a grouped launcher of one-line rows, each opening its own dialog, with tools that cannot apply hidden.
const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
const toolsMarkup = page.slice(page.indexOf('<dialog id="tools-dialog"'), page.indexOf('</dialog>', page.indexOf('<dialog id="tools-dialog"')));
const node = (id, extra = {}) => ({ id, parentId: id === 'root' ? null : 'root', kind: 'idea', title: `Idea ${id}`, summary: '', status: 'explored', reviewState: 'unreviewed', questions: [], sources: [], ...extra });
const blank = () => ({ id: 'map-1', title: 'Field notes', revision: 3, rootId: 'root', nodes: [node('root', { status: 'awaiting-answer', questions: [{ id: 'q-1', text: 'Who decides?' }] })], edges: [], jobs: [] });
const shownRows = state => Object.entries(state.rows).filter(([, row]) => row.shown).map(([id]) => id);

test('the dialog lists its rows under Review, Write up and Share, in that order, each opening its own dialog with a way back', () => {
  assert.deepEqual([...toolsMarkup.matchAll(/<h3 class="section-label tools-group">([^<]+)<\/h3>/g)].map(match => match[1]), toolGroups.map(group => group.label));
  assert.deepEqual([...toolsMarkup.matchAll(/<button type="button" id="([\w-]+)" class="tool-row"/g)].map(match => match[1]), toolGroups.flatMap(group => group.rows));
  for (const [, row, opens] of toolsMarkup.matchAll(/id="([\w-]+)" class="tool-row" data-opens="([\w-]+)"/g)) {
    const dialog = page.match(new RegExp(`<dialog id="${opens}"[^]*?</dialog>`))?.[0];
    assert.ok(dialog, `${row} opens a dialog that exists`);
    assert.match(dialog, /data-back-to-tools>← Map tools<\/button>/, `${opens} has a back button`);
  }
  assert.doesNotMatch(toolsMarkup, /export-format|answers-export/, 'Export and Answer in a file have their own dialogs');
  for (const [, label, name] of toolsMarkup.matchAll(/class="tool-row" data-opens="[\w-]+" data-command="tool" data-command-label="([^"]+)" data-command-anywhere><strong>([^<]+)</g)) assert.equal(label, name);
  assert.equal(toolsMarkup.match(/data-command-anywhere/g).length, toolGroups.flatMap(group => group.rows).length, 'every row is a palette command (#241)');
  for (const id of ['usage-open', 'import-map']) assert.match(page, new RegExp(`id="${id}"[^>]*data-command="[\\w-]+" data-command-anywhere`), `${id} is a palette command`);
  const toolsRow = page.slice(page.indexOf('class="workspace-tools"'), page.indexOf('class="map-overview"'));
  assert.doesNotMatch(toolsRow, /project-brief-open/, 'Project brief left the tools row');
  assert.match(toolsMarkup, /id="project-brief-open" class="tool-row"/, 'it is in Write up');
});

test('a map with no saved answer hides the answer reviews and the handoff, with one note in their place', () => {
  const state = mapToolsState(blank());
  assert.deepEqual(shownRows(state), ['glossary-open', 'project-brief-open', 'export-open', 'answer-file-open']);
  assert.deepEqual(state.notes, { 'tools-note-answers': true, 'tools-note-handoff': true, 'tools-note-assumptions': true, 'tools-note-sources': true });
  assert.match(toolsMarkup, /id="tools-note-answers" class="tools-note" hidden>Answer a question first; reviews and write-ups read your answers\.<\/p>/);
  assert.equal(state.rows['answer-file-open'].count, '1 open question'); assert.equal(state.rows['glossary-open'].count, 'No terms yet');
  assert.equal(mapToolsState(null), null, 'no map, no tools');
});

test('every tool shows on a map that qualifies, with its count', () => {
  const map = blank();
  map.nodes[0].questions[0] = { id: 'q-1', text: 'Who decides?', answer: 'The lead.', answerState: 'assumption' };
  map.nodes.push(node('a', { sources: [{ url: 'https://example.org/a', title: 'A', note: '' }, { url: 'https://example.org/b', title: 'B', note: '' }] }));
  map.glossary = [{ id: 'term-1', term: 'Sync', definition: 'Copying.', status: 'agreed' }, { id: 'term-2', term: 'Depot', definition: 'A building.', status: 'proposed' }];
  const state = mapToolsState(map);
  assert.deepEqual(shownRows(state), toolGroups.flatMap(group => group.rows));
  assert.ok(Object.values(state.notes).every(shown => !shown), 'no note stands in for a tool that shows');
  assert.equal(state.rows['review-open'].count, '1 saved answer'); assert.equal(state.rows['sources-open'].count, '2 sources');
  assert.equal(state.rows['assumptions-open'].count, '1 entry'); assert.equal(state.rows['glossary-open'].count, '1 agreed term · 1 proposed');
});

// A fake page: elements by selector, each with hidden, text and focus.
function fakePage() {
  const elements = new Map(), focused = [];
  const element = selector => {
    if (!elements.has(selector)) {
      const count = { textContent: '' };
      elements.set(selector, { selector, hidden: false, open: false, id: selector.replace(/^#/, ''), count,
        querySelector: inner => (inner === '.tool-count' ? count : element(inner.replace(/^\[data-opens="([^"]+)"\]$/, 'row:$1'))),
        showModal() { this.open = true; }, close() { this.open = false; }, focus() { focused.push(this.selector); } });
    }
    return elements.get(selector);
  };
  return { $: element, focused };
}

test('the launcher hides rows and shows notes as the map changes, and hides everything with no map open', () => {
  const io = fakePage();
  let map = blank();
  const tools = mapToolsLauncher({ $: io.$, map: () => map });
  tools.render();
  assert.equal(io.$('#review-open').hidden, true); assert.equal(io.$('#tools-note-answers').hidden, false); assert.equal(io.$('#glossary-open').hidden, false);
  assert.equal(io.$('#answer-file-open').count.textContent, '1 open question');
  map.nodes[0].questions[0].answer = 'The lead.'; map = { ...map };
  tools.mapChanged();
  assert.equal(io.$('#review-open').hidden, true, 'a closed dialog is not redrawn on every change');
  io.$('#tools-dialog').open = true; tools.mapChanged();
  assert.equal(io.$('#review-open').hidden, false); assert.equal(io.$('#tools-note-answers').hidden, true);
  map = null; tools.render();
  assert.equal(io.$('#tools-list').hidden, true, 'no map: the palette offers no map tools');
});

test('a row opens its dialog in place of Map tools, and ← Map tools goes back with focus on that row', () => {
  const tools = { id: 'tools-dialog', open: true, showModal() { this.open = true; }, close() { this.open = false; }, querySelector: selector => (selector === '[data-opens="sources-dialog"]' ? row : null) };
  const row = { focused: 0, focus() { this.focused++; } };
  const dialog = { id: 'sources-dialog', open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  globalThis.document = { querySelector: selector => (selector === '#tools-dialog' ? tools : null) };
  try {
    openFromTools(dialog);
    assert.equal(tools.open, false); assert.equal(dialog.open, true);
    const back = { closest: selector => (selector === '[data-back-to-tools]' ? back : selector === 'dialog' ? dialog : null) };
    assert.equal(backToTools({ target: back }, () => tools.showModal()), true);
    assert.equal(dialog.open, false); assert.equal(tools.open, true); assert.equal(row.focused, 1);
    assert.equal(backToTools({ target: { closest: () => null } }, () => assert.fail('not shown')), false, 'other clicks are left alone');
  } finally { delete globalThis.document; }
});

test('← Map tools reopens the list drawn for the map as it is now, as Map tools\' own button does', () => {
  const io = fakePage();
  let map = blank();
  const tools = mapToolsLauncher({ $: io.$, map: () => map });
  assert.equal(tools.show(), true); assert.equal(io.$('#tools-dialog').open, true);
  assert.equal(io.$('#review-open').hidden, true, 'no answer yet: hidden');
  const glossary = io.$('#glossary-dialog');
  globalThis.document = { querySelector: io.$ };
  try {
    openFromTools(glossary); // Palette → Glossary: Map tools is closed while the glossary is open.
    assert.equal(io.$('#tools-dialog').open, false);
    map = { ...map, nodes: [{ ...map.nodes[0], questions: [{ id: 'q-1', text: 'Who decides?', answer: 'The lead.' }] }] }; // Answered meanwhile.
    tools.mapChanged(); assert.equal(io.$('#review-open').hidden, true, 'closed: not redrawn on the change');
    const back = { closest: selector => (selector === '[data-back-to-tools]' ? back : selector === 'dialog' ? glossary : null) };
    assert.equal(backToTools({ target: back }, () => tools.show()), true);
    assert.equal(glossary.open, false); assert.equal(io.$('#tools-dialog').open, true);
    assert.equal(io.$('#review-open').hidden, false, 'the review row shows now that an answer is saved');
    assert.equal(io.$('#tools-note-answers').hidden, true); assert.deepEqual(io.focused, ['row:glossary-dialog']);
  } finally { delete globalThis.document; }
  map = null; io.$('#tools-dialog').close();
  assert.equal(tools.show(), false); assert.equal(io.$('#tools-dialog').open, false, 'no map: Map tools stays shut');
});
