import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { previewMerge, applyMerge, settleMerged } from '../skills/explore/scripts/merge-flow.mjs';
import { mergeMaps } from '../skills/explore/scripts/merge.mjs';
import { validateMap, readProblem } from '../skills/explore/scripts/map-validation.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { mergeHtml, mergeDialog } from '../skills/explore/assets/merge-dialog.js';
import { recoverHtml, recoverDialog } from '../skills/explore/assets/recover-dialog.js';
import { versionLabel } from '../skills/explore/assets/workspace-view.js';

// Merging one map across two Git branches (H4, #33), in real repositories under .test-output; never ideas/.
// The fixtures use Git write commands to build history; Explore itself only ever reads.
const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryRun = (cwd, ...args) => { try { return run(cwd, ...args); } catch (error) { return error; } };
const state = cwd => ({ head: run(cwd, 'rev-parse', 'HEAD'), refs: run(cwd, 'for-each-ref', '--format=%(refname) %(objectname)'), index: run(cwd, 'ls-files', '-s', '--', '.'), stash: run(cwd, 'stash', 'list') });
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));

// A repository with one map: the first idea explored with two directions, committed on main, and a branch from there.
async function repository() {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'merge-'));
  run(workspace, 'init', '-q', '-b', 'main');
  await writeFile(path.join(workspace, 'README.md'), '# Fixture\n');
  run(workspace, 'add', 'README.md'); run(workspace, 'commit', '-q', '-m', 'Start');
  let store = new Store(path.join(workspace, 'ideas'));
  let map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const first = await store.claim('agent', map.id);
  map = await store.complete(map.id, first.jobId, first.claimKey, { summary: 'Sync is the hard part.', body: 'Phones keep notes locally.', questions: ['Who edits notes?'], suggestions: [{ title: 'Storage', body: 'What lives on the phone.' }, { title: 'Sync', body: 'When phones talk.' }] });
  run(workspace, 'add', 'ideas'); run(workspace, 'commit', '-q', '-m', 'Map');
  run(workspace, 'branch', 'teammate');
  const fresh = () => (store = new Store(path.join(workspace, 'ideas')));
  const act = async input => fresh().action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input }, { actor: { name: 'Fixture' } });
  const explore = async (title, result = { summary: `${title}: found.`, body: `Findings for ${title}.` }) => {
    const id = (await fresh().get(map.id)).nodes.find(node => node.title === title).id;
    await act({ type: 'activate', nodeId: id });
    const job = await store.claim('agent', map.id);
    return store.complete(map.id, job.jobId, job.claimKey, result);
  };
  const commit = message => { run(workspace, 'add', '-A', 'ideas'); run(workspace, 'commit', '-q', '-m', message); };
  const checkout = branch => { run(workspace, 'checkout', '-q', branch); fresh(); };
  return { workspace, folder: path.join(workspace, 'ideas', map.id), mapId: map.id, rootId: map.rootId, act, explore, commit, checkout, store: () => fresh() };
}
const apply = (store, mapId, preview, choices = {}) => applyMerge(store, mapId, { source: preview.source, choices, expectedFingerprint: preview.fingerprint });

test('edits to different ideas merge without a question, the result validates, and Git is left exactly as it was', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('Storage explored');
  r.checkout('main'); await r.explore('Sync'); r.commit('Sync explored');
  const before = state(r.workspace), store = r.store();
  const preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual(preview.conflicts, []); assert.equal(preview.source.mode, 'branch'); assert.match(preview.source.commit, /^[0-9a-f]{40}$/); assert.deepEqual(preview.problems, []);
  const local = await store.get(r.mapId);
  await apply(store, r.mapId, preview);
  const map = await r.store().get(r.mapId), byTitle = title => map.nodes.find(node => node.title === title);
  assert.equal(byTitle('Storage').summary, 'Storage: found.', 'the teammate\'s idea'); assert.equal(byTitle('Sync').summary, 'Sync: found.', 'and this side\'s');
  assert.ok(map.revision > local.revision); assert.deepEqual(validateMap(map).errors, []);
  assert.equal(map.history.at(-1).type, 'map-merged'); assert.equal(versionLabel({ labels: ['map-merged'] }), 'Merged from Git');
  assert.match(await readFile(path.join(r.folder, 'nodes', `${byTitle('Storage').id}.md`), 'utf8'), /Storage: found\./, 'the Markdown views are regenerated');
  const after = state(r.workspace);
  assert.deepEqual([after.head, after.refs, after.index, after.stash], [before.head, before.refs, before.index, before.stash], 'HEAD, refs, the index and the stash untouched');
});

test('both sides answering on one idea is one conflict, and each choice keeps that side\'s whole idea', async () => {
  for (const side of ['local', 'incoming']) {
    const r = await repository();
    const answer = async text => { const map = await r.store().get(r.mapId); return r.act({ type: 'answer', nodeId: r.rootId, questionId: map.nodes[0].questions[0].id, answer: text }); };
    r.checkout('teammate'); await answer('The whole team.'); r.commit('Answered there');
    r.checkout('main'); await answer('Only the lead.'); r.commit('Answered here');
    const store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
    assert.deepEqual(preview.conflicts.map(conflict => conflict.key), [`nodes:${r.rootId}`]);
    assert.deepEqual([preview.conflicts[0].local.questions[0].answer, preview.conflicts[0].incoming.questions[0].answer], ['Only the lead.', 'The whole team.'], 'both whole versions, to choose from');
    await assert.rejects(apply(store, r.mapId, preview), error => error.status === 409 && /Choose a side for every conflict: 1 left/.test(error.message));
    await assert.rejects(apply(store, r.mapId, preview, { [`nodes:${r.rootId}`]: 'both' }), /1 left/, 'only this side or the incoming side');
    await apply(store, r.mapId, preview, { [`nodes:${r.rootId}`]: side });
    const root = (await r.store().get(r.mapId)).nodes.find(node => node.id === r.rootId);
    assert.equal(root.questions[0].answer, side === 'local' ? 'Only the lead.' : 'The whole team.');
  }
});

