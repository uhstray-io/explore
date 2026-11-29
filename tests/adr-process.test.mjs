import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAdrTemplate, fieldOf, draftSections, adrRecordsOf, withStatus, statusLine, adrReadiness, textByHeading } from '../skills/explore/assets/adr-process.js';
import { adrSections, adrToday, ADR_DRAFT } from '../skills/explore/assets/adr.js';
import fs from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, link } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { includedRecords } from '../skills/explore/scripts/map-jobs.mjs';
import { changedSources } from '../skills/explore/scripts/adr.mjs';
import { planRewrites, createRecordFile, commitRewrites } from '../skills/explore/scripts/adr-files.mjs';
import { adrSettingsOf as adrSettingsOfMap } from '../skills/explore/assets/adr-process.js';
import { publicMap } from '../skills/explore/scripts/store.mjs';
import { readProblem } from '../skills/explore/scripts/map-validation.mjs';
import { mergeMaps } from '../skills/explore/scripts/merge.mjs';
import { undoTarget, versionLabel } from '../skills/explore/assets/workspace-view.js';
import { adrDialogHtml } from '../skills/explore/assets/adr-view.js';

// The full ADR process (F6, #28): the pure rules. Illustrative fixtures only, never ideas/.
const madr = '# {short title of solved problem and solution}\n\n## Status\n\n{proposed | accepted}\n\n## Context and Problem Statement\n\n{Describe the context in two or three sentences. Example text.}\n\n## Decision Drivers\n\n* {driver 1}\n\n## Considered Options\n\n* {option 1}\n\n## Decision Outcome\n\nChosen option: "{option}"\n\n## Consequences\n\n* Good, because {x}\n\n## Team notes\n\nAnything else.\n';

test('a repository template keeps its title and headings in order, recognised by field, and never its example text', () => {
  const template = parseAdrTemplate(madr);
  assert.equal(template.title, '{short title of solved problem and solution}');
  assert.deepEqual(template.headings.map(entry => [entry.heading, entry.field]), [['Status', 'status'], ['Context and Problem Statement', 'context'], ['Decision Drivers', 'drivers'], ['Considered Options', 'options'], ['Decision Outcome', 'decision'], ['Consequences', 'consequences'], ['Team notes', null]]);
  assert.equal(JSON.stringify(template).includes('Example text'), false, 'example text is discarded');
  assert.deepEqual(draftSections({ template }).map(section => [section.key, section.heading, section.required]), [['context', 'Context and Problem Statement', true], ['drivers', 'Decision Drivers', false], ['options', 'Considered Options', false], ['decision', 'Decision Outcome', true], ['consequences', 'Consequences', false], ['section-7', 'Team notes', false]], 'status and date go in the header; an unknown heading stays an empty section');
  assert.deepEqual(draftSections(null).map(section => [section.key, section.required]), adrSections.map(([key]) => [key, ['context', 'decision', 'consequences'].includes(key)]), 'without a template, F5\'s');
  const twice = draftSections({ template: { headings: [{ heading: 'Context', field: 'context' }, { heading: 'Problem', field: 'context' }] } });
  assert.deepEqual(twice.map(section => [section.key, section.required]), [['context', true], ['section-2', false]], 'a field\'s second heading gets its own key');
  assert.deepEqual(['References', 'Links', 'Date', 'Alternatives'].map(fieldOf), ['references', 'references', 'date', 'options']);
});

test('records include F5 saves made before records existed, as Proposed, without writing anything', () => {
  const map = { proposals: [{ id: 'proposal-1', type: ADR_DRAFT, included: [{ nodeId: 'a', contentRevision: 2 }], items: [{ id: 'item-1', title: 'Sync daily', file: { path: 'docs/adr/0003-sync-daily.md', sha256: 'h', savedAt: '2026-11-01T00:00:00.000Z' } }] }, { id: 'proposal-2', type: ADR_DRAFT, items: [{ id: 'item-2', title: 'Unsaved' }] }],
    adrs: [{ id: 'adr-1', number: 1, title: 'First', path: 'docs/adr/0001-first.md', status: 'accepted', proposalId: 'proposal-0', sources: [] }] };
  const before = JSON.stringify(map);
  assert.deepEqual(adrRecordsOf(map).map(record => [record.number, record.status, record.derived ?? false, record.sources]), [[1, 'accepted', false, []], [3, 'proposed', true, [{ nodeId: 'a', contentRevision: 2 }]]]);
  assert.equal(JSON.stringify(map), before);
});

