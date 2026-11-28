import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAdrTemplate, fieldOf, draftSections, adrRecordsOf, withStatus, statusLine, changedSources, adrReadiness, sectionsOf } from '../skills/explore/assets/adr-process.js';
import { adrSections, ADR_DRAFT } from '../skills/explore/assets/adr.js';

// The full ADR process (F6, #28): the pure rules. Illustrative fixtures only, never ideas/.
const madr = '# {short title of solved problem and solution}\n\n## Status\n\n{proposed | accepted}\n\n## Context and Problem Statement\n\n{Describe the context in two or three sentences. Example text.}\n\n## Decision Drivers\n\n* {driver 1}\n\n## Considered Options\n\n* {option 1}\n\n## Decision Outcome\n\nChosen option: "{option}"\n\n## Consequences\n\n* Good, because {x}\n\n## Team notes\n\nAnything else.\n';

test('a repository template keeps its title and headings in order, recognised by field, and never its example text', () => {
  const template = parseAdrTemplate(madr);
  assert.equal(template.title, '{short title of solved problem and solution}');
  assert.deepEqual(template.headings.map(entry => [entry.heading, entry.field]), [['Status', 'status'], ['Context and Problem Statement', 'context'], ['Decision Drivers', 'drivers'], ['Considered Options', 'options'], ['Decision Outcome', 'decision'], ['Consequences', 'consequences'], ['Team notes', null]]);
  assert.equal(JSON.stringify(template).includes('Example text'), false, 'example text is discarded');
  assert.deepEqual(draftSections({ template }, adrSections).map(section => [section.key, section.heading]), [['context', 'Context and Problem Statement'], ['drivers', 'Decision Drivers'], ['options', 'Considered Options'], ['decision', 'Decision Outcome'], ['consequences', 'Consequences'], ['section-7', 'Team notes']], 'status and date go in the header; an unknown heading stays an empty section');
  assert.deepEqual(draftSections(null, adrSections).map(section => section.key), adrSections.map(([key]) => key), 'without a template, F5\'s');
  assert.deepEqual(['References', 'Links', 'Date', 'Alternatives'].map(fieldOf), ['references', 'references', 'date', 'options']);
});

test('records include F5 saves made before records existed, as Proposed, without writing anything', () => {
  const map = { proposals: [{ id: 'proposal-1', type: ADR_DRAFT, included: [{ nodeId: 'a', contentRevision: 2 }], items: [{ id: 'item-1', title: 'Sync daily', file: { path: 'docs/adr/0003-sync-daily.md', sha256: 'h', savedAt: '2026-11-01T00:00:00.000Z' } }] }, { id: 'proposal-2', type: ADR_DRAFT, items: [{ id: 'item-2', title: 'Unsaved' }] }],
    adrs: [{ id: 'adr-1', number: 1, title: 'First', path: 'docs/adr/0001-first.md', status: 'accepted', proposalId: 'proposal-0', sources: [] }] };
  const before = JSON.stringify(map);
  assert.deepEqual(adrRecordsOf(map).map(record => [record.number, record.status, record.derived ?? false]), [[1, 'accepted', false], [3, 'proposed', true]]);
  assert.equal(JSON.stringify(map), before);
});

test('a status change rewrites only the Status line and the history footer', () => {
  const text = '# Sync daily\n\nStatus: Proposed\nDate: 2026-11-01\n\n## Context\n\nTeams work offline.\n';
  const history = [{ status: 'proposed', at: '2026-11-01T10:00:00.000Z' }, { status: 'accepted', at: '2026-11-05T10:00:00.000Z' }];
  const accepted = withStatus(text, 'accepted', history);
  assert.equal(accepted, '# Sync daily\n\nStatus: Accepted\nDate: 2026-11-01\n\n## Context\n\nTeams work offline.\n\n## Status history\n\n- 2026-11-01: Proposed\n- 2026-11-05: Accepted\n');
  const superseded = withStatus(accepted, 'superseded', [...history, { status: 'superseded', at: '2026-12-01T00:00:00.000Z', supersededBy: '0007' }], { supersededBy: '0007' });
  assert.match(superseded, /^Status: Superseded by 0007$/m); assert.match(superseded, /- 2026-12-01: Superseded by 0007\n$/);
  assert.equal(superseded.split('## Status history').length, 2, 'one footer, replaced');
  assert.equal(statusLine('deprecated'), 'Status: Deprecated');
});

test('readiness blocks on an empty required section, a changed source or template, and advises on the rest', () => {
  const map = { nodes: [{ id: 'a', title: 'Sync', stale: true, reviewState: 'unreviewed', questions: [{ id: 'q', text: 'How often?', answer: 'Daily.', answerState: 'tentative' }] }] };
  const proposal = { included: [{ nodeId: 'a', questionId: 'q' }, { nodeId: 'a' }] };
  const item = { text: '# T\n\nStatus: Proposed\n\n## Context\n\nTeams work offline.\n\n## Decision\n\nNot recorded.\n', refs: [{ nodeId: 'a' }], gapQuestions: [{ id: 'g1', text: 'Why daily?' }], templateSha256: 'old' };
  const { blockers, advisories } = adrReadiness(map, { proposal, item }, { settings: { template: { sha256: 'new', headings: [] } }, outdated: [{ nodeId: 'a', questionId: 'q' }] });
  assert.deepEqual(blockers.map(entry => entry.kind), ['empty-section', 'source-changed', 'template-changed']);
  assert.match(blockers[0].text, /The Decision section is empty/);
  assert.deepEqual(advisories.map(entry => entry.kind), ['gap-questions', 'no-answer', 'certainty', 'findings']);
  const ready = adrReadiness(map, { proposal: { included: [] }, item: { text: '## Context\n\nX\n\n## Decision\n\nY\n', refs: [{ nodeId: 'a', questionId: 'q' }] } }, { settings: { template: null } });
  assert.deepEqual([ready.blockers, ready.advisories], [[], []]);
  assert.deepEqual([...sectionsOf('# T\n\n## A\n\none\n\n## B\ntwo').entries()], [['A', 'one'], ['B', 'two']]);
});

test('a source is changed once its idea moves on, its answer changes, or its question is superseded or gone', () => {
  const key = question => `${question.answerState}:${question.answer}`;
  const map = { nodes: [{ id: 'a', contentRevision: 3, questions: [{ id: 'q', answer: 'Daily.', answerState: 'decided' }, { id: 'old', answer: 'x', supersededAt: 'then' }] }] };
  const sources = [{ nodeId: 'a', contentRevision: 3 }, { nodeId: 'a', questionId: 'q', fingerprint: 'decided:Daily.' }, { nodeId: 'a', questionId: 'q', fingerprint: 'tentative:Daily.' }, { nodeId: 'a', questionId: 'old', fingerprint: 'x' }, { nodeId: 'a', questionId: 'gone' }, { nodeId: 'gone' }, { nodeId: 'a', contentRevision: 2 }];
  assert.deepEqual(changedSources(map, sources, key).map(source => sources.indexOf(source)), [2, 3, 4, 5, 6]);
});