test('every text in the result comes unchanged from one of the three versions', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main'); await r.explore('Sync'); r.commit('here');
  const sources = [run(r.folder, 'show', 'main~1:./map.json'), run(r.folder, 'show', 'teammate:./map.json'), await readFile(path.join(r.folder, 'map.json'), 'utf8')].map(text => JSON.parse(text));
  const store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await apply(store, r.mapId, preview);
  const texts = node => JSON.stringify([node.title, node.prompt, node.summary, node.body, node.questions, node.sources]);
  for (const node of (await r.store().get(r.mapId)).nodes) assert.ok(sources.some(version => version.nodes.some(other => other.id === node.id && texts(other) === texts(node))), node.title);
});

test('an unknown, overlong or option-like name, unrelated histories, a base without the map and a missing map are refused', async () => {
  const r = await repository(), store = r.store();
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'no-such-branch' }), error => error.status === 409 && /No branch, tag or commit named “no-such-branch”/.test(error.message));
  for (const ref of ['x'.repeat(201), 'main\nother', 'main\u0007']) await assert.rejects(previewMerge(store, r.mapId, { ref }), error => error.status === 400 && /Name a local branch/.test(error.message), JSON.stringify(ref.slice(0, 12)));
  await assert.rejects(previewMerge(store, 'map-0000ffff', { ref: 'teammate' }), error => error.status === 404 && /Map not found/.test(error.message), 'never "Git is not installed"');
  run(r.workspace, 'checkout', '-q', '--orphan', 'unrelated'); run(r.workspace, 'commit', '-q', '-m', 'Unrelated');
  r.checkout('main');
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'unrelated' }), /share no commit/);
  run(r.workspace, 'checkout', '-q', '-b', 'early', 'main~1'); await writeFile(path.join(r.workspace, 'notes.txt'), 'x'); run(r.workspace, 'add', 'notes.txt'); run(r.workspace, 'commit', '-q', '-m', 'Early');
  r.checkout('main');
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'early' }), /has no copy of this map/);
  await assert.rejects(previewMerge(store, r.mapId, { ref: '--output=x' }), /No branch, tag or commit/, 'never read as an option');
  // A version Git has, but whose map.json cannot be read, is refused by name.
  r.checkout('teammate'); await writeFile(path.join(r.folder, 'map.json'), '{ not json'); run(r.workspace, 'commit', '-q', '-am', 'Broken'); r.checkout('main');
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'teammate' }), /That commit's copy of this map cannot be read/);
});

test('a local change, a moved branch or a different base after the preview makes apply fail with 409, and nothing is written', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await r.act({ type: 'position', nodeId: r.rootId, x: 10, y: 20 });
  const bytes = await readFile(path.join(r.folder, 'map.json'));
  await assert.rejects(apply(r.store(), r.mapId, preview), error => error.status === 409 && /changed since the merge preview/.test(error.message));
  assert.deepEqual(await readFile(path.join(r.folder, 'map.json')), bytes);
  r.commit('positioned');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await assert.rejects(applyMerge(store, r.mapId, { source: { ...preview.source, base: preview.source.commit }, choices: {}, expectedFingerprint: preview.fingerprint }), error => error.status === 409 && /changed since the preview/.test(error.message), 'never a base Explore did not work out');
  r.checkout('teammate'); await r.explore('Sync'); r.commit('moved'); r.checkout('main');
  await assert.rejects(apply(r.store(), r.mapId, preview), error => error.status === 409 && /changed since the preview/.test(error.message), 'the branch moved');
  assert.deepEqual(await readFile(path.join(r.folder, 'map.json')), bytes);
});

test('a merge from a branch waits while your own agent is working on the map', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main');
  const id = (await r.store().get(r.mapId)).nodes.find(node => node.title === 'Sync').id;
  await r.act({ type: 'activate', nodeId: id }); const store = r.store(); await store.claim('agent', r.mapId);
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'teammate' }), error => error.status === 409 && /Your agent is working on this map/.test(error.message));
});

test('a second merge from the same branch measures from the first, so nothing taken in before conflicts again or is added twice', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage', { summary: 'Storage: found.', body: 'Findings.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); r.commit('Storage explored');
  r.checkout('main');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await apply(store, r.mapId, preview);
  const first = await r.store().get(r.mapId);
  assert.equal(first.lastMerge.commit, preview.source.commit); assert.equal(first.lastMerge.ref, 'teammate');
  r.commit('Merged the teammate\'s work');
  r.checkout('teammate'); await r.explore('Cache'); r.commit('Cache explored'); r.checkout('main');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.equal(preview.source.base, first.lastMerge.commit, 'measured from the commit taken in');
  assert.deepEqual(preview.conflicts, [], 'an idea that came in with the first merge is no conflict');
  await apply(store, r.mapId, preview);
  const map = await r.store().get(r.mapId);
  assert.equal(map.nodes.find(node => node.title === 'Cache').summary, 'Cache: found.');
  const content = map.growth.batches.map(({ sequence, ...batch }) => JSON.stringify(batch));
  assert.equal(new Set(content).size, content.length, 'no growth batch twice'); assert.deepEqual(map.growth.batches.map(batch => batch.sequence), map.growth.batches.map((batch, i) => i + 1));
});