test('a status change rewrites only the Status line and the history footer at the very end, dated the user\'s own day', () => {
  const text = '# Sync daily\n\nStatus: Proposed\nDate: 2026-11-01\n\n## Context\n\nTeams work offline.\n\n## Status history\n\nWhy we track it: an earlier heading of that name is the record\'s own.\n\n## Consequences\n\nSome.\n';
  const history = [{ status: 'proposed', at: '2026-11-01T10:00:00.000Z' }, { status: 'accepted', at: '2026-11-05T10:00:00.000Z' }], day = at => adrToday(new Date(at));
  const accepted = withStatus(text, history);
  assert.equal(accepted, `${text.replace('Status: Proposed', 'Status: Accepted').trimEnd()}\n\n## Status history\n\n- ${day(history[0].at)}: Proposed\n- ${day(history[1].at)}: Accepted\n`, 'the body, its own Status history heading too, stays');
  const superseded = withStatus(accepted, [...history, { status: 'superseded', at: '2026-12-01T12:00:00.000Z', supersededBy: 'adr-7' }], id => (id === 'adr-7' ? '0007' : '?'));
  assert.match(superseded, /^Status: Superseded by 0007$/m); assert.match(superseded, /: Superseded by 0007\n$/);
  assert.equal(superseded.split('## Status history').length, 3, 'the footer replaced, the record\'s own heading kept');
  assert.match(superseded, /## Consequences\n\nSome\./);
  assert.equal(statusLine({ status: 'deprecated' }), 'Status: Deprecated');
});

test('readiness blocks on an empty required section, a changed source or template, and advises on the rest', () => {
  const map = { nodes: [{ id: 'a', title: 'Sync', stale: true, reviewState: 'unreviewed', questions: [{ id: 'q', text: 'How often?', answer: 'Daily.', answerState: 'tentative' }] }] };
  const proposal = { included: [{ nodeId: 'a', questionId: 'q' }, { nodeId: 'a' }] };
  const item = { text: '# T\n\nStatus: Proposed\n\n## Context\n\nTeams work offline.\n\n## Decision\n\nNot recorded.\n\n## Consequences\n\nSome.\n', refs: [{ nodeId: 'a' }], gapQuestions: [{ id: 'g1', text: 'Why daily?' }], templateSha256: 'old' };
  const { blockers, advisories } = adrReadiness(map, { proposal, item }, { settings: { template: { sha256: 'new', headings: [] } }, outdated: [{ nodeId: 'a', questionId: 'q' }] });
  assert.deepEqual(blockers.map(entry => entry.kind), ['empty-section', 'source-changed', 'template-changed']);
  assert.match(blockers[0].text, /The Decision section is empty/); assert.match(blockers[1].text, /Your answer to “How often\?” changed/);
  assert.deepEqual(advisories.map(entry => entry.kind), ['gap-questions', 'no-answer', 'certainty', 'findings']);
  const ready = adrReadiness(map, { proposal: { included: [] }, item: { text: '## Context\n\nX\n\n## Decision\n\nY\n\n## Consequences\n\nZ\n', refs: [{ nodeId: 'a', questionId: 'q' }] } }, { settings: { template: null } });
  assert.deepEqual([ready.blockers, ready.advisories], [[], []]);
  const own = { template: { sha256: 't', headings: [{ heading: 'Summary', field: null }, { heading: 'Outcome', field: null }] } };
  assert.deepEqual(adrReadiness(map, { proposal: { included: [] }, item: { text: '## Summary\n\nNot recorded.\n', refs: [{ nodeId: 'a', questionId: 'q' }], templateSha256: 't' } }, { settings: own }).blockers, [], 'a template with no context or decision heading requires none');
  assert.deepEqual([...textByHeading('# T\n\n## A\n\none\n\n## B\ntwo').entries()], [['A', 'one'], ['B', 'two']]);
});

test('a source is changed once its idea moves on, its answer or certainty changes, its question is superseded or gone, or its findings are flagged since', () => {
  const map = { nodes: [{ id: 'a', contentRevision: 3, questions: [{ id: 'q', text: 'How often?', answer: 'Daily.', answerState: 'decided' }, { id: 'old', text: 'Old', answer: 'x', answerState: 'decided' }, { id: 'gone', text: 'G', answer: 'y' }] },
    { id: 'b', contentRevision: 1, stale: true, questions: [] }, { id: 'c', contentRevision: 1, questions: [] }] };
  const sources = [...includedRecords(map, [{ nodeId: 'a' }, { nodeId: 'a', questionId: 'q' }, { nodeId: 'a', questionId: 'old' }, { nodeId: 'a', questionId: 'gone' }, { nodeId: 'c' }]), { nodeId: 'b', contentRevision: 1, stale: true }];
  assert.deepEqual(changedSources(map, sources), [], 'as saved');
  map.nodes[0].questions[0].answerState = 'tentative'; map.nodes[0].questions[1].supersededAt = 'then'; map.nodes[0].questions.splice(2, 1); map.nodes[2].stale = true;
  assert.deepEqual(changedSources(map, sources).map(source => sources.indexOf(source)), [1, 2, 3, 4], 'certainty, superseded, gone, flagged since; b was flagged when it was saved');
  map.nodes[0].contentRevision = 4;
  assert.ok(changedSources(map, sources).includes(sources[0]), 'the idea moved on');
  assert.deepEqual(changedSources({ nodes: [] }, [{ nodeId: 'x', contentRevision: 1 }]).length, 1, 'an idea no longer there');
});

// A workspace with a running server, an explored map with answers, a template, and helpers that go through the routes.
// `finish` lets the first idea's rerun complete, so its branch is finished and its findings can be a source; otherwise
// it is stopped, its answers can still change, and only its first answer is drafted from.
async function workspaceWithServer({ finish = true } = {}) {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'adr-process-'));
  await mkdir(path.join(workspace, 'docs', 'templates'), { recursive: true });
  await writeFile(path.join(workspace, 'docs', 'templates', 'adr.md'), madr);
  const app = await startServer({ workspace, port: 0 }), { store } = app;
  try {
  let map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  let run = await store.claim('agent', map.id);
  map = await store.complete(map.id, run.jobId, run.claimKey, { summary: 'Sync is the hard part.', body: 'Phones keep notes locally.', questions: ['How often do teams sync?', 'Who edits?'] });
  const { token } = await (await fetch(`${app.address}/api/session`)).json(), headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const call = async (route, body) => { const response = await fetch(`${app.address}/api/maps/${map.id}/${route}`, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify({ expectedRevision: (await store.get(map.id)).revision, ...body }) } : {}) }); const data = await response.json(); if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status }); return data; };
  const act = body => call('action', body);
  const questions = (await store.get(map.id)).nodes[0].questions;
  await act({ type: 'answer', nodeId: map.rootId, questionId: questions[0].id, answer: 'Once a day.' });
  await act({ type: 'answer', nodeId: map.rootId, questionId: questions[1].id, answer: 'The field team.' });
  if (finish) { run = await store.claim('agent', map.id); await store.complete(map.id, run.jobId, run.claimKey, { summary: 'Daily sync fits.', body: 'Teams sync each evening.' }); }
  else await act({ type: 'cancel', nodeId: map.rootId });
  const selection = [{ nodeId: map.rootId, questionId: questions[0].id }, ...(finish ? [{ nodeId: map.rootId }] : [])];
  // Drafts with the agent, accepts, and saves; returns the record.
  const draft = async (input = {}, result) => {
    await act({ type: 'request-map-job', jobType: ADR_DRAFT, selection, ...input });
    const packet = await store.claim('agent', map.id);
    const saved = await store.complete(map.id, packet.jobId, packet.claimKey, result ?? { title: 'Sync notes once a day', context: 'Field teams work offline.', decision: 'Sync each evening.', consequences: 'Edits made the same day can conflict.', refs: [{ nodeId: map.rootId, questionId: questions[0].id }] });
    const proposal = saved.proposals.at(-1), item = proposal.items[0];
    await act({ type: 'review-proposal', proposalId: proposal.id, itemId: item.id, decision: 'accepted' });
    return { packet, proposal, item };
  };
  const save = async ({ proposal, item }) => {
    const preview = await call(`adr-file?proposal=${proposal.id}&item=${item.id}`);
    const map2 = await call('adr-file', { proposalId: proposal.id, itemId: item.id, path: preview.path, sha256: preview.sha256 });
    return map2.adrs.at(-1);
  };
  const status = async (adrId, to) => { const preview = await call(`adr-status?adr=${adrId}&status=${to}`); return { preview, map: await call('adr-status', { adrId, status: to, sha256: preview.sha256 }) }; };
  return { app, store, workspace, mapId: map.id, rootId: map.rootId, questions, act, call, draft, save, status, file: relative => readFile(path.join(workspace, relative), 'utf8') };
  } catch (error) { await app.close(); throw error; }
}

