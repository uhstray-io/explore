import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAdrTemplate, fieldOf, draftSections, adrRecordsOf, withStatus, statusLine, changedSources, adrReadiness, sectionsOf } from '../skills/explore/assets/adr-process.js';
import { adrSections, ADR_DRAFT } from '../skills/explore/assets/adr.js';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { answerKey } from '../skills/explore/scripts/map-jobs.mjs';
import { publicMap } from '../skills/explore/scripts/store.mjs';
import { readProblem } from '../skills/explore/scripts/map-validation.mjs';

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
    assert.equal(preview.before, before); assert.equal(preview.edited, false);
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
    assert.equal(changedSources(map, map.adrs[0].sources, answerKey).length, 1, 'Sources changed');
    assert.deepEqual(publicMap(map).adrChanges, { [record.id]: [{ nodeId: w.rootId, questionId: w.questions[0].id }] }, 'the app is told which');
    assert.equal(map.jobs.length, jobs, 'nothing is queued until the user asks');
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const packet = await w.store.claim('agent', w.mapId);
    assert.match(packet.current, /Sync each evening/); assert.deepEqual(packet.records.map(entry => entry.answer ?? null).filter(Boolean), ['Every hour.']);
    map = await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { markdown: '# Sync notes every hour\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync every hour.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const update = map.proposals.at(-1);
    await w.act({ type: 'review-proposal', proposalId: update.id, itemId: update.items[0].id, decision: 'accepted' });
    const bytes = createHash('sha256').update((await import('../skills/explore/assets/adr.js')).adrFileText('# Sync notes every hour\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync every hour.\n', (await import('../skills/explore/assets/adr.js')).adrToday()), 'utf8').digest('hex');
    map = await w.call('adr-update', { proposalId: update.id, itemId: update.items[0].id, sha256: bytes });
    assert.match(await w.file(record.path), /Sync every hour\./, 'a Proposed ADR is updated in place');
    assert.equal(changedSources(map, map.adrs[0].sources, answerKey).length, 0, 'its sources are current again');
    await w.status(record.id, 'accepted');
    await w.act({ type: 'change-answer', nodeId: w.rootId, questionId: w.questions[0].id, answer: 'Twice a day.', rerun: false });
    await w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id });
    const second = await w.store.claim('agent', w.mapId);
    map = await w.store.complete(w.mapId, second.jobId, second.claimKey, { markdown: '# Sync twice a day\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync twice a day.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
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
    assert.ok(changedSources(map, map.adrs[0].sources, answerKey).some(source => source.nodeId === w.rootId && !source.questionId), 'the findings it rests on are flagged for review');
    assert.equal(map.jobs.length, jobs, 'no update is queued until the user asks');
  } finally { await w.app.close(); }
});

test('a record path in map.json that is not where Explore saves records is never read or changed', async () => {
  const w = await workspaceWithServer();
  try {
    const record = await w.save(await w.draft());
    await writeFile(path.join(w.workspace, 'README.md'), '# Notebook\n\nStatus: Draft\n');
    const readme = await w.file('README.md'), hash = createHash('sha256').update(readme, 'utf8').digest('hex');
    for (const bad of ['README.md', 'docs/adr/../../README.md', '.explore/0001-x.md', 'ideas/0001-x.md', '.Explore./0001-x.md', 'docs/.git/0001-x.md', '../outside/0001-x.md']) {
      const file = w.store.file(w.mapId), saved = JSON.parse(await readFile(file, 'utf8'));
      Object.assign(saved.adrs[0], { path: bad, sha256: hash }); // As a collaborator might commit it, with the hash of a real file.
      await writeFile(file, JSON.stringify(saved, null, 2));
      await assert.rejects(w.call(`adr-status?adr=${record.id}&status=accepted`), /not where Explore saves decision records/, bad);
      await assert.rejects(w.call('adr-status', { adrId: record.id, status: 'accepted' }), /not where Explore saves decision records/, bad);
      await assert.rejects(w.act({ type: 'request-map-job', jobType: 'adr-update', adrId: record.id }), /not where Explore saves decision records/, bad);
    }
    assert.equal(await w.file('README.md'), readme, 'nothing was written');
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

test('a source is changed when its idea is flagged for review, or its question is superseded with the same answer', () => {
  const key = question => `${question.answerState}:${question.answer}`;
  const map = { nodes: [{ id: 'a', contentRevision: 3, stale: true, questions: [{ id: 'old', answer: 'x', answerState: 'decided', supersededAt: 'then' }] }, { id: 'b', contentRevision: 1, questions: [] }] };
  const sources = [{ nodeId: 'a', contentRevision: 3 }, { nodeId: 'a', questionId: 'old', fingerprint: 'decided:x' }, { nodeId: 'b', contentRevision: 1 }];
  assert.deepEqual(changedSources(map, sources, key).map(source => sources.indexOf(source)), [0, 1]);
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
    const map = await w.store.complete(w.mapId, packet.jobId, packet.claimKey, { markdown: '# Sync hourly\n\nStatus: Proposed\n\n## Context\n\nField teams.\n\n## Decision\n\nSync every hour.\n', refs: [{ nodeId: w.rootId, questionId: w.questions[0].id }] });
    const update = map.proposals.at(-1), itemId = update.items[0].id;
    await w.act({ type: 'review-proposal', proposalId: update.id, itemId, decision: 'accepted' });
    const preview = await w.call(`adr-file?proposal=${update.id}&item=${itemId}`);
    assert.deepEqual([preview.inPlace, preview.path, preview.before, preview.edited], [true, record.path, saved, false], 'the file now, to compare with');
    await assert.rejects(w.call('adr-file', { proposalId: update.id, itemId, path: 'docs/adr/0009-sync-hourly.md', sha256: preview.sha256 }), /updated in place, not saved as a new one/);
    await writeFile(path.join(w.workspace, record.path), saved + '\nEdited again.\n');
    const edited = await w.file(record.path);
    await assert.rejects(w.call('adr-update', { proposalId: update.id, itemId, sha256: preview.sha256 }), /edited outside Explore; nothing was written/);
    assert.equal(await w.file(record.path), edited, 'nothing written');
  } finally { await w.app.close(); }
});

test('a record whose file became a link is never followed', async () => {
  const w = await workspaceWithServer();
  try {
    const record = await w.save(await w.draft());
    const full = path.join(w.workspace, record.path), bytes = await w.file(record.path), elsewhere = path.join(w.workspace, 'elsewhere.md');
    await writeFile(elsewhere, bytes); await rm(full);
    if (!(await symlink(elsewhere, full, 'file').then(() => true, () => false))) return; // Windows needs rights for a file link; where it has none, there is nothing to follow.
    await assert.rejects(w.call(`adr-status?adr=${record.id}&status=accepted`), /not there any more/);
    await assert.rejects(w.call('adr-status', { adrId: record.id, status: 'accepted' }), /not there any more/);
    assert.equal(await readFile(elsewhere, 'utf8'), bytes, 'nothing written through it');
  } finally { await w.app.close(); }
});