test('a Git conflict on map.json becomes a readable map with regenerated views; the index is left for the user', async () => {
  const r = await repository();
  const answer = async text => { const map = await r.store().get(r.mapId); return r.act({ type: 'answer', nodeId: r.rootId, questionId: map.nodes[0].questions[0].id, answer: text }); };
  r.checkout('teammate'); await r.explore('Storage'); await answer('The whole team.'); r.commit('there'); // Storage first: the answer queues the first idea.
  r.checkout('main'); await answer('Only the lead.'); r.commit('here');
  assert.ok(tryRun(r.workspace, 'merge', '-q', 'teammate') instanceof Error, 'Git stops with a conflict');
  assert.match(await readFile(path.join(r.folder, 'map.json'), 'utf8'), /^<<<<<<< /m);
  await assert.rejects(r.store().get(r.mapId), error => error.status === 409, 'unreadable while the markers are there');
  const before = state(r.workspace), store = r.store();
  const preview = await previewMerge(store, r.mapId, { conflict: true });
  assert.equal(preview.source.mode, 'conflict'); assert.deepEqual(preview.conflicts.map(conflict => conflict.key), [`nodes:${r.rootId}`]);
  await assert.rejects(applyMerge(store, r.mapId, { source: { ...preview.source, stages: { ...preview.source.stages, incoming: preview.source.stages.base } }, choices: { [`nodes:${r.rootId}`]: 'incoming' }, expectedFingerprint: preview.fingerprint }), /changed since the preview/, 'the stages Git lists, not the ones sent');
  const applied = await apply(store, r.mapId, preview, { [`nodes:${r.rootId}`]: 'incoming' });
  assert.equal(applied.conflictMode, true);
  const map = await r.store().get(r.mapId);
  assert.equal(readProblem(map), null); assert.equal(map.nodes[0].questions[0].answer, 'The whole team.'); assert.equal('lastMerge' in map, false, 'Git records this merge itself');
  assert.equal(map.nodes.find(node => node.title === 'Storage').summary, 'Storage: found.', 'the teammate\'s idea came with it');
  const view = await readFile(path.join(r.folder, 'nodes', `${r.rootId}.md`), 'utf8');
  assert.doesNotMatch(view, /^<<<<<<< /m); assert.match(view, /The whole team\./, 'views regenerated');
  assert.deepEqual(state(r.workspace).index, before.index, 'staging is left to the user');
});

test('the server previews and applies a merge, and refuses one it did not preview', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main');
  const app = await startServer({ workspace: r.workspace, port: 0 });
  try {
    const { token } = await (await fetch(`${app.address}/api/session`)).json(), headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const post = (route, body) => fetch(`${app.address}/api/maps/${r.mapId}/merge/${route}`, { method: 'POST', headers, body: JSON.stringify(body) });
    let response = await post('preview', { ref: 'teammate' });
    assert.equal(response.status, 200);
    const preview = await response.json();
    response = await post('apply', { source: { ...preview.source, commit: 'not-a-commit' }, choices: {}, expectedFingerprint: preview.fingerprint });
    assert.equal(response.status, 409, 'a source Explore did not work out'); assert.equal((await response.json()).code, 'changed', 'its code reaches the app');
    response = await post('apply', { source: preview.source, choices: {}, expectedFingerprint: preview.fingerprint });
    assert.equal(response.status, 200); assert.equal((await response.json()).map.nodes.find(node => node.title === 'Storage').summary, 'Storage: found.');
  } finally { await app.close(); }
});

test('a version saved over a file the Store did not load is refused', async () => {
  const r = await repository(), store = r.store(), map = await store.get(r.mapId);
  store.track(map, 'f'.repeat(64));
  await assert.rejects(store.save(map), error => error.status === 409 && error.code === 'changed-outside');
});

// Small maps for the merge rules, built by hand: an explored root and its directions.
const idea = (id, extra = {}) => ({ id, parentId: id === 'root' ? null : 'root', title: id, kind: 'research', status: 'explored', reviewState: 'unreviewed', prompt: `Premise ${id}.`, body: `Findings ${id}.`, summary: `Summary ${id}.`, questions: [], sources: [], contentRevision: 1, ...extra });
const version = (nodes, extra = {}) => ({ schemaVersion: 1, id: 'map-0000000a', rootId: 'root', createdAt: 'c', title: 'Notebook', revision: 3, updatedAt: 'u', nodes, edges: nodes.filter(n => n.parentId).map(n => ({ from: n.parentId, to: n.id, type: 'contains' })), jobs: [], history: [], view: { positions: {} }, ...extra });
const broken = map => validateMap(map).errors.filter(error => ['missing-node', 'parent-cycle'].includes(error.code));
const ids = map => map.nodes.map(node => node.id).sort();
const scratchStore = async () => new Store(path.join(await mkdtemp(path.join(path.resolve('.test-output'), 'merge-store-')), 'ideas'));

test('a deletion against work below it is one conflict at the highest deleted idea; either choice leaves a whole map', () => {
  // This side restarted b, deleting e and g below it; the teammate explored g and queued work on it.
  const deep = [idea('root'), idea('b'), idea('e', { parentId: 'b' }), idea('g', { parentId: 'e' })];
  const base = version(deep), local = version([idea('root'), idea('b')]);
  const incoming = version([idea('root'), idea('b'), idea('e', { parentId: 'b' }), idea('g', { parentId: 'e', summary: 'Explored there.' })], { jobs: [{ id: 'job-g', nodeId: 'g', status: 'completed', type: 'investigate' }] });
  let result = mergeMaps(base, local, incoming);
  assert.deepEqual(result.conflicts.map(conflict => [conflict.key, conflict.reason]), [['nodes:e', 'deleted on this side, and changed or added to below it on the other']], 'one conflict, at e, not at g');
  assert.deepEqual(ids(result.map), ['b', 'root'], 'unchosen: this side\'s deletion stands for the preview');
  result = mergeMaps(base, local, incoming, { choices: { 'nodes:e': 'incoming' } });
  assert.deepEqual(ids(result.map), ['b', 'e', 'g', 'root'], 'kept: the whole deleted path comes back'); assert.deepEqual(result.map.jobs.map(job => job.id), ['job-g']); assert.deepEqual(broken(result.map), []);
  result = mergeMaps(base, local, incoming, { choices: { 'nodes:e': 'local' } });
  assert.deepEqual(ids(result.map), ['b', 'root']); assert.deepEqual(result.map.jobs, [], 'its work goes with it'); assert.deepEqual(broken(result.map), []);
  // A new direction with a child of its own, under a deleted grandchild.
  const grown = version([...deep.map(node => structuredClone(node)), idea('h', { parentId: 'g' }), idea('h1', { parentId: 'h' })]);
  for (const side of ['local', 'incoming']) {
    const merged = mergeMaps(base, local, grown, { choices: { 'nodes:e': side } });
    assert.deepEqual(merged.conflicts.map(conflict => conflict.key), ['nodes:e']); assert.deepEqual(broken(merged.map), [], side);
    assert.deepEqual(ids(merged.map), side === 'local' ? ['b', 'root'] : ['b', 'e', 'g', 'h', 'h1', 'root']);
  }
  // A deletion the other side did not work below applies by itself.
  const plain = mergeMaps(version([idea('root'), idea('a'), idea('a1', { parentId: 'a' })]), version([idea('root')]), version([idea('root'), idea('a'), idea('a1', { parentId: 'a' })]));
  assert.deepEqual([plain.conflicts, ids(plain.map)], [[], ['root']]);
});