test('the repository template\'s headings become the draft\'s sections, and its example text never reaches the agent', async () => {
  const w = await workspaceWithServer();
  try {
    const map = await w.act({ type: 'set-adr-settings', directory: 'docs/decisions', templatePath: 'docs/templates/adr.md' });
    assert.deepEqual([map.adr.directory, map.adr.template.path, map.adr.template.headings.length], ['docs/decisions', 'docs/templates/adr.md', 7]);
    await assert.rejects(w.act({ type: 'set-adr-settings', directory: '../outside' }), /folder inside the workspace/);
    await assert.rejects(w.act({ type: 'set-adr-settings', directory: 'docs/adr', templatePath: '.env' }), /template cannot be used: This looks like a secret/);
    await writeFile(path.join(w.workspace, 'docs', 'templates', 'keyed.md'), `# Title\n\n-----BEGIN ${'PRIVATE'} KEY-----\n`); // Any name: the text itself is refused.
    await assert.rejects(w.act({ type: 'set-adr-settings', directory: 'docs/adr', templatePath: 'docs/templates/keyed.md' }), /template cannot be used: This file looks like it holds a secret/);
    const { packet, item } = await w.draft({}, { title: 'Sync notes once a day', context: 'Field teams work offline.', decision: 'Sync each evening.', drivers: 'Battery life.', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    assert.deepEqual(packet.sections.map(section => section.heading), ['Context and Problem Statement', 'Decision Drivers', 'Considered Options', 'Decision Outcome', 'Consequences', 'Team notes']);
    assert.equal(JSON.stringify(packet).includes('Describe the context'), false, 'example text is never sent');
    assert.match(item.text, /## Context and Problem Statement\n\nField teams work offline\.\n\n## Decision Drivers\n\nBattery life\.\n\n## Considered Options\n\nNot recorded\.\n\n## Decision Outcome\n\nSync each evening\.[\s\S]*## Team notes\n\nNot recorded\./);
    assert.equal(item.templateSha256, map.adr.template.sha256, 'the draft notes the template it used');
    const record = await w.save({ proposal: (await w.store.get(w.mapId)).proposals.at(-1), item });
    assert.match(record.path, /^docs\/decisions\/0001-sync-notes-once-a-day\.md$/); assert.match(await w.file(record.path), /^Status: Proposed$/m);
  } finally { await w.app.close(); }
});

test('gap questions stay on the draft, answering them changes no idea, and the answers reach the next draft', async () => {
  const w = await workspaceWithServer();
  try {
    const { proposal, item } = await w.draft();
    const nodes = JSON.stringify((await w.store.get(w.mapId)).nodes);
    await w.act({ type: 'request-map-job', jobType: 'adr-questions', proposalId: proposal.id, itemId: item.id });
    let packet = await w.store.claim('agent', w.mapId);
    assert.match(packet.draft, /Sync each evening/); assert.match(packet.instruction, /never means the draft is ready/);
    await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { questions: ['Why every evening rather than hourly?', 'What would make you revisit this?'] });
    let map = await w.store.get(w.mapId), drafted = map.proposals.find(entry => entry.id === proposal.id).items[0];
    assert.deepEqual(drafted.gapQuestions.map(question => question.text), ['Why every evening rather than hourly?', 'What would make you revisit this?']);
    await w.act({ type: 'answer-adr-question', proposalId: proposal.id, itemId: item.id, questionId: drafted.gapQuestions[0].id, answer: 'Batteries last longer.' });
    assert.equal(JSON.stringify((await w.store.get(w.mapId)).nodes), nodes, 'no idea, question or answer changed');
    await w.act({ type: 'request-map-job', jobType: ADR_DRAFT, selection: [{ nodeId: w.rootId, questionId: w.questions[0].id }], fromItem: { proposalId: proposal.id, itemId: item.id } });
    packet = await w.store.claim('agent', w.mapId);
    assert.deepEqual(packet.userNotes, [{ question: 'Why every evening rather than hourly?', answer: 'Batteries last longer.' }]);
    await assert.rejects(w.store.complete(w.mapId, packet.jobId, packet.claimKey, { questions: ['a', 'b', 'c', 'd'] }), /remove questions/, 'a draft job takes a draft');
  } finally { await w.app.close(); }
});

test('accept and deprecate change only the status line and history of a file whose bytes match, and refuse an edited one', async () => {
  const w = await workspaceWithServer();
  try {
    const record = await w.save(await w.draft());
    const before = await w.file(record.path);
    const { preview, map } = await w.status(record.id, 'accepted');
    assert.deepEqual([preview.files.length, preview.files[0].before, preview.files[0].edited], [1, before, false]);
    const after = await w.file(record.path);
    assert.equal(after.replace(/^Status: Accepted$/m, 'Status: Proposed').replace(/\n\n## Status history\n\n[\s\S]*$/, '\n'), before, 'nothing else changed');
    assert.match(after, /## Status history\n\n- \d{4}-\d\d-\d\d: Proposed\n- \d{4}-\d\d-\d\d: Accepted\n$/);
    assert.deepEqual([map.adrs[0].status, map.adrs[0].statusHistory.length], ['accepted', 2]);
    await writeFile(path.join(w.workspace, record.path), after + '\nA note added by hand.\n');
    const edited = await w.file(record.path);
    await assert.rejects(w.status(record.id, 'deprecated'), error => error.status === 409 && /edited outside Explore; nothing was written/.test(error.message));
    assert.equal(await w.file(record.path), edited, 'nothing written');
    const second = await w.save(await w.draft({ titleHint: 'Second' }));
    await w.status(second.id, 'deprecated');
    await assert.rejects(w.status(second.id, 'accepted'), /never accepted later/);
    await assert.rejects(w.act({ type: 'adr-status', adrId: second.id, status: 'accepted' }), error => error.status === 403, 'only through the browser\'s route');
  } finally { await w.app.close(); }
});

test('accepting a successor marks its predecessor Superseded, in the record and the file', async () => {
  const w = await workspaceWithServer();
  try {
    const first = await w.save(await w.draft());
    await w.status(first.id, 'accepted');
    const next = await w.save(await w.draft({ supersedes: first.id, titleHint: 'Sync hourly' }));
    assert.equal(next.supersedes, first.id);
    const { map } = await w.status(next.id, 'accepted');
    const earlier = map.adrs.find(entry => entry.id === first.id);
    assert.deepEqual([earlier.status, earlier.supersededBy], ['superseded', next.id]);
    assert.match(await w.file(first.path), /^Status: Superseded by 0002$/m);
    await assert.rejects(w.status(first.id, 'deprecated'), /superseded; it stays/);
  } finally { await w.app.close(); }
});

test('a changed source shows, an update is proposed only when asked, and an accepted ADR is never rewritten in place', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const record = await w.save(await w.draft());
    const jobs = (await w.store.get(w.mapId)).jobs.length;
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.', rerun: false });
    let map = await w.store.get(w.mapId);
    assert.equal(changedSources(map, map.adrs[0].sources).length, 1, 'Sources changed');
    assert.deepEqual(publicMap(map).adrChanges, { [record.id]: [{ nodeId: w.rootId, questionId: w.questions[0].id }] }, 'the app is told which');
    assert.equal(map.jobs.length, jobs, 'nothing is queued until the user asks');
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const packet = await w.store.claim('agent', w.mapId);
    assert.match(packet.current, /Sync each evening/); assert.deepEqual(packet.records.map(entry => entry.answer ?? null).filter(Boolean), ['Every hour.']);
    map = await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { markdown: '# Sync notes every hour\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync every hour.\n\n## Consequences\n\nMore battery.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const update = map.proposals.at(-1);
    await w.act({ type: 'review-proposal', proposalId: update.id, itemId: update.items[0].id, decision: 'accepted' });
    const inPlace = await w.call(`adr-file?proposal=${update.id}&item=${update.items[0].id}`);
    assert.deepEqual([inPlace.rewrite, inPlace.files.map(entry => entry.path)], [true, [record.path]]);
    map = await w.call('adr-update', { proposalId: update.id, itemId: update.items[0].id, sha256: inPlace.sha256 });
    assert.match(await w.file(record.path), /Sync every hour\./, 'a Proposed ADR is updated in place');
    assert.equal(changedSources(map, map.adrs[0].sources).length, 0, 'its sources are current again');
    await w.status(record.id, 'accepted');
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Twice a day.', rerun: false });
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const second = await w.store.claim('agent', w.mapId);
    map = await w.store.complete(w.mapId, second.jobId, second.claimKey, { markdown: '# Sync twice a day\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync twice a day.\n\n## Consequences\n\nLess battery.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const later = map.proposals.at(-1);
    await w.act({ type: 'review-proposal', proposalId: later.id, itemId: later.items[0].id, decision: 'accepted' });
    await assert.rejects(w.call('adr-update', { proposalId: later.id, itemId: later.items[0].id, sha256: 'x' }), /never|Only a Proposed ADR is updated in place/);
    const successor = await w.save({ proposal: later, item: later.items[0] });
    assert.equal(successor.supersedes, record.id, 'saved as its successor instead');
    assert.match(await w.file(record.path), /Sync every hour\./, 'the accepted one is unchanged');
  } finally { await w.app.close(); }
});

test("changing a source idea's premise shows Sources changed, with nothing queued", async () => {
  const w = await workspaceWithServer();
  try {
    await w.save(await w.draft());
    const jobs = (await w.store.get(w.mapId)).jobs.length;
    const map = await w.act({ type: 'fork-revision', nodeId: w.rootId, body: 'Notes that work offline and on paper.' });
    assert.ok(changedSources(map, map.adrs[0].sources).some(source => source.nodeId === w.rootId && !source.questionId), 'the findings it rests on are flagged for review');
    assert.equal(map.jobs.length, jobs, 'no update is queued until the user asks');
  } finally { await w.app.close(); }
});

test('a folder or record path in map.json that is not where Explore saves records makes the map unreadable, and is never read or written', async () => {
  const w = await workspaceWithServer();
  try {
    const record = await w.save(await w.draft());
    await writeFile(path.join(w.workspace, 'README.md'), '# Notebook\n\nStatus: Draft\n');
    const readme = await w.file('README.md'), hash = createHash('sha256').update(readme, 'utf8').digest('hex'), mapFile = w.store.file(w.mapId), good = await readFile(mapFile, 'utf8');
    const spoil = async change => { const saved = JSON.parse(good); change(saved); await writeFile(mapFile, JSON.stringify(saved, null, 2)); };
    for (const bad of ['README.md', 'docs/adr/../../README.md', '.explore/0001-x.md', 'ideas/0001-x.md', '.Explore./0001-x.md', 'docs/.git/0001-x.md', '../outside/0001-x.md']) {
      await spoil(saved => Object.assign(saved.adrs[0], { path: bad, sha256: hash })); // As a collaborator might commit it, with the hash of a real file.
      await assert.rejects(w.call(`adr-status?adr=${record.id}&status=accepted`), /missing required parts/, bad);
      // The file rules refuse it on their own too, for a record that reaches them some other way.
      await assert.rejects(planRewrites(w.workspace, [{ record: { path: bad, sha256: hash }, after: text => text }]), /not where Explore saves decision records/, bad);
    }
    const away = `../escaped-${path.basename(w.workspace)}`; // Its own name, so nothing else could have made it.
    for (const directory of [away, '.explore', '.git/x', 'IDEAS/adr']) {
      await spoil(saved => { saved.adr = { version: 1, directory, template: null }; });
      await assert.rejects(w.call('adr-file?proposal=x&item=y'), /missing required parts/, directory);
      await assert.rejects(createRecordFile(w.workspace, directory, `${directory}/0001-x.md`, 'x'), /Name a folder inside the workspace|outside Explore's own folders/, directory);
    }
    assert.equal(fs.existsSync(path.join(w.workspace, away)), false, 'nothing made outside the workspace');
    assert.equal(await w.file('README.md'), readme, 'nothing was written');
    // A record file that became a hard link to a file elsewhere is never changed through it.
    await writeFile(mapFile, good);
    const elsewhere = path.join(await mkdtemp(path.join(path.resolve('.test-output'), 'adr-linked-')), 'outside.md'), recorded = await w.file(record.path);
    await writeFile(elsewhere, recorded); await rm(path.join(w.workspace, record.path)); await link(elsewhere, path.join(w.workspace, record.path));
    await assert.rejects(w.call(`adr-status?adr=${record.id}&status=accepted`), /more than one name on disk/);
    assert.equal(await readFile(elsewhere, 'utf8'), recorded);
  } finally { await w.app.close(); }
});

test('the folder and template settings carry version 1; a newer one waits for a newer Explore', async () => {
  const w = await workspaceWithServer();
  try {
    const map = await w.act({ type: 'set-adr-settings', directory: 'docs/decisions' });
    assert.deepEqual(map.adr, { version: 1, directory: 'docs/decisions', template: null });
    for (const directory of ['.Explore./adr', '.grill-my-mind/adr', 'IDEAS/adr', 'docs/.git']) await assert.rejects(w.act({ type: 'set-adr-settings', directory }), /outside Explore's own folders and Git's/, directory);
    assert.equal(readProblem({ ...map, adr: { version: 2 } }), 'unsupported-version');
    assert.equal(readProblem({ ...map, adr: { directory: 'docs/adr', template: null } }), 'invalid-map', 'without a version');
  } finally { await w.app.close(); }
});

test('a status change refuses a stale preview, and an edited predecessor stops its successor being accepted, with nothing written', async () => {
  const w = await workspaceWithServer();
  try {
    const first = await w.save(await w.draft());
    await assert.rejects(w.call('adr-status', { adrId: first.id, status: 'accepted', sha256: 'not-the-preview' }), /changed since you previewed it/);
    await w.status(first.id, 'accepted');
    const next = await w.save(await w.draft({ supersedes: first.id, titleHint: 'Sync hourly' }));
    await writeFile(path.join(w.workspace, first.path), (await w.file(first.path)) + '\nEdited by hand.\n');
    const files = async () => [await w.file(first.path), await w.file(next.path)], before = await files();
    await assert.rejects(w.status(next.id, 'accepted'), /edited outside Explore; nothing was written/);
    assert.deepEqual(await files(), before, 'every file is checked before any is written');
    assert.equal((await w.store.get(w.mapId)).adrs.find(entry => entry.id === next.id).status, 'proposed');
  } finally { await w.app.close(); }
});

test('gap questions are asked only about an accepted draft, at most three, and none is a valid answer', async () => {
  const w = await workspaceWithServer();
  try {
    await w.act({ type: 'request-map-job', jobType: ADR_DRAFT, selection: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const packet = await w.store.claim('agent', w.mapId);
    const saved = await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { title: 'Sync', context: 'C.', decision: 'D.', consequences: 'E.', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const proposal = saved.proposals.at(-1), item = proposal.items[0];
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-questions', proposalId: proposal.id, itemId: item.id }), error => error.status === 409 && /Accept the draft first/.test(error.message));
    await w.act({ type: 'review-proposal', proposalId: proposal.id, itemId: item.id, decision: 'accepted' });
    await w.act({ type: 'request-map-job', jobType: 'adr-questions', proposalId: proposal.id, itemId: item.id });
    const run = await w.store.claim('agent', w.mapId);
    await assert.rejects(w.store.complete(w.mapId, run.jobId, run.claimKey, { questions: ['a?', 'b?', 'c?', 'd?'] }), /at most three/);
    await w.store.complete(w.mapId, run.jobId, run.claimKey, { questions: [] });
    assert.deepEqual((await w.store.get(w.mapId)).proposals.find(entry => entry.id === proposal.id).items[0].gapQuestions, []);
  } finally { await w.app.close(); }
});

test('an update is proposed only from the file as Explore wrote it and only once a source changed, and applied only over that file', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const record = await w.save(await w.draft());
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id }), /Nothing this ADR rests on changed/);
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.', rerun: false });
    const saved = await w.file(record.path);
    await writeFile(path.join(w.workspace, record.path), saved + '\nEdited by hand.\n');
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id }), /edited outside Explore, so Explore cannot propose an update/);
    await writeFile(path.join(w.workspace, record.path), saved);
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const packet = await w.store.claim('agent', w.mapId);
    const map = await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { markdown: '# Sync hourly\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync every hour.\n\n## Consequences\n\nMore battery.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const update = map.proposals.at(-1), itemId = update.items[0].id;
    await w.act({ type: 'review-proposal', proposalId: update.id, itemId, decision: 'accepted' });
    const preview = await w.call(`adr-file?proposal=${update.id}&item=${itemId}`);
    assert.deepEqual([preview.rewrite, preview.files.map(entry => [entry.path, entry.before, entry.edited])], [true, [[record.path, saved, false]]], 'the file now, to compare with');
    await assert.rejects(w.call('adr-file', { proposalId: update.id, itemId, path: 'docs/adr/0009-sync-hourly.md', sha256: preview.sha256 }), /updated in place, not saved as a new one/);
    await writeFile(path.join(w.workspace, record.path), saved + '\nEdited again.\n');
    const edited = await w.file(record.path);
    await assert.rejects(w.call('adr-update', { proposalId: update.id, itemId, sha256: preview.sha256 }), /edited outside Explore; nothing was written/);
    assert.equal(await w.file(record.path), edited, 'nothing written');
  } finally { await w.app.close(); }
});

test('a record whose file became a link is never followed', async t => {
  const w = await workspaceWithServer();
  try {
    const record = await w.save(await w.draft());
    // The user previews while the file is still plain; it becomes a link before they save.
    const preview = await w.call(`adr-status?adr=${record.id}&status=accepted`);
    const full = path.join(w.workspace, record.path), bytes = await w.file(record.path), elsewhere = path.join(w.workspace, 'elsewhere.md');
    await writeFile(elsewhere, bytes); await rm(full);
    if (!(await symlink(elsewhere, full, 'file').then(() => true, () => false))) return t.skip('Windows needs rights for a file link; where it has none, there is nothing to follow.');
    await assert.rejects(w.call(`adr-status?adr=${record.id}&status=accepted`), /not there any more/);
    await assert.rejects(w.call('adr-status', { adrId: record.id, status: 'accepted', sha256: preview.sha256 }), /not there any more/);
    assert.equal(await readFile(elsewhere, 'utf8'), bytes, 'nothing written through it');
  } finally { await w.app.close(); }
});

test('a status change is put back when the map cannot be saved, and every refusal around it writes nothing', async () => {
  const w = await workspaceWithServer();
  try {
    const first = await w.save(await w.draft());
    const before = await w.file(first.path), preview = await w.call(`adr-status?adr=${first.id}&status=accepted`);
    const save = w.app.store.save; w.app.store.save = async () => { throw new Error('The disk is full.'); };
    try { await assert.rejects(w.call('adr-status', { adrId: first.id, status: 'accepted', sha256: preview.sha256 }), /disk is full/); } finally { w.app.store.save = save; }
    assert.equal(await w.file(first.path), before, 'the file is put back');
    assert.equal((await w.store.get(w.mapId)).adrs[0].status, 'proposed');
    await assert.rejects(w.call('adr-status', { adrId: first.id, status: 'accepted' }), /Preview the change first/);
    await assert.rejects(w.call(`adr-status?adr=${first.id}&status=`), /Accept or deprecate a record/);
    await w.status(first.id, 'accepted');
    const next = await w.save(await w.draft({ supersedes: first.id, titleHint: 'Sync hourly' }));
    const both = await w.call(`adr-status?adr=${next.id}&status=accepted`);
    assert.deepEqual(both.files.map(entry => [entry.path, /^Status: (Accepted|Superseded by \d{4})$/m.exec(entry.after)?.[0]]), [[next.path, 'Status: Accepted'], [first.path, 'Status: Superseded by 0002']], 'the predecessor is shown before and after too');
    await writeFile(path.join(w.workspace, first.path), (await w.file(first.path)) + '\nEdited by hand.\n');
    assert.deepEqual((await w.call(`adr-status?adr=${next.id}&status=accepted`)).files.map(entry => entry.edited), [false, true], 'the preview says which file was edited');
    // The folder became a link: nothing is read through it.
    const folder = path.join(w.workspace, path.dirname(next.path)), moved = path.join(await mkdtemp(path.join(path.resolve('.test-output'), 'adr-moved-')), 'adr');
    fs.renameSync(folder, moved); await symlink(moved, folder, 'junction');
    await assert.rejects(w.call(`adr-status?adr=${next.id}&status=accepted`), /plain folder in this workspace, not a link/);
  } finally { await w.app.close(); }
});

test('an update is applied only as previewed, only once accepted, only through the browser, and keeps the sources it did not read', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const both = [{ nodeId: w.rootId, questionId: w.questions[0].id }, { nodeId: w.rootId, questionId: w.questions[1].id }];
    const record = await w.save(await w.draft({ selection: both }));
    assert.equal(record.sources.length, 2);
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.', rerun: false });
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const packet = await w.store.claim('agent', w.mapId);
    let map = await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { markdown: '# Sync hourly\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync every hour.\n\n## Consequences\n\nMore battery.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const update = map.proposals.at(-1), itemId = update.items[0].id;
    await assert.rejects(w.call('adr-update', { proposalId: update.id, itemId, sha256: 'x' }), /Accept the update before applying it/);
    await w.act({ type: 'review-proposal', proposalId: update.id, itemId, decision: 'accepted' });
    const preview = await w.call(`adr-file?proposal=${update.id}&item=${itemId}`);
    await assert.rejects(w.call('adr-update', { proposalId: update.id, itemId, sha256: 'not-the-preview' }), /changed since you previewed it/);
    await assert.rejects(w.act({ type: 'adr-apply-update', proposalId: update.id, itemId, sha256: preview.sha256 }), error => error.status === 403);
    map = await w.call('adr-update', { proposalId: update.id, itemId, sha256: preview.sha256 });
    const sources = map.adrs[0].sources;
    assert.deepEqual(sources.map(source => source.questionId), [w.questions[0].id, w.questions[1].id], 'the source it did not read stays');
    assert.deepEqual(map.adrChanges ?? {}, {}, 'and the one it read is current again');
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[1].id, answer: 'Everyone.', rerun: false });
    assert.deepEqual(changedSources(await w.store.get(w.mapId), sources).map(source => source.questionId), [w.questions[1].id], 'a later change to it still shows');
    await assert.rejects(w.call('adr-update', { proposalId: update.id, itemId, sha256: preview.sha256 }), /already applied/);
  } finally { await w.app.close(); }
});