test('links follow their ideas and keep a changed note; requests and discussions on lost ideas go; history is one timeline', () => {
  const base = version([idea('root'), idea('a'), idea('b')], { history: [{ at: '2026-01-01', type: 'created', nodeId: 'root' }] });
  const local = version([idea('root'), idea('b')], { history: [...base.history, { at: '2026-01-03', type: 'deleted', nodeId: 'a' }], view: { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } } });
  const incoming = version([idea('root'), idea('a'), idea('b')], { history: [...base.history, { at: '2026-01-02', type: 'suggested', nodeId: 'b' }],
    discussions: { version: 1, threads: [{ id: 'thread-1', nodeId: 'a', status: 'open', messages: [{ id: 'message-1', at: 'x', text: 'Hi.' }] }] }, assignments: { version: 1, items: [{ id: 'assignment-1', nodeId: 'a', to: 'Ana', status: 'requested', events: [] }] } });
  incoming.edges.push({ from: 'b', to: 'a', type: 'supports' });
  const result = mergeMaps(base, local, incoming);
  assert.deepEqual(result.conflicts, [], 'a was not changed there, so its deletion stands');
  assert.deepEqual(result.dropped.map(edge => `${edge.from} ${edge.type} ${edge.to}`), ['b supports a'], 'a link to an idea that did not survive is dropped and listed');
  assert.deepEqual([result.map.discussions.threads, result.map.assignments.items], [[], []], 'nothing left pointing at it'); assert.deepEqual(broken(result.map), []);
  assert.deepEqual(result.map.view.positions, { b: { x: 2, y: 2 } }, 'no position for an idea that went');
  assert.deepEqual(result.map.history.map(event => event.type), ['created', 'suggested', 'deleted'], 'every event once, in time order');
  // A link one side removed stays removed; a changed note is taken; two different notes are a conflict.
  const linked = version([idea('root'), idea('a'), idea('b')]); linked.edges.push({ from: 'a', to: 'b', type: 'supports', note: 'Old.' });
  const unlinked = structuredClone(linked); unlinked.edges = unlinked.edges.filter(edge => edge.type !== 'supports');
  assert.equal(mergeMaps(linked, unlinked, structuredClone(linked)).map.edges.some(edge => edge.type === 'supports'), false);
  assert.equal(mergeMaps(linked, structuredClone(linked), unlinked).map.edges.some(edge => edge.type === 'supports'), false);
  const noted = note => { const copy = structuredClone(linked); copy.edges.find(edge => edge.type === 'supports').note = note; return copy; };
  assert.equal(mergeMaps(linked, structuredClone(linked), noted('New.')).map.edges.find(edge => edge.type === 'supports').note, 'New.');
  assert.deepEqual(mergeMaps(linked, noted('Mine.'), noted('Theirs.')).conflicts.map(conflict => [conflict.key, conflict.kind]), [['edges:a supports b', 'edges']]);
});

test('records, whole values, counts, jobs and growth merge by the one three-way rule', () => {
  const base = version([idea('root'), idea('a'), idea('b')], { jobs: [{ id: 'job-1', nodeId: 'a', status: 'queued', type: 'investigate' }, { id: 'job-2', nodeId: 'b', status: 'completed', type: 'investigate' }], growth: { version: 1, batches: [{ sequence: 1, at: '1', nodeIds: ['a'], edges: [] }] } });
  const local = structuredClone(base), incoming = structuredClone(base);
  local.nodes[1].summary = 'Same on both.'; incoming.nodes[1].summary = 'Same on both.';
  local.nodes[2].summary = 'Mine.'; incoming.title = 'Theirs';
  incoming.jobs = incoming.jobs.filter(job => job.id !== 'job-1'); incoming.jobs.find(job => job.id === 'job-2').error = 'Theirs.';
  base.jobs.push({ id: 'job-3', nodeId: 'b', status: 'queued', type: 'investigate' }); local.jobs.push({ id: 'job-3', nodeId: 'b', status: 'completed', type: 'investigate' }); incoming.jobs.push({ id: 'job-3', nodeId: 'b', status: 'failed', type: 'investigate' });
  incoming.growth = { version: 1, batches: [...base.growth.batches, { sequence: 7, at: '3', nodeIds: ['b'], edges: [] }] };
  local.growth = { version: 1, batches: [...base.growth.batches, { sequence: 2, at: '2', nodeIds: ['a'], edges: [] }] };
  const result = mergeMaps(base, local, incoming);
  assert.deepEqual(result.conflicts, [], 'the same edit on both sides is no conflict');
  assert.deepEqual(result.counts, { local: 1, incoming: 1, both: 1 }, 'each change counted once, on its side');
  assert.equal(result.map.title, 'Theirs'); assert.equal(result.map.nodes.find(n => n.id === 'b').summary, 'Mine.');
  assert.deepEqual(result.map.jobs.map(job => [job.id, job.error ?? null, job.status]), [['job-2', 'Theirs.', 'completed'], ['job-3', null, 'completed']], 'a job removed on one side goes; one changed only there is taken from there; one both changed keeps this side\'s, with no conflict');
  assert.deepEqual(result.map.growth.batches.map(batch => [batch.at, batch.sequence]), [['1', 1], ['2', 2], ['3', 3]], 'new batches numbered on, by time');
  assert.equal('assignments' in result.map || 'discussions' in result.map || 'inbox' in result.map, false, 'no empty lists added');
  const junk = { version: 1, batches: 'not a list' };
  assert.deepEqual(mergeMaps({ ...base, growth: junk }, { ...local, growth: junk }, { ...incoming, growth: junk }).map.growth.batches, [], 'a malformed growth history is read as none');
  const renumbered = structuredClone(local); renumbered.growth.batches[1] = { ...renumbered.growth.batches[1], sequence: 9 };
  const again = structuredClone(incoming); again.growth.batches.push({ ...local.growth.batches[1], sequence: 4 });
  assert.deepEqual(mergeMaps(base, renumbered, again).map.growth.batches.map(batch => batch.at), ['1', '2', '3'], 'a batch merged before under another number is the same batch');
  const orphaned = structuredClone(incoming); orphaned.nodes.push(idea('z', { parentId: 'gone' }));
  assert.deepEqual(broken(mergeMaps(base, local, orphaned).map), [], 'an idea that cannot reach the first one does not survive');
  for (const field of ['title', 'originalIdea', 'objective', 'projectBrief']) {
    const one = { ...structuredClone(base), [field]: field === 'projectBrief' ? { statements: [{ id: 's', text: 'One.' }] } : 'One' };
    const two = { ...structuredClone(base), [field]: field === 'projectBrief' ? { statements: [{ id: 's', text: 'Two.' }] } : 'Two' };
    assert.deepEqual(mergeMaps(base, one, two).conflicts.map(conflict => conflict.key), [`field:${field}`], field);
  }
});