test('the Store refuses a save while a blocker stands, saves each draft once, and Undo never reaches past a change to a file', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const drafted = await w.draft();
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.', rerun: false });
    await assert.rejects(w.call(`adr-file?proposal=${drafted.proposal.id}&item=${drafted.item.id}`), /Before you can save: Your answer to/);
    await assert.rejects(w.call('adr-file', { proposalId: drafted.proposal.id, itemId: drafted.item.id, path: 'docs/decisions/0001-x.md', sha256: 'x' }), /Before you can save/);
    const record = await w.save(await w.draft({ titleHint: 'Second' }));
    const saved = await w.store.get(w.mapId), proposal = saved.proposals.find(entry => entry.id === record.proposalId);
    const { versions } = await w.store.versions.list(w.mapId), before = versions.find(version => (version.labels ?? []).includes('adr-saved'));
    await w.act({ type: 'restore-version', version: versions[versions.indexOf(before) + 1].id, undo: true }); // The draft forgets it was saved.
    await assert.rejects(w.call('adr-file', { proposalId: proposal.id, itemId: proposal.items[0].id, path: 'docs/decisions/0009-again.md', sha256: 'x' }), new RegExp(`already saved to ${record.path}`), 'the record still says so');
    const labels = labels => ({ id: labels.join(), author: 'Ana', labels });
    assert.equal(undoTarget([labels(['adr-accepted']), labels(['adr-saved']), labels(['answered']), labels(['created'])], 'Ana'), null, 'nothing to undo while the newest change wrote a file');
    assert.deepEqual(undoTarget([labels(['answered']), labels(['adr-accepted']), labels(['created'])], 'Ana').undoing.labels, ['answered'], 'a later change can still be undone, back to the file change');
    assert.equal(undoTarget([{ id: 'theirs', author: 'Ben', labels: ['adr-saved'] }, labels(['answered']), labels(['created'])], 'Ana'), null, 'nor past someone else\'s');
  } finally { await w.app.close(); }
});

test('an ADR saved from findings already flagged is not "changed"; long drafts and files are refused before anything is queued', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const jobs = (await w.store.get(w.mapId)).jobs.length, ref = { nodeId: w.rootId, questionId: w.questions[0].id };
    const long = `# Long\n\n## Context\n\n${'Field teams work offline. '.repeat(700)}\n\n## Decision\n\nD\n\n## Consequences\n\nE\n`;
    await w.act({ type: 'request-map-job', jobType: ADR_DRAFT, selection: [ref], titleHint: 'Long' });
    const run = await w.store.claim('agent', w.mapId), done = await w.store.complete(w.mapId, run.jobId, run.claimKey, { title: 'Long', context: 'C.', decision: 'D.', consequences: 'E.', refs: [ref] });
    const proposal = done.proposals.at(-1), item = proposal.items[0];
    await w.act({ type: 'review-proposal', proposalId: proposal.id, itemId: item.id, decision: 'accepted', text: long }); // The user's own long text.
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-questions', proposalId: proposal.id, itemId: item.id }), /too long to read for gaps/);
    const big = await w.save({ proposal, item });
    // A direction of the first idea, explored and drafted from; then a changed answer above it flags its findings.
    const child = (await w.act({ type: 'suggest', nodeId: w.rootId, title: 'Storage', body: 'What lives on the phone.' })).nodes.find(node => node.title === 'Storage');
    await w.act({ type: 'activate', nodeId: child.id });
    const explore = await w.store.claim('agent', w.mapId); await w.store.complete(w.mapId, explore.jobId, explore.claimKey, { summary: 'A week fits.', body: 'Phones keep a week.' });
    const drafted = await w.draft({ selection: [{ nodeId: child.id }], titleHint: 'Store a week' }, { title: 'Store a week', context: 'C.', decision: 'D.', consequences: 'E.', refs: [{ nodeId: child.id }] });
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.' });
    assert.equal((await w.store.get(w.mapId)).nodes.find(node => node.id === child.id).stale, true, 'flagged after drafting, before saving');
    const record = await w.save(drafted);
    assert.ok(record.sources.some(source => source.nodeId === child.id && source.stale), 'flagged when it was saved');
    assert.equal(publicMap(await w.store.get(w.mapId)).adrChanges?.[record.id], undefined, 'so nothing has changed since');
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: big.id }), new RegExp(`${big.path} is too long to send for an update`));
    assert.equal((await w.store.get(w.mapId)).jobs.filter(job => job.type === 'adr-questions' || job.type === 'adr-update').length, 0, 'neither was queued');
    assert.ok((await w.store.get(w.mapId)).jobs.length > jobs);
  } finally { await w.app.close(); }
});