test('the merged map\'s work and review follow the Store\'s rules: stopped, released, cancelled once, flagged with a cause', async () => {
  const store = await scratchStore();
  const node = (id, status) => idea(id, { status, body: `Premise ${id}.`, summary: `Premise ${id}.` });
  const base = version([idea('root'), node('a', 'suggested'), node('b', 'suggested'), idea('c', { questions: [{ id: 'q-1', text: 'Q?', answer: null, replacedBy: 'pending' }] })]);
  const local = version([idea('root'), node('a', 'queued'), node('b', 'running'), structuredClone(base.nodes[3])], { jobs: [{ id: 'job-l', nodeId: 'a', status: 'queued', type: 'investigate' }, { id: 'job-r', nodeId: 'b', status: 'running', type: 'investigate' }, { id: 'job-q1', nodeId: 'c', subjectId: 'q-1', status: 'queued', type: 'regenerate-question' }] });
  const incoming = version([idea('root'), node('a', 'queued'), node('b', 'suggested'), structuredClone(base.nodes[3])], { jobs: [{ id: 'job-i', nodeId: 'a', status: 'queued', type: 'investigate' }, { id: 'job-q2', nodeId: 'c', subjectId: 'q-1', status: 'queued', type: 'regenerate-question' }] });
  const { map } = mergeMaps(base, local, incoming), settled = settleMerged(store, map, { base, local, incoming });
  assert.deepEqual(map.jobs.map(job => [job.id, job.status]), [['job-i', 'cancelled'], ['job-q2', 'cancelled'], ['job-l', 'queued'], ['job-r', 'interrupted'], ['job-q1', 'queued']], 'this side\'s work stays and is the idea\'s latest; the other\'s copy is cancelled before it');
  assert.match(map.jobs[0].error, /other side already had this work queued/); assert.deepEqual(settled.cancelled, ['job-i', 'job-q2']);
  assert.equal(map.nodes.find(n => n.id === 'c').questions[0].replacedBy, 'pending', 'this side still regenerates it');
  assert.equal(map.nodes.find(n => n.id === 'b').status, 'interrupted', 'stopped, as after a restart'); assert.deepEqual(map.history.map(event => event.type), ['interrupted']);
  // An idea marked queued with no open work for it no longer waits.
  const idle = mergeMaps(base, version(local.nodes.map(n => structuredClone(n))), version(base.nodes.map(n => structuredClone(n)))).map;
  settleMerged(store, idle, { base, local: idle, incoming: base });
  assert.deepEqual(idle.nodes.filter(n => ['queued', 'running'].includes(n.status)), []);
  // Work stopped while running gives back what it held, as Stop does.
  const lone = version([idea('root'), idea('c', { questions: [{ id: 'q-1', text: 'Q?', answer: null, replacedBy: 'pending', dismissedAt: 'x' }] })], { jobs: [{ id: 'job-q1', nodeId: 'c', subjectId: 'q-1', status: 'running', type: 'regenerate-question' }] });
  settleMerged(store, lone, { base: lone, local: lone, incoming: lone });
  assert.deepEqual([lone.jobs[0].status, lone.nodes[1].questions[0].replacedBy], ['interrupted', undefined], 'released');
});