test('a merge keeps decision records and settings, malformed ones make the map unreadable, and the settings line lists sections only', async () => {
  const w = await workspaceWithServer();
  try {
    await w.act({ type: 'set-adr-settings', directory: 'docs/decisions', templatePath: 'docs/templates/adr.md' });
    const record = await w.save(await w.draft()), incoming = await w.store.get(w.mapId), base = structuredClone(incoming);
    delete base.adrs; delete base.adr;
    const merged = mergeMaps(base, base, incoming).map;
    assert.deepEqual([merged.adrs?.map(entry => entry.id), merged.adr?.directory], [[record.id], 'docs/decisions'], 'the incoming side\'s records and settings');
    const map = await w.store.get(w.mapId);
    for (const [why, spoil] of [['a source that is not one', m => { m.adrs[0].sources = [null]; }], ['history that is not a list', m => { m.adrs[0].statusHistory = 'x'; }], ['no hash', m => { delete m.adrs[0].sha256; }],
      ['a path outside the folders', m => { m.adrs[0].path = '../x/0001-a.md'; }], ['a folder outside the workspace', m => { m.adr.directory = '../escaped'; }], ['a bad heading', m => { m.adr.template.headings = [{ heading: 5 }]; }]]) {
      const copy = structuredClone(map); spoil(copy);
      assert.equal(readProblem(copy), 'invalid-map', why);
    }
    const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
    assert.doesNotMatch(adrDialogHtml({ map: publicMap(map), esc, listening: false }).match(/Records are saved to[^<]*<code>[^<]*<\/code>, in the sections of[\s\S]*?<\/p>/)[0], /Status/, 'Status goes in the header, not among the sections');
  } finally { await w.app.close(); }
});