test('findings resting on a premise or answer one side changed, which the other side changed, are flagged once with the merge as the cause', async () => {
  const store = await scratchStore();
  const base = version([idea('root'), idea('a', { questions: [{ id: 'q', text: 'Q?', answer: 'Yes.' }] }), idea('a1', { parentId: 'a' }), idea('a2', { parentId: 'a' }), idea('a3', { parentId: 'a', status: 'suggested', body: 'Premise a3.', summary: 'Premise a3.' })]);
  const local = structuredClone(base); local.nodes[1].questions[0].answer = 'No.'; local.revision = 9; local.view.positions = { a: { x: 1, y: 1 } };
  const incoming = structuredClone(base); incoming.nodes[2].body = 'Findings a1, updated.'; incoming.nodes[4].title = 'Renamed'; incoming.nodes[1].summary = 'Summary a, revisited.'; incoming.revision = 12; incoming.view.positions = { a: { x: 5, y: 5 }, a1: { x: 2, y: 2 } };
  const result = mergeMaps(base, local, incoming), { flagged } = settleMerged(store, result.map, { base, local, incoming });
  assert.deepEqual(flagged, ['a1'], 'a1 rests on the changed answer and changed there; a2 was not touched; a3 has no findings; a itself changed the premise');
  const already = structuredClone(incoming); already.nodes[2].stale = true;
  assert.deepEqual(settleMerged(store, mergeMaps(base, local, already).map, { base, local, incoming: already }).flagged, [], 'flagged already: not again');
  const a1 = result.map.nodes.find(n => n.id === 'a1');
  assert.deepEqual([a1.stale, a1.reviewCauses.map(cause => [cause.sourceId, cause.kind])], [true, [['a', 'merged']]]);
  assert.equal(result.map.nodes.find(n => n.id === 'a').questions[0].answer, 'No.', 'answers untouched');
  assert.deepEqual(result.map.view.positions, { a: { x: 1, y: 1 }, a1: { x: 2, y: 2 } }, 'this side wins, the other fills the gaps'); assert.equal(result.map.revision, 12, 'from the higher side');
  // Research finishing on one side is no change of premise.
  const explored = structuredClone(base); explored.nodes[1] = { ...explored.nodes[1], body: 'Findings a, researched again.', summary: 'Found again.' };
  const touched = structuredClone(base); touched.nodes[2].summary = 'Changed.';
  const quiet = mergeMaps(base, explored, touched);
  assert.deepEqual(settleMerged(store, quiet.map, { base, local: explored, incoming: touched }).flagged, []);
});

test('the preview shows what apply does with the choices made, and only rules the merge itself breaks stop it', async () => {
  const r = await repository();
  const byTitle = async title => (await r.store().get(r.mapId)).nodes.find(node => node.title === title).id;
  r.checkout('teammate');
  const file = path.join(r.folder, 'map.json'), map = JSON.parse(await readFile(file, 'utf8'));
  map.edges.push({ from: map.rootId, to: map.nodes.find(node => node.title === 'Storage').id, type: 'loves' }); // Readable, but not valid: already so there.
  await writeFile(file, JSON.stringify(map, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'A hand-edited link');
  await r.act({ type: 'assign', nodeId: await byTitle('Sync'), to: 'Ana' }); r.commit('Asked Ana');
  r.checkout('main'); await r.explore('Storage', { summary: 'Storage: found.', body: 'Findings.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); r.commit('A link here moves theirs along the list');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual(preview.problems, [], 'a problem the incoming side already had is not new');
  await apply(store, r.mapId, preview);
  // Both sides open a request on the same idea: the merge would break "one open request per idea".
  const r2 = await repository(), sync = (await r2.store().get(r2.mapId)).nodes.find(node => node.title === 'Sync').id;
  r2.checkout('teammate'); await r2.act({ type: 'assign', nodeId: sync, to: 'Ana' }); r2.commit('there');
  r2.checkout('main'); await r2.act({ type: 'assign', nodeId: sync, to: 'Ben' }); r2.commit('here');
  store = r2.store(); preview = await previewMerge(store, r2.mapId, { ref: 'teammate' });
  assert.deepEqual(preview.problems.map(problem => problem.code), ['duplicate-open-assignment']);
  const before = await readFile(path.join(r2.folder, 'map.json'));
  await assert.rejects(apply(store, r2.mapId, preview), error => error.status === 409 && /would not be valid, so nothing was saved/.test(error.message));
  assert.deepEqual(await readFile(path.join(r2.folder, 'map.json')), before);
});

test('versions of different maps and histories that meet twice are refused', async () => {
  const r = await repository();
  run(r.workspace, 'checkout', '-q', '-b', 'other');
  const file = path.join(r.folder, 'map.json'), map = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...map, createdAt: '2001-01-01T00:00:00.000Z' }, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'Another map with this ID');
  r.checkout('main');
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'other' }), /not versions of one map/);
  // Criss-cross: two merge bases.
  run(r.workspace, 'checkout', '-q', '-b', 'cross');
  await writeFile(path.join(r.workspace, 'x.txt'), 'x'); run(r.workspace, 'add', 'x.txt'); run(r.workspace, 'commit', '-q', '-m', 'X');
  run(r.workspace, 'checkout', '-q', 'main'); await writeFile(path.join(r.workspace, 'y.txt'), 'y'); run(r.workspace, 'add', 'y.txt'); run(r.workspace, 'commit', '-q', '-m', 'Y');
  const y = run(r.workspace, 'rev-parse', 'HEAD'), x = run(r.workspace, 'rev-parse', 'cross');
  run(r.workspace, 'merge', '-q', '--no-edit', x); run(r.workspace, 'checkout', '-q', 'cross'); run(r.workspace, 'merge', '-q', '--no-edit', y); r.checkout('main');
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'cross' }), /meet at more than one point/);
});

test('the dialog shows what merges by itself, one conflict at a time with what differs, nothing chosen until you choose', () => {
  const node = (answer, title = 'Field <notebook>') => ({ id: 'root', title, prompt: 'Notes that work offline.', summary: 'S', status: 'explored', reviewState: 'unreviewed', questions: [{ text: 'Who edits?', answer }] });
  const preview = { counts: { local: 1, incoming: 2, both: 0 }, flagged: [{ id: 'a', title: 'Storage <x>' }], dropped: [{ from: 'a', to: 'b', type: 'supports' }], cancelled: ['job-i'], problems: [],
    conflicts: [{ key: 'nodes:root', kind: 'nodes', label: 'idea', local: node('Only the lead.'), incoming: node('The whole <team>.') }, { key: 'field:title', kind: 'field', label: 'title', local: 'Mine', incoming: null },
      { key: 'glossary:term-1', kind: 'glossary', label: 'glossary term', local: { id: 'term-1', term: 'Sync', definition: 'Phones <talk>.', status: 'agreed' }, incoming: { id: 'term-1', term: 'Sync', definition: 'Servers talk.', status: 'agreed' } },
      { key: 'inbox:thought-1', kind: 'inbox', label: 'thought', local: { id: 'thought-1', text: 'Try paper.', state: 'open' }, incoming: { id: 'thought-1', text: 'Try paper.', state: 'discarded' } },
      { key: 'edges:a supports b', kind: 'edges', label: 'link', local: { from: 'a', to: 'b', type: 'supports', note: 'Mine.' }, incoming: { from: 'a', to: 'b', type: 'supports', note: 'Theirs.' } }] };
  let html = mergeHtml(preview, { esc });
  assert.match(html, /^<p>2 changes from the incoming side and 1 from this side merge by themselves\.<\/p><p class="form-note">Flagged for review[^<]*Storage &lt;x&gt;\.<\/p><p class="form-note">1 link dropped[\s\S]*1 queued piece of work cancelled/);
  assert.match(html, /Conflict 1 of 5: idea/); assert.match(html, /<h4>Field &lt;notebook&gt;<\/h4>[\s\S]*<dt>Who edits\?<\/dt><dd>Only the lead\.<\/dd>[\s\S]*<dd>The whole &lt;team&gt;\.<\/dd>/);
  assert.equal((html.match(/aria-pressed="false"/g) ?? []).length, 2, 'nothing preselected'); assert.match(html, /data-merge-apply disabled>Apply the merge<\/button><span class="form-note">5 conflicts left to choose\./);
  html = mergeHtml(preview, { esc, index: 1, choices: { 'nodes:root': 'incoming' } });
  assert.match(html, /Conflict 2 of 5: title/); assert.match(html, /<pre class="merge-value">Mine<\/pre>/); assert.match(html, /Deleted on this side/); assert.match(html, /4 conflicts left to choose/);
  html = mergeHtml(preview, { esc, index: 2 });
  assert.match(html, /<h4>Sync<\/h4><dl><dt>definition<\/dt><dd><pre class="merge-value">Phones &lt;talk&gt;\.<\/pre><\/dd><\/dl>[\s\S]*<dt>definition<\/dt><dd><pre class="merge-value">Servers talk\.<\/pre>/, 'a term shows the definitions that differ');
  assert.match(mergeHtml(preview, { esc, index: 3 }), /<h4>Try paper\.<\/h4><dl><dt>state<\/dt><dd><pre class="merge-value">open<\/pre>[\s\S]*<pre class="merge-value">discarded<\/pre>/, 'a thought shows its state');
  assert.match(mergeHtml(preview, { esc, index: 4 }), /<p>a supports b<\/p><dl><dt>Note<\/dt><dd>Mine\.<\/dd>[\s\S]*<dd>Theirs\.<\/dd>/);
  const all = Object.fromEntries(preview.conflicts.map(conflict => [conflict.key, 'local']));
  assert.match(mergeHtml(preview, { esc, index: 0, choices: { ...all, 'nodes:root': 'incoming' } }), /merge-side chosen"><h3>The incoming side<\/h3>[\s\S]*aria-pressed="true"[\s\S]*data-merge-apply>Apply the merge/);
  assert.match(mergeHtml({ ...preview, conflicts: [] }, { esc }), /<p>No conflicts\.<\/p><div class="brief-actions"><button type="button" class="primary" data-merge-apply>/);
  html = mergeHtml({ ...preview, conflicts: [], problems: [{ code: 'x', at: 'nodes:a', message: 'Two <open> requests.' }] }, { esc });
  assert.match(html, /role="alert"><p>The merged map would break a rule of a valid map, so it cannot be applied:<\/p><ul><li>Two &lt;open&gt; requests\./); assert.match(html, /data-merge-apply disabled>/);
  assert.match(recoverHtml({ problem: 'conflict-markers', versions: [] }, { esc }), /data-recover-merge>Resolve the Git conflict<\/button>/);
  assert.doesNotMatch(recoverHtml({ problem: 'invalid-map', versions: [] }, { esc }), /data-recover-merge/, 'only for a Git conflict');
});

// A dialog in a fake page: elements by id, the name typed, and clicks by data attributes.
function fakePage() {
  const elements = new Map(), page = { typed: ' teammate ', focused: [] };
  page.element = id => {
    if (!elements.has(id)) {
      const handlers = {};
      elements.set(id, { id, innerHTML: '', textContent: '', open: false, addEventListener: (type, fn) => { (handlers[type] ??= []).push(fn); }, fire: (type, event = {}) => Promise.all((handlers[type] ?? []).map(fn => fn(event))),
        showModal() { this.open = true; }, close() { this.open = false; }, focus() { page.focused.push(`#${id}`); },
        querySelector: selector => (selector === '#merge-ref' ? (elements.get(id).innerHTML.includes('id="merge-ref"') ? { value: page.typed, focus: () => page.focused.push(selector) } : null) : { focus: () => page.focused.push(selector) }) });
    }
    return elements.get(id);
  };
  globalThis.document = { querySelector: selector => page.element(selector.replace(/^#/, '')) };
  return page;
}

test('the dialog previews the name typed, previews again with each choice, steps between conflicts, applies, and resolves a conflict straight away', async () => {
  const page = fakePage(), calls = [], merged = [], toasts = [];
  const preview = (choices, conflict) => ({ source: conflict ? { mode: 'conflict', stages: {} } : { mode: 'branch', ref: 'teammate', commit: 'c'.repeat(40), base: 'b'.repeat(40) }, fingerprint: 'f', counts: { local: 0, incoming: 1, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [],
    conflicts: ['nodes:root', 'nodes:a'].map(key => ({ key, kind: 'nodes', label: 'idea', local: null, incoming: null, ...(choices?.[key] ? { choice: choices[key] } : {}) })) });
  const api = async (route, body) => { calls.push([route, body]); return route.endsWith('/preview') ? preview(body.choices, body.conflict) : { map: { id: 'map-1' }, flagged: ['a'], conflictMode: body.source.mode === 'conflict' }; };
  const dialog = mergeDialog({ api, esc: String, toast: message => toasts.push(message), currentMap: () => ({ id: 'map-1', title: 'Notebook' }), onMerged: map => merged.push(map.id) });
  const click = dataset => page.element('merge-body').fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
  try {
    await page.element('merge-open').fire('click');
    assert.equal(page.element('merge-dialog').open, true); assert.match(page.element('merge-body').innerHTML, /id="merge-ref"/); assert.equal(calls.length, 0, 'nothing read before a name');
    page.typed = '   '; await click({ mergePreview: '' });
    assert.deepEqual([calls.length, page.focused.at(-1)], [0, '#merge-ref'], 'an empty name reads nothing');
    page.typed = ' teammate '; await click({ mergePreview: '' });
    assert.deepEqual(calls.at(-1), ['/maps/map-1/merge/preview', { ref: 'teammate', choices: {} }]); assert.match(page.element('merge-body').innerHTML, /Conflict 1 of 2/);
    await click({ mergeStep: '1' }); assert.match(page.element('merge-body').innerHTML, /Conflict 2 of 2/);
    await click({ mergeStep: '-1' }); assert.match(page.element('merge-body').innerHTML, /Conflict 1 of 2/);
    await click({ mergeChoose: 'incoming' });
    assert.deepEqual(calls.at(-1), ['/maps/map-1/merge/preview', { ref: 'teammate', choices: { 'nodes:root': 'incoming' } }], 'each choice previews again');
    assert.match(page.element('merge-body').innerHTML, /Conflict 2 of 2/, 'on to the next one left');
    await click({ mergeChoose: 'local' });
    await click({ mergeApply: '' });
    assert.deepEqual(calls.at(-1), ['/maps/map-1/merge/apply', { source: preview().source, choices: { 'nodes:root': 'incoming', 'nodes:a': 'local' }, expectedFingerprint: 'f' }]);
    assert.deepEqual([merged, toasts.at(-1), page.element('merge-dialog').open], [['map-1'], 'Merged. 1 idea is flagged for review.', false]);
    dialog.open({ mode: 'conflict', mapId: 'map-2', title: 'Broken' }); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/preview', { conflict: true, choices: {} }], 'a conflict is previewed at once');
    assert.match(page.element('merge-title').textContent, /Resolve the Git conflict in Broken/);
    await click({ mergeChoose: 'incoming' }); await click({ mergeChoose: 'incoming' }); await click({ mergeApply: '' });
    assert.match(toasts.at(-1), /^Merged\. 1 idea is flagged for review\. Review the map, then stage map\.json and its views in Git/);
  } finally { delete globalThis.document; }
});

test('a Git conflict that cannot be previewed offers Try again, never the name form; Recover opens it', async () => {
  const page = fakePage(), calls = [];
  let fail = true;
  const api = async (route, body) => { calls.push([route, body]); if (fail) throw new Error('Git lists no conflict for this map.'); return { source: { mode: 'conflict', stages: {} }, fingerprint: 'f', counts: { local: 0, incoming: 0, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [], conflicts: [] }; };
  const dialog = mergeDialog({ api, esc: String, toast: () => {}, currentMap: () => null, onMerged: () => {} });
  try {
    dialog.open({ mode: 'conflict', mapId: 'map-2', title: 'Broken' }); await new Promise(resolve => setImmediate(resolve));
    assert.equal(page.element('merge-status').textContent, 'Git lists no conflict for this map.');
    assert.doesNotMatch(page.element('merge-body').innerHTML, /merge-ref/); assert.match(page.element('merge-body').innerHTML, /data-merge-retry>Try again/);
    fail = false; await page.element('merge-body').fire('click', { target: { closest: () => ({ dataset: { mergeRetry: '' }, disabled: false }) } });
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/preview', { conflict: true, choices: {} }]); assert.match(page.element('merge-body').innerHTML, /No conflicts/);
    // Recover's button opens the merge for the map it shows.
    const opened = [], openRecover = recoverDialog({ api: async () => ({ versions: [] }), esc: String, openMap: () => {}, refresh: () => {}, resolveConflict: target => opened.push(target) });
    await openRecover({ id: 'map-3', title: 'Notes', problem: 'conflict-markers' });
    await page.element('recover-body').fire('click', { target: { closest: selector => (selector === '[data-recover-merge]' ? {} : null) } });
    assert.deepEqual([opened, page.element('recover-dialog').open], [[{ id: 'map-3', title: 'Notes' }], false]);
  } finally { delete globalThis.document; }
});

test('the version both sides last shared: a record either side keeps, never one earlier than Git\'s merge base', async () => {
  // The teammate merged main through Explore; main then merges the teammate from the commit they took in.
  let r = await repository();
  await r.explore('Sync'); r.commit('Sync explored');
  const synced = run(r.workspace, 'rev-parse', 'HEAD');
  r.checkout('teammate');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'main' });
  await apply(store, r.mapId, preview); r.commit('Took main in');
  await r.explore('Storage'); r.commit('Storage explored');
  r.checkout('main');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.equal(preview.source.base, synced, 'the commit the teammate took in'); assert.deepEqual(preview.conflicts, []);
  // A recorded commit older than Git's merge base is not used.
  r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('C1'); r.checkout('main');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await apply(store, r.mapId, preview); r.commit('Took C1 in');
  r.checkout('teammate'); await r.explore('Sync'); r.commit('C1b'); const later = run(r.workspace, 'rev-parse', 'HEAD'); r.checkout('main');
  run(r.workspace, 'merge', '-q', '-s', 'ours', '--no-edit', 'teammate'); // Git now records C1b as shared.
  r.checkout('teammate'); await r.act({ type: 'position', nodeId: r.rootId, x: 3, y: 4 }); r.commit('C2'); r.checkout('main');
  preview = await previewMerge(r.store(), r.mapId, { ref: 'teammate' });
  assert.equal(preview.source.base, later, 'Git\'s later merge base wins over the older record');
});