const revised = decision => `# Sync hourly\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\n${decision}\n\n## Consequences\n\nMore battery.\n`;
// Proposes an update to `record` from the changed answer and has the agent deliver `markdown`; resolves the accepted update.
async function proposed(w, record, markdown) {
  await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
  const run = await w.store.claim('agent', w.mapId), map = await w.store.complete(w.mapId, run.jobId, run.claimKey, { markdown, refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
  const update = map.proposals.at(-1);
  await w.act({ type: 'review-proposal', proposalId: update.id, itemId: update.items[0].id, decision: 'accepted' });
  return { proposalId: update.id, itemId: update.items[0].id };
}

test('an update is checked against its own headings, not the template set since, and an applied one is recorded so it never applies twice', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const record = await w.save(await w.draft({ selection: [{ nodeId: w.rootId, questionId: w.questions[0].id }, { nodeId: w.rootId, questionId: w.questions[1].id }] })); // In Explore's own sections, from two answers.
    await w.act({ type: 'set-adr-settings', directory: 'docs/adr', templatePath: 'docs/templates/adr.md' }); // MADR, set later.
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.', rerun: false });
    const empty = await proposed(w, record, revised('Not recorded.'));
    await assert.rejects(w.call(`adr-file?proposal=${empty.proposalId}&item=${empty.itemId}`), /Before you can apply it: The Decision section is empty\./, 'its own required section, empty');
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every two hours.', rerun: false });
    const update = await proposed(w, record, revised('Sync every hour.'));
    const preview = await w.call(`adr-file?proposal=${update.proposalId}&item=${update.itemId}`);
    assert.equal(preview.rewrite, true, 'no blocker from the template\'s headings, nor from the template changing');
    let map = await w.call('adr-update', { ...update, sha256: preview.sha256 });
    assert.deepEqual(map.adrs[0].updates, [update.itemId]);
    // Applying changed nothing a restore takes back: the record alone says the update was applied, so it never applies twice.
    await assert.rejects(w.call('adr-update', { ...update, sha256: preview.sha256 }), /already applied/);
    // The older update is retired, refused before anything else: never applied over the newer text, and not listed.
    await assert.rejects(w.call(`adr-file?proposal=${empty.proposalId}&item=${empty.itemId}`), /A newer update to this record was used since/);
    assert.doesNotMatch(adrDialogHtml({ map: publicMap(await w.store.get(w.mapId)), esc: String, listening: false }), new RegExp(`data-adr-save="${empty.itemId}"`));
    await w.status(record.id, 'accepted');
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every three hours.', rerun: false });
    assert.match(await w.file(record.path), /## Status history\n\n- [\d-]+: Proposed\n- [\d-]+: Accepted\n$/);
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const run = await w.store.claim('agent', w.mapId);
    assert.doesNotMatch(run.current, /Status history/, 'the agent revises the record, not its history');
    const echoed = `${revised('Sync every three hours.')}\n## Status history\n\n- 2026-11-01: Proposed\n- 2026-11-02: Accepted\n`; // An agent that kept it anyway.
    map = await w.store.complete(w.mapId, run.jobId, run.claimKey, { markdown: echoed, refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const later = { proposalId: map.proposals.at(-1).id, itemId: map.proposals.at(-1).items[0].id };
    await w.act({ type: 'review-proposal', ...later, decision: 'accepted' });
    const again = await proposed(w, record, revised('Sync every four hours.')); // Newer, so not retired by the one saved.
    const rival = await w.draft({ supersedes: record.id, titleHint: 'Sync on demand' }); // Drafted as a successor, not yet saved.
    const successor = await w.save({ proposal: { id: later.proposalId }, item: { id: later.itemId } });
    assert.deepEqual(successor.sources.map(source => source.questionId).sort(), [w.questions[0].id, w.questions[1].id].sort(), 'a successor keeps the source the update did not read');
    const written = await w.file(successor.path);
    assert.match(written, /Sync every three hours\./); assert.doesNotMatch(written, /Status history/, 'a new record starts without the old one\'s history');
    // Nor is a retired update saved as a successor of the Accepted record: neither previewed nor written.
    await assert.rejects(w.call(`adr-file?proposal=${empty.proposalId}&item=${empty.itemId}`), /A newer update to this record was used since/);
    await assert.rejects(w.call('adr-file', { ...empty, path: 'docs/adr/0009-sync.md', sha256: 'x' }), /A newer update to this record was used since/);
    // Its successor is still Proposed: the revision lives there now, so the record gets no second successor or update.
    const pending = new RegExp(`${String(successor.number).padStart(4, '0')} already supersedes this record and is still Proposed`);
    await assert.rejects(w.call(`adr-file?proposal=${again.proposalId}&item=${again.itemId}`), pending);
    await assert.rejects(w.call('adr-file', { ...again, path: 'docs/adr/0009-sync.md', sha256: 'x' }), pending);
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id }), pending);
    await assert.rejects(w.call(`adr-file?proposal=${rival.proposal.id}&item=${rival.item.id}`), pending, 'nor a drafted successor');
    await assert.rejects(w.call('adr-file', { proposalId: rival.proposal.id, itemId: rival.item.id, path: 'docs/adr/0009-sync.md', sha256: 'x' }), pending);
    await assert.rejects(w.act({ type: 'request-map-job', jobType: ADR_DRAFT, selection: [{ nodeId: w.rootId, questionId: w.questions[0].id }], supersedes: record.id }), pending);
    assert.doesNotMatch(adrDialogHtml({ map: publicMap(await w.store.get(w.mapId)), esc: String, listening: false }), new RegExp(`data-adr-propose="${record.id}"`));
  } finally { await w.app.close(); }
});

test('a rewrite checks each file again as it writes, puts back what it wrote when a later file fails, and its preview covers every file', async () => {
  const w = await workspaceWithServer();
  try {
    const first = await w.save(await w.draft()), second = await w.save(await w.draft({ titleHint: 'Second' }));
    const records = (await w.store.get(w.mapId)).adrs, [a, b] = [records.find(record => record.id === first.id), records.find(record => record.id === second.id)];
    const plan = await planRewrites(w.workspace, [{ record: a, after: text => `${text}\nA.\n` }, { record: b, after: text => `${text}\nB.\n` }]);
    await assert.rejects(commitRewrites(w.workspace, plan, createHash('sha256').update(JSON.stringify([[a.path, plan.files[0].after]]), 'utf8').digest('hex')), /changed since you previewed/, 'the hash covers the second file too');
    const [aBefore, bByHand] = [await w.file(a.path), `${await w.file(b.path)}\nEdited meanwhile.\n`];
    await writeFile(path.join(w.workspace, b.path), bByHand); // After the plan, before the commit.
    await assert.rejects(commitRewrites(w.workspace, plan, plan.sha256), /changed while Explore wrote it/);
    assert.deepEqual([await w.file(a.path), await w.file(b.path)], [aBefore, bByHand], 'the first file is put back; the second is as its editor left it');
    await writeFile(path.join(w.workspace, a.path), 'x'.repeat(64 * 1024 + 1));
    await assert.rejects(w.call(`adr-status?adr=${a.id}&status=accepted`), /larger than a decision record can be/);
  } finally { await w.app.close(); }
});

// Makes renaming onto a file `fails(target)` names fail as a disk would (EIO, never retried); every other rename is real.
const fsp = createRequire(import.meta.url)('node:fs/promises');
async function withRename(fails, run) {
  const real = fsp.rename;
  fsp.rename = (from, to) => (fails(String(to)) ? Promise.reject(Object.assign(new Error('i/o error'), { code: 'EIO' })) : real(from, to));
  syncBuiltinESMExports();
  try { return await run(); } finally { fsp.rename = real; syncBuiltinESMExports(); }
}

test('a file that cannot be written puts back what was written, and any file that cannot be put back is named to check by hand', async () => {
  const w = await workspaceWithServer();
  try {
    const first = await w.save(await w.draft()), second = await w.save(await w.draft({ titleHint: 'Second' }));
    const records = (await w.store.get(w.mapId)).adrs, [a, b] = [first.id, second.id].map(id => records.find(record => record.id === id));
    const before = [await w.file(a.path), await w.file(b.path)], named = file => to => path.basename(to) === path.basename(file.path);
    const plan = () => planRewrites(w.workspace, [{ record: a, after: text => `${text}\nA.\n` }, { record: b, after: text => `${text}\nB.\n` }]);
    let planned = await plan();
    await withRename(named(b), () => assert.rejects(commitRewrites(w.workspace, planned, planned.sha256), error => error.status === 409 && error.message === `${b.path} could not be written (EIO); nothing was changed.`));
    assert.deepEqual([await w.file(a.path), await w.file(b.path)], before, 'the first file is put back');
    planned = await plan();
    let renamesOfA = 0;
    const alsoA = to => named(b)(to) || (named(a)(to) && renamesOfA++ > 0); // a is written, then cannot be put back.
    await withRename(alsoA, () => assert.rejects(commitRewrites(w.workspace, planned, planned.sha256), error => error.status === 500 && error.message === `${b.path} was not written, and ${a.path} could not be put back: check it by hand.`));
    assert.match(await w.file(a.path), /\nA\.\n$/, 'left as it was written, and said so');
    await writeFile(path.join(w.workspace, a.path), before[0]);
    planned = await plan();
    const undo = await commitRewrites(w.workspace, planned, planned.sha256);
    await writeFile(path.join(w.workspace, b.path), 'Edited by hand.\n'); // Before the map could not be saved.
    await assert.rejects(undo(), error => error.status === 500 && error.message === `The map could not be saved, and ${b.path} could not be put back: check it by hand.`);
    assert.deepEqual([await w.file(a.path), await w.file(b.path)], [before[0], 'Edited by hand.\n'], 'what can be put back is, and never over an edit');
    assert.equal(versionLabel({ labels: ['proposal-reviewed'] }), 'Agent work reviewed');
  } finally { await w.app.close(); }
});

test('status rules hold through the routes: once per status, a predecessor superseded once, records made real for F5 saves, and a template needs headings', async () => {
  const w = await workspaceWithServer();
  try {
    const first = await w.save(await w.draft());
    await w.status(first.id, 'accepted');
    await assert.rejects(w.call(`adr-status?adr=${first.id}&status=accepted`), /already accepted/);
    const next = await w.save(await w.draft({ supersedes: first.id, titleHint: 'Second' }));
    await w.status(next.id, 'accepted');
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: first.id }), /This record is superseded, so it is not updated\./);
    await assert.rejects(w.act({ type: 'request-map-job', jobType: ADR_DRAFT, selection: [{ nodeId: w.rootId, questionId: w.questions[0].id }], supersedes: first.id }), /0001 is superseded, so it gets no successor\./, 'a successor is drafted only for an Accepted record');
    const third = await w.save(await w.draft({ titleHint: 'Third' }));
    // A record that a merge or a hand edit says supersedes one already superseded: accepting it leaves that one as it is.
    const mapFile = w.store.file(w.mapId), saved = JSON.parse(await readFile(mapFile, 'utf8')), legacy = saved.adrs.find(record => record.id === third.id);
    legacy.supersedes = first.id; await writeFile(mapFile, JSON.stringify(saved, null, 2));
    assert.deepEqual((await w.call(`adr-status?adr=${third.id}&status=accepted`)).files.map(entry => entry.path), [third.path], 'a predecessor already superseded is left as it is');
    // An F5 save made before records existed: accepting it makes its record real.
    saved.adrs = saved.adrs.filter(record => record !== legacy); await writeFile(mapFile, JSON.stringify(saved, null, 2));
    const derived = (await w.store.get(w.mapId)).proposals && (await import('../skills/explore/assets/adr-process.js')).adrRecordsOf(await w.store.get(w.mapId)).find(record => record.derived);
    assert.ok(derived, 'derived on read');
    await w.status(derived.id, 'deprecated');
    assert.ok((await w.store.get(w.mapId)).adrs.some(record => record.id === derived.id && record.status === 'deprecated'), 'kept as a real record');
    await writeFile(path.join(w.workspace, 'docs', 'templates', 'plain.md'), '# Title\n\nJust text, no sections.\n');
    await assert.rejects(w.act({ type: 'set-adr-settings', directory: 'docs/adr', templatePath: 'docs/templates/plain.md' }), /no ## headings/);
    await w.act({ type: 'set-adr-settings', directory: 'docs/decisions' });
    const { versions } = await w.store.versions.list(w.mapId);
    await w.act({ type: 'restore-version', version: versions[1].id, undo: true });
    assert.equal(adrSettingsOfMap(await w.store.get(w.mapId)).directory, 'docs/adr', 'Undo takes the settings back');
  } finally { await w.app.close(); }
});

test('an update of a file with many marks that JSON escapes is refused by the file\'s name before anything is queued', async () => {
  const w = await workspaceWithServer({ finish: false });
  try {
    const ref = { nodeId: w.rootId, questionId: w.questions[0].id };
    await w.act({ type: 'request-map-job', jobType: ADR_DRAFT, selection: [ref], titleHint: 'Quotes' });
    const run = await w.store.claim('agent', w.mapId), done = await w.store.complete(w.mapId, run.jobId, run.claimKey, { title: 'Quotes', context: 'C.', decision: 'D.', consequences: 'E.', refs: [ref] });
    const proposal = done.proposals.at(-1), item = proposal.items[0];
    await w.act({ type: 'review-proposal', proposalId: proposal.id, itemId: item.id, decision: 'accepted', text: `# Quotes\n\n## Context\n\n${'\"'.repeat(7000)}\n\n## Decision\n\nD\n\n## Consequences\n\nE\n` });
    const record = await w.save({ proposal, item });
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Every hour.', rerun: false });
    const jobs = (await w.store.get(w.mapId)).jobs.length;
    await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id }), new RegExp(`${record.path} is too long to send for an update`));
    assert.equal((await w.store.get(w.mapId)).jobs.length, jobs);
  } finally { await w.app.close(); }
});

test('readiness advises on findings not yet accepted and on an Assumption, and the footer uses the user\'s own day', () => {
  const map = { nodes: [{ id: 'a', title: 'Sync', reviewState: 'unreviewed', questions: [{ id: 'q', text: 'How often?', answer: 'Daily.', answerState: 'assumption' }] }] };
  const { advisories } = adrReadiness(map, { proposal: { included: [{ nodeId: 'a' }, { nodeId: 'a', questionId: 'q' }] }, item: { text: '## Context\n\nX\n\n## Decision\n\nY\n\n## Consequences\n\nZ\n', refs: [{ nodeId: 'a', questionId: 'q' }] } }, { settings: { template: null } });
  assert.deepEqual(advisories.map(entry => entry.text), ['The findings of “Sync” are not accepted.', 'Your answer to “How often?” is an Assumption.']);
  const history = [{ status: 'proposed', at: '2026-11-01T00:30:00.000Z' }, { status: 'accepted', at: '2026-11-01T23:30:00.000Z' }];
  assert.match(withStatus('# T\n\nStatus: Proposed\n', history), new RegExp(`- ${adrToday(new Date(history[0].at))}: Proposed\\n- ${adrToday(new Date(history[1].at))}: Accepted\\n$`), 'near midnight, the day where the user is');
});

test('records and settings with a malformed revision, flag, template hash or draft are unreadable', async () => {
  const w = await workspaceWithServer();
  try {
    await w.act({ type: 'set-adr-settings', directory: 'docs/adr', templatePath: 'docs/templates/adr.md' });
    await w.save(await w.draft());
    const map = await w.store.get(w.mapId);
    for (const [why, spoil] of [['a revision that is not a number', m => { m.adrs[0].sources[0].contentRevision = 'x'; }], ['a flag that is not true', m => { m.adrs[0].sources[0].stale = false; }], ['a template hash that is not one', m => { m.adr.template.sha256 = 'x'; }], ['no draft', m => { delete m.adrs[0].proposalId; }], ['applied updates that are not ids', m => { m.adrs[0].updates = [5]; }]]) {
      const copy = structuredClone(map); spoil(copy);
      assert.equal(readProblem(copy), 'invalid-map', why);
    }
  } finally { await w.app.close(); }
});
