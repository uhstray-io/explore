import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { previewMerge, applyMerge, settleMerged } from '../skills/explore/scripts/merge-flow.mjs';
import { mergeMaps } from '../skills/explore/scripts/merge.mjs';
import { isAncestor } from '../skills/explore/scripts/merge-sources.mjs';
import { validateMap, readProblem, isMergedEntry } from '../skills/explore/scripts/map-validation.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { mergeHtml, mergeDialog, nameFormHtml } from '../skills/explore/assets/merge-dialog.js';
import { recoverHtml, recoverDialog } from '../skills/explore/assets/recover-dialog.js';
import { versionLabel, reviewStepHtml } from '../skills/explore/assets/workspace-view.js';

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

test('a second merge from the same branch measures from the first, so nothing taken in before conflicts again or is added twice; Undo takes the record back', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage', { summary: 'Storage: found.', body: 'Findings.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); r.commit('Storage explored');
  r.checkout('main');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.equal(preview.source.baseFrom, 'split');
  await apply(store, r.mapId, preview);
  const first = await r.store().get(r.mapId);
  assert.deepEqual(first.merged.map(entry => entry.commit), [preview.source.commit], 'this side\'s own record of what it took in');
  r.commit('Merged the teammate\'s work');
  r.checkout('teammate'); await r.explore('Cache'); r.commit('Cache explored'); r.checkout('main');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.source.base, preview.source.baseFrom], [first.merged[0].commit, 'taken-in'], 'measured from the commit taken in');
  assert.deepEqual(preview.conflicts, [], 'an idea that came in with the first merge is no conflict');
  await apply(store, r.mapId, preview);
  const map = await r.store().get(r.mapId);
  assert.equal(map.nodes.find(node => node.title === 'Cache').summary, 'Cache: found.'); assert.equal(map.merged.length, 2); assert.equal(preview.bothWays, false, 'a one-way pull warns of nothing');
  const content = map.growth.batches.map(({ sequence, ...batch }) => JSON.stringify(batch));
  assert.equal(new Set(content).size, content.length, 'no growth batch twice'); assert.deepEqual(map.growth.batches.map(batch => batch.sequence), map.growth.batches.map((batch, i) => i + 1));
  // A third merge measures from the second commit taken in, the newest one the branch has.
  r.commit('Took the second in'); r.checkout('teammate'); await r.explore('Sync'); r.commit('Sync explored'); r.checkout('main');
  const third = await previewMerge(r.store(), r.mapId, { ref: 'teammate' });
  assert.equal(third.source.base, map.merged.at(-1).commit, 'the newest commit taken in');
  const { versions } = await r.store().versions.list(r.mapId), before = versions.find(entry => entry.revision === first.revision);
  const restored = await r.act({ type: 'restore-version', version: before.id });
  assert.deepEqual(restored.merged, first.merged, 'restoring a version brings back its record of what was taken in');
});

test('a Git conflict on map.json becomes a readable map with regenerated views; the index is left for the user', async () => {
  const r = await repository();
  const answer = async text => { const map = await r.store().get(r.mapId); return r.act({ type: 'answer', nodeId: r.rootId, questionId: map.nodes[0].questions[0].id, answer: text }); };
  r.checkout('teammate'); await r.explore('Storage'); await answer('The whole team.'); r.commit('there'); // Storage first: the answer queues the first idea.
  r.checkout('main'); await answer('Only the lead.'); await r.store().claim('agent', r.mapId); r.commit('here'); // Work running when this side committed.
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
  assert.equal(readProblem(map), null); assert.equal(map.nodes[0].questions[0].answer, 'The whole team.'); assert.equal('merged' in map, false, 'Git records this merge itself');
  assert.equal(map.jobs.some(job => job.status === 'running'), false, 'work committed as running is stopped, not waited for');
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
  assert.deepEqual(result.conflicts.map(conflict => [conflict.key, conflict.reason]), [['nodes:e', 'deleted on this side, and worked on below it on the other']], 'one conflict, at e, not at g');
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
  // The other way round, with nothing chosen yet: this side's work stands.
  assert.deepEqual(ids(mergeMaps(base, incoming, local).map), ['b', 'e', 'g', 'root']);
  // Ideas listed in any order: a grandchild before its parent is still part of the branch restored.
  const shuffled = version([idea('root'), idea('b'), idea('h', { parentId: 'g' }), idea('g', { parentId: 'e', summary: 'Explored there.' }), idea('e', { parentId: 'b' })]);
  assert.deepEqual(ids(mergeMaps(base, local, shuffled, { choices: { 'nodes:e': 'incoming' } }).map), ['b', 'e', 'g', 'h', 'root']);
  // A deletion the other side did not work below applies by itself.
  const plain = mergeMaps(version([idea('root'), idea('a'), idea('a1', { parentId: 'a' })]), version([idea('root')]), version([idea('root'), idea('a'), idea('a1', { parentId: 'a' })]));
  assert.deepEqual([plain.conflicts, ids(plain.map)], [[], ['root']]);
});

test('which ideas survive does not depend on the order they are listed in', () => {
  // A 1,000-idea chain; the incoming side deleted the middle one, so everything below it goes.
  const chain = () => [idea('root'), ...Array.from({ length: 999 }, (_, i) => idea(`c${i + 1}`, { parentId: i ? `c${i}` : 'root' }))];
  const without = nodes => nodes.filter(node => node.id !== 'c500');
  const survivors = order => ids(mergeMaps(version(order(chain())), version(order(chain())), version(order(without(chain())))).map);
  const parentFirst = survivors(nodes => nodes), childrenFirst = survivors(nodes => nodes.reverse());
  assert.deepEqual(childrenFirst, parentFirst);
  assert.deepEqual(parentFirst, ['root', ...Array.from({ length: 499 }, (_, i) => `c${i + 1}`)].sort());
  // An idea with no parent survives while another idea whose parent was deleted goes.
  const loose = idea('loose', { parentId: null }), base = version([idea('root'), idea('a'), idea('a1', { parentId: 'a' }), loose]);
  assert.deepEqual(ids(mergeMaps(base, structuredClone(base), version([idea('root'), idea('a1', { parentId: 'a' }), structuredClone(loose)])).map), ['loose', 'root']);
});

test('a request or discussion on an idea the other side deleted asks; links and folds follow their ideas; a note is kept; history is one timeline', () => {
  const base = version([idea('root'), idea('a'), idea('b')], { history: [{ at: '2026-01-01', type: 'created', nodeId: 'root' }] });
  const local = version([idea('root'), idea('b')], { history: [...base.history, { at: '2026-01-03', type: 'deleted', nodeId: 'a' }], view: { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } } });
  const incoming = version([idea('root'), idea('a'), idea('b')], { history: [...base.history, { at: '2026-01-02', type: 'suggested', nodeId: 'b' }],
    discussions: { version: 1, threads: [{ id: 'thread-1', nodeId: 'a', status: 'open', messages: [{ id: 'message-1', at: 'x', text: 'Hi.' }] }] }, assignments: { version: 1, items: [{ id: 'assignment-1', nodeId: 'a', to: 'Ana', status: 'requested', events: [] }] } });
  incoming.edges.push({ from: 'b', to: 'a', type: 'supports' });
  let result = mergeMaps(base, local, incoming);
  assert.deepEqual(result.conflicts.map(conflict => [conflict.key, conflict.reason]), [['nodes:a', 'deleted on this side, and worked on below it on the other']], 'a request or a discussion there is work there: never dropped silently');
  const only = (name, list) => ({ ...structuredClone(incoming), assignments: undefined, discussions: undefined, [name]: structuredClone(incoming[name]) });
  for (const name of ['assignments', 'discussions']) assert.deepEqual(mergeMaps(base, local, only(name)).conflicts.map(conflict => conflict.key), ['nodes:a'], `${name} on its own`);
  const request = structuredClone(incoming.assignments), asked = { ...structuredClone(base), assignments: request };
  const untouched = mergeMaps(asked, version([idea('root'), idea('b')]), { ...structuredClone(asked) });
  assert.deepEqual([untouched.conflicts, untouched.map.assignments.items], [[], []], 'a request the other side did not touch goes with the idea, with no question');
  const kept = mergeMaps(base, local, incoming, { choices: { 'nodes:a': 'incoming' } }).map;
  assert.deepEqual([ids(kept), kept.discussions.threads.length, kept.assignments.items.length], [['a', 'b', 'root'], 1, 1]);
  result = mergeMaps(base, local, incoming, { choices: { 'nodes:a': 'local' } });
  assert.deepEqual(result.dropped.map(edge => `${edge.from} ${edge.type} ${edge.to}`), ['b supports a'], 'a link to an idea that did not survive is dropped and listed');
  assert.deepEqual([result.map.discussions.threads, result.map.assignments.items], [[], []], 'nothing left pointing at it'); assert.deepEqual(broken(result.map), []);
  assert.deepEqual(result.map.view.positions, { b: { x: 2, y: 2 } }, 'no position for an idea that went');
  assert.deepEqual(result.map.history.map(event => event.type), ['created', 'suggested', 'deleted'], 'every event once, in time order');
  // A link and a fold are not work on an idea: its deletion stands, and they go with it.
  const folded = version([idea('root'), idea('a'), idea('a1', { parentId: 'a' }), idea('b')], { view: { positions: {}, collapsed: ['a'] } }); folded.edges.push({ from: 'b', to: 'a', type: 'supports' });
  const plain = mergeMaps(version([idea('root'), idea('a'), idea('a1', { parentId: 'a' }), idea('b')]), version([idea('root'), idea('b')]), folded);
  assert.deepEqual([plain.conflicts, ids(plain.map), 'collapsed' in plain.map.view], [[], ['b', 'root'], false]);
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
  for (const field of ['title', 'originalIdea', 'objective', 'projectBrief', 'library']) {
    const one = { ...structuredClone(base), [field]: field === 'projectBrief' ? { statements: [{ id: 's', text: 'One.' }] } : field === 'library' ? { pinned: true } : 'One' };
    const two = { ...structuredClone(base), [field]: field === 'projectBrief' ? { statements: [{ id: 's', text: 'Two.' }] } : field === 'library' ? { archived: true } : 'Two' };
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
  assert.match(mergeHtml(preview, { esc, index: 0 }), /data-merge-step="-1" disabled>Previous[\s\S]*data-merge-step="1">Next/); assert.match(mergeHtml(preview, { esc, index: 4 }), /data-merge-step="-1">Previous[\s\S]*data-merge-step="1" disabled>Next/);
  assert.match(mergeHtml({ ...preview, conflicts: [{ key: 'inbox:t', kind: 'inbox', label: 'thought', local: { id: 't', '<odd>': 1 }, incoming: { id: 't', '<odd>': 2 } }] }, { esc }), /<dt>&lt;odd&gt;<\/dt>/, 'a field name is literal text');
  const based = (base, baseFrom) => mergeHtml({ ...preview, conflicts: [], source: { base, baseFrom } }, { esc });
  assert.match(based('a'.repeat(40), 'taken-in'), /^<p class="form-note" id="merge-base">Compared with <code>aaaaaaa<\/code>, the version of this branch you last took in\.<\/p>/);
  assert.match(based('b'.repeat(40), 'split'), /Compared with <code>bbbbbbb<\/code>, where the branches split\./); assert.match(based('c'.repeat(40), 'git'), /Compared with the version Git found where the branches split\./);
  assert.match(nameFormHtml({ esc, ref: 'a<b' }), /value="a&lt;b"[\s\S]*a one-way pull[\s\S]*<code>git merge<\/code>, then <strong>Resolve the Git conflict<\/strong>[^<]*: used both ways, this merge can bring back something one of you removed\. Only ideas are always asked about\./);
  assert.match(based('<i>&abcd', 'split'), /<code>&lt;i&gt;&amp;abc<\/code>/, 'the base is literal text');
  const warned = (mode, bothWays) => mergeHtml({ ...preview, conflicts: [], bothWays, source: { mode, base: 'a'.repeat(40), baseFrom: 'split' } }, { esc });
  assert.match(warned('branch', true), /where the branches split\.<\/p><p class="state-note warning" role="note">This branch has also taken in your work, so something you removed may come back\. Use <code>git merge<\/code> and <strong>Resolve the Git conflict<\/strong> to share both ways\.<\/p>/);
  assert.match(warned('conflict', true), /may come back\.<\/p>/); assert.doesNotMatch(warned('conflict', true), /Use <code>git merge/, 'already a Git merge'); assert.doesNotMatch(warned('branch', false), /taken in your work/);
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
    assert.deepEqual(calls.at(-1), ['/maps/map-1/merge/preview', { ref: 'teammate', choices: { 'nodes:root': 'incoming' }, pinned: { source: preview().source, fingerprint: 'f' } }], 'each choice previews again, against what the first preview read');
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

test('only this side\'s own record of what it took in picks the base: never the incoming map\'s, and never one earlier than Git\'s merge base', async () => {
  // The incoming map names this side's HEAD as taken in: ignored, so this side's work is never thrown away.
  let r = await repository();
  await r.explore('Sync'); r.commit('Sync explored');
  const head = run(r.workspace, 'rev-parse', 'HEAD'), split = run(r.workspace, 'merge-base', 'HEAD', 'teammate');
  r.checkout('teammate');
  const file = path.join(r.folder, 'map.json'), theirs = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...theirs, merged: [{ commit: head, at: '2026-01-01T00:00:00.000Z' }] }, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'Claims to have taken main in');
  r.checkout('main');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.source.base, preview.source.baseFrom], [split, 'split']);
  await apply(store, r.mapId, preview);
  assert.equal((await r.store().get(r.mapId)).nodes.find(node => node.title === 'Sync').summary, 'Sync: found.', 'this side\'s explored idea stays');
  // A recorded commit older than Git's merge base is not used.
  r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('C1'); r.checkout('main');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await apply(store, r.mapId, preview); r.commit('Took C1 in');
  r.checkout('teammate'); await r.explore('Sync'); r.commit('C1b'); const later = run(r.workspace, 'rev-parse', 'HEAD'); r.checkout('main');
  run(r.workspace, 'merge', '-q', '-s', 'ours', '--no-edit', 'teammate'); // Git now records C1b as shared.
  r.checkout('teammate'); await r.act({ type: 'position', nodeId: r.rootId, x: 3, y: 4 }); r.commit('C2'); r.checkout('main');
  preview = await previewMerge(r.store(), r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.source.base, preview.source.baseFrom], [later, 'split'], 'Git\'s later merge base wins over the older record');
  // A malformed record is reported and ignored; the map still opens and merges.
  const mine = JSON.parse(await readFile(path.join(r.folder, 'map.json'), 'utf8'));
  mine.merged = [null, { commit: '--output=x', at: 'x' }, ...mine.merged];
  assert.ok(validateMap(mine).errors.some(error => error.at === 'merged')); assert.equal(readProblem(mine), null);
  await writeFile(path.join(r.folder, 'map.json'), JSON.stringify(mine, null, 2) + '\n');
  assert.equal((await previewMerge(r.store(), r.mapId, { ref: 'teammate' })).source.base, later);
  // Git is asked about ancestry only with object IDs: a name, even one Git knows, is never passed.
  const tip = run(r.workspace, 'rev-parse', 'HEAD');
  assert.deepEqual([await isAncestor(r.workspace, later, tip), await isAncestor(r.workspace, 'HEAD', tip), await isAncestor(r.workspace, later, 'HEAD')], [true, false, false]);
});

test('three people: taking in Bob, then Carol, then Bob again measures from Bob\'s commit, so a deletion he made applies', async () => {
  const r = await repository();
  run(r.workspace, 'branch', 'carol');
  r.checkout('teammate'); await r.explore('Storage', { summary: 'Storage: found.', body: 'Findings.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); r.commit('B1');
  const bob1 = run(r.workspace, 'rev-parse', 'HEAD');
  r.checkout('carol'); await r.explore('Sync'); r.commit('C1');
  r.checkout('main');
  for (const ref of ['teammate', 'carol']) { const store = r.store(); await apply(store, r.mapId, await previewMerge(store, r.mapId, { ref })); r.commit(`Took ${ref} in`); }
  // Bob removes Cache by hand.
  r.checkout('teammate');
  const file = path.join(r.folder, 'map.json'), bob = JSON.parse(await readFile(file, 'utf8')), cache = bob.nodes.find(node => node.title === 'Cache').id;
  bob.nodes = bob.nodes.filter(node => node.id !== cache); bob.edges = bob.edges.filter(edge => edge.from !== cache && edge.to !== cache); delete bob.view?.positions?.[cache];
  await writeFile(file, JSON.stringify(bob, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'B2: no Cache');
  r.checkout('main');
  const store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.source.base, preview.source.baseFrom, preview.conflicts], [bob1, 'taken-in', []], 'Carol\'s commit is not in Bob\'s history, so Bob\'s is the newest that is');
  await apply(store, r.mapId, preview);
  const map = await r.store().get(r.mapId);
  assert.equal(map.nodes.some(node => node.title === 'Cache'), false, 'the deletion applies, never silently undone');
  assert.equal(map.nodes.find(node => node.title === 'Sync').summary, 'Sync: found.', 'Carol\'s work stays');
});

test('after an Explore merge, a Git merge that stops on the map is compared with the commit taken in, and a branch merge never reads an unreadable file', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage', { summary: 'Storage: found.', body: 'Findings.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); r.commit('T1');
  const taken = run(r.workspace, 'rev-parse', 'HEAD');
  r.checkout('main');
  let store = r.store(); await apply(store, r.mapId, await previewMerge(store, r.mapId, { ref: 'teammate' })); r.commit('Took T1 in');
  r.checkout('teammate'); await r.explore('Cache'); r.commit('T2');
  r.checkout('main'); await r.explore('Sync'); r.commit('Sync here');
  assert.ok(tryRun(r.workspace, 'merge', '-q', '--no-edit', 'teammate') instanceof Error, 'Git stops on the map');
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'teammate' }), error => error.status === 409 && /cannot be read right now/.test(error.message), 'a branch merge waits for the conflict to be resolved');
  store = r.store();
  const preview = await previewMerge(store, r.mapId, { conflict: true });
  assert.deepEqual([preview.source.base, preview.source.baseFrom, preview.conflicts], [taken, 'taken-in', []], 'no conflict on what came in with the first merge');
  await apply(store, r.mapId, preview);
  const map = await r.store().get(r.mapId), title = text => map.nodes.find(node => node.title === text);
  assert.deepEqual([title('Cache').summary, title('Sync').summary], ['Cache: found.', 'Sync: found.']);
});

test('the preview pins what it read: a later preview or the apply that finds anything else is refused', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main');
  const store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' }), pinned = { source: preview.source, fingerprint: preview.fingerprint };
  assert.equal((await previewMerge(store, r.mapId, { ref: 'teammate', pinned })).fingerprint, preview.fingerprint, 'the same versions: fine');
  await r.act({ type: 'position', nodeId: r.rootId, x: 1, y: 2 });
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'teammate', pinned }), error => error.status === 409 && /This map changed since the merge preview/.test(error.message));
  r.commit('moved here');
  const again = await previewMerge(r.store(), r.mapId, { ref: 'teammate' });
  r.checkout('teammate'); await r.explore('Sync'); r.commit('moved there'); r.checkout('main');
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'teammate', pinned: { source: again.source, fingerprint: again.fingerprint } }), error => error.status === 409 && /What you are merging from changed/.test(error.message));
});

test('the dialog drops an answer that arrives late, starts over when what it read changed, and focuses Try again after a failed conflict preview', async () => {
  const page = fakePage(), calls = [], pending = [];
  const answer = (choices = {}) => ({ source: { mode: 'branch', ref: 'teammate', commit: 'c'.repeat(40), split: 'b'.repeat(40), base: 'b'.repeat(40), baseFrom: 'split' }, fingerprint: 'f', counts: { local: 0, incoming: 0, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [],
    conflicts: ['nodes:root', 'nodes:a', 'nodes:b'].map(key => ({ key, kind: 'nodes', label: 'idea', local: null, incoming: null, ...(choices[key] ? { choice: choices[key] } : {}) })) });
  const api = (route, body) => { calls.push([route, body]); const n = calls.length; return new Promise((resolve, reject) => pending.push({ resolve: () => resolve({ ...answer(body.choices), counts: { local: 0, incoming: n, both: 0 }, fingerprint: `f${n}` }), reject })); };
  mergeDialog({ api, esc: String, toast: () => {}, currentMap: () => ({ id: 'map-1', title: 'Notebook' }), onMerged: () => {} });
  const click = dataset => page.element('merge-body').fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
  try {
    await page.element('merge-open').fire('click');
    const first = click({ mergePreview: '' }); pending.shift().resolve(); await first;
    const one = click({ mergeChoose: 'incoming' }), two = click({ mergeChoose: 'local' });
    const [early, late] = pending.splice(0); late.resolve(); await two; early.resolve(); await one;
    assert.deepEqual(calls.slice(1).map(([, body]) => body.choices), [{ 'nodes:root': 'incoming' }, { 'nodes:root': 'local' }]);
    assert.match(page.element('merge-body').innerHTML, /^[\s\S]*3 changes from the incoming side[\s\S]*Conflict 2 of 3/, 'the newest answer stands; the late one is dropped');
    assert.deepEqual(calls.slice(1).map(([, body]) => body.pinned.fingerprint), ['f1', 'f1'], 'every later preview carries what the first one read');
    const third = click({ mergeChoose: 'local' });
    assert.equal(calls.at(-1)[1].pinned.fingerprint, 'f1', 'after answers came back, the pin is still from the first preview');
    pending.shift().reject(new Error('What you are merging from changed since the preview. Preview the merge again.')); await third;
    assert.equal(page.element('merge-status').textContent, 'What you are merging from changed since the preview. Preview the merge again.');
    assert.match(page.element('merge-body').innerHTML, /id="merge-ref"[^>]*value="teammate"/, 'start over with the name kept'); assert.equal(page.focused.at(-1), '#merge-ref');
    const restart = click({ mergePreview: '' }); pending.shift().resolve(); await restart;
    assert.equal('pinned' in calls.at(-1)[1], false, 'a fresh preview pins afresh');
    // In a Git conflict, a refusal clears the pin too, so Try again pins afresh. A page of its own: one dialog per page.
    const there = fakePage(), clickThere = dataset => there.element('merge-body').fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
    const conflicted = mergeDialog({ api, esc: String, toast: () => {}, currentMap: () => null, onMerged: () => {} });
    conflicted.open({ mode: 'conflict', mapId: 'map-2', title: 'Broken' }); pending.shift().resolve(); await new Promise(resolve => setImmediate(resolve));
    const choose = clickThere({ mergeChoose: 'incoming' }); pending.shift().reject(new Error('This map changed since the merge preview.')); await choose;
    assert.equal(there.focused.at(-1), '[data-merge-retry]', 'Try again, not Close');
    const retry = clickThere({ mergeRetry: '' }); pending.shift().resolve(); await retry;
    assert.deepEqual([calls.at(-1)[1].conflict, 'pinned' in calls.at(-1)[1], pending.length], [true, false, 0]);
    // A Git conflict that cannot be previewed at all: focus on Try again.
    const last = fakePage();
    const failing = mergeDialog({ api: async () => { throw new Error('Git lists no conflict.'); }, esc: String, toast: () => {}, currentMap: () => null, onMerged: () => {} });
    failing.open({ mode: 'conflict', mapId: 'map-2', title: 'Broken' }); await new Promise(resolve => setImmediate(resolve));
    assert.equal(last.focused.at(-1), '[data-merge-retry]');
  } finally { delete globalThis.document; }
});

test('a finding the merge flagged says a merge from Git brought the change in', () => {
  const map = { nodes: [{ id: 'a', title: 'Storage', stale: true, reviewState: 'unreviewed', questions: [], reviewCauses: [{ sourceId: 'b', kind: 'merged', at: '2026-11-28T10:00:00.000Z' }] }, { id: 'b', title: 'Sync <x>', questions: [] }], history: [] };
  assert.match(reviewStepHtml({ map, nodeId: 'a', index: 0, total: 1, esc }), /Sync &lt;x&gt;<\/button> changed on another branch, and a merge from Git brought the change in on/);
});

test('this side keeps one entry per commit taken in, and only the last 20', async () => {
  const r = await repository();
  const file = path.join(r.folder, 'map.json'), mine = JSON.parse(await readFile(file, 'utf8'));
  mine.merged = Array.from({ length: 20 }, (_, i) => ({ commit: (i + 1).toString(16).padStart(40, 'a'), at: '2026-01-01T00:00:00.000Z' }));
  await writeFile(file, JSON.stringify(mine, null, 2) + '\n'); r.commit('An old record');
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there'); r.checkout('main');
  let store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await apply(store, r.mapId, preview);
  let map = await r.store().get(r.mapId);
  assert.deepEqual([map.merged.length, map.merged.at(-1).commit, map.merged[0].commit], [20, preview.source.commit, (2).toString(16).padStart(40, 'a')], 'the oldest goes');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' }); await apply(store, r.mapId, preview);
  map = await r.store().get(r.mapId);
  assert.equal(map.merged.filter(entry => entry.commit === preview.source.commit).length, 1, 'taking in the same commit again keeps one entry');
});

test('an idea this side once had and removed, which the other side still has, is asked about rather than brought back', () => {
  // This side added x, the teammate took it in, this side removed x; now this side merges the teammate again.
  const base = version([idea('root'), idea('a')]);
  const local = version([idea('root'), idea('a')], { growth: { version: 1, batches: [{ sequence: 1, at: '1', nodeIds: ['x'], edges: [] }] } });
  const incoming = version([idea('root'), idea('a'), idea('x', { parentId: 'a' })]);
  const result = mergeMaps(base, local, incoming);
  assert.deepEqual(result.conflicts.map(conflict => [conflict.key, conflict.reason]), [['nodes:x', 'deleted on this side, and worked on below it on the other']]);
  assert.deepEqual(ids(result.map), ['a', 'root'], 'unchosen: this side\'s removal stands');
  assert.deepEqual(ids(mergeMaps(base, local, incoming, { choices: { 'nodes:x': 'incoming' } }).map), ['a', 'root', 'x']);
  assert.deepEqual(mergeMaps(base, version([idea('root'), idea('a')]), incoming).conflicts, [], 'an idea this side never had is simply new');
  const remembered = version([idea('root'), idea('a')], { history: [{ at: '1', type: 'suggested', nodeId: 'x' }] });
  assert.deepEqual(mergeMaps(base, remembered, incoming).conflicts.map(conflict => conflict.key), ['nodes:x'], 'its history alone shows it once had it');
});

test('when the branch has also taken in this side\'s work, the preview warns that a removed record may come back; the incoming record never picks the base', async () => {
  const r = await repository();
  await r.act({ type: 'glossary-add', term: 'Depot', definition: 'Where notes wait.' }); r.commit('A1: a term');
  r.checkout('teammate'); await r.explore('Storage'); r.commit('B1');
  r.checkout('main');
  let store = r.store(); await apply(store, r.mapId, await previewMerge(store, r.mapId, { ref: 'teammate' })); r.commit('A2: took B1 in');
  const a2 = run(r.workspace, 'rev-parse', 'HEAD');
  r.checkout('teammate');
  store = r.store(); let preview = await previewMerge(store, r.mapId, { ref: 'main' });
  assert.equal(preview.bothWays, true, 'main has taken in this branch\'s B1 since the split');
  await apply(store, r.mapId, preview); r.commit('B2: took A2 in');
  const term = (await r.store().get(r.mapId)).glossary.find(entry => entry.term === 'Depot');
  await r.act({ type: 'glossary-remove', termId: term.id }); r.commit('B3: no Depot');
  r.checkout('main');
  store = r.store(); preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.bothWays, preview.source.baseFrom, preview.conflicts], [true, 'taken-in', []], 'warned, and the base is still this side\'s own B1, not the A2 the teammate recorded');
  assert.notEqual(preview.source.base, a2);
  await apply(store, r.mapId, preview);
  assert.ok((await r.store().get(r.mapId)).glossary.some(entry => entry.term === 'Depot'), 'the documented limit: a removed term comes back, after a warning');
});

test('no warning when what the branch took in is already in the version compared with, or its record is malformed', async () => {
  const r = await repository();
  const split = run(r.workspace, 'rev-parse', 'HEAD');
  r.checkout('teammate');
  let store = r.store(); await apply(store, r.mapId, await previewMerge(store, r.mapId, { ref: 'main' })); // Takes in main at the split: nothing new.
  await r.explore('Storage'); r.commit('B1');
  r.checkout('main'); await r.explore('Sync'); r.commit('A1');
  const head = run(r.workspace, 'rev-parse', 'HEAD');
  assert.deepEqual((await previewMerge(r.store(), r.mapId, { ref: 'teammate' })).bothWays, false, 'the split itself is in the base');
  // Entries that fail validation are ignored, however they name this side's history.
  r.checkout('teammate');
  const file = path.join(r.folder, 'map.json'), theirs = JSON.parse(await readFile(file, 'utf8'));
  theirs.merged = [{ commit: head }, { commit: 'HEAD', at: 'x' }, { commit: `${head}`, at: 7 }, ...theirs.merged];
  await writeFile(file, JSON.stringify(theirs, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'Malformed record');
  r.checkout('main');
  const preview = await previewMerge(r.store(), r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.bothWays, preview.source.base], [false, split]);
});

test('an entry without its time is not carried forward, so its problem goes', async () => {
  const r = await repository();
  const file = path.join(r.folder, 'map.json'), mine = JSON.parse(await readFile(file, 'utf8'));
  mine.merged = [{ commit: 'a'.repeat(40) }];
  await writeFile(file, JSON.stringify(mine, null, 2) + '\n'); r.commit('An entry with no time');
  assert.ok(validateMap(mine).errors.some(error => error.at === 'merged'));
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there'); r.checkout('main');
  const store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await apply(store, r.mapId, preview);
  const map = await r.store().get(r.mapId);
  assert.deepEqual(map.merged.map(entry => entry.commit), [preview.source.commit]); assert.equal(validateMap(map).errors.some(error => error.at === 'merged'), false);
});

test('a folder whose branch has no commit yet is refused by name', async () => {
  const r = await repository();
  run(r.workspace, 'checkout', '-q', '--orphan', 'fresh');
  await assert.rejects(previewMerge(r.store(), r.mapId, { ref: 'main' }), error => error.status === 409 && /This folder has no commit yet, so there is nothing to merge into\./.test(error.message));
});

test('a validation problem is keyed by the IDs of the records it is in, never by their places', () => {
  const map = version([idea('root'), idea('n-2', { title: 5, questions: [{ id: 'q-1', text: 7 }] })]);
  map.edges.push({ from: 'root', to: 'gone', type: 'supports' });
  const byAt = Object.fromEntries(validateMap(map).errors.map(error => [error.at, error.key]));
  assert.equal(byAt['nodes[1].title'], 'invalid-field nodes:n-2.title');
  assert.equal(byAt['nodes[1].questions[0].text'], 'invalid-field nodes:n-2.questions:q-1.text');
  assert.equal(byAt['edges[1].to'], 'missing-node edges:root supports gone.to');
  const moved = structuredClone(map); moved.nodes.reverse();
  assert.deepEqual(validateMap(moved).errors.map(error => error.key).sort(), validateMap(map).errors.map(error => error.key).sort(), 'the same problems, wherever the records sit');
});

test('an apply refused because something changed starts over, as a refused preview does; another refusal keeps the view', async () => {
  const page = fakePage(), button = { dataset: { mergeApply: '' }, disabled: false };
  let refusal = { message: 'What you are merging from changed since the preview. Preview the merge again.', code: 'changed' };
  const answer = { source: { mode: 'branch', ref: 'teammate', commit: 'c'.repeat(40), split: 'b'.repeat(40), base: 'b'.repeat(40), baseFrom: 'split' }, fingerprint: 'f', bothWays: false, counts: { local: 0, incoming: 1, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [], conflicts: [] };
  const api = async route => { if (route.endsWith('/apply')) throw Object.assign(new Error(refusal.message), { code: refusal.code }); return answer; };
  mergeDialog({ api, esc, toast: () => {}, currentMap: () => ({ id: 'map-1', title: 'Notebook' }), onMerged: () => {} });
  const click = target => page.element('merge-body').fire('click', { target: { closest: () => target } });
  try {
    await page.element('merge-open').fire('click');
    await click({ dataset: { mergePreview: '' }, disabled: false });
    await click(button);
    assert.equal(page.element('merge-status').textContent, refusal.message);
    assert.match(page.element('merge-body').innerHTML, /id="merge-ref"[^>]*value="teammate"/); assert.doesNotMatch(page.element('merge-body').innerHTML, /data-merge-apply/);
    assert.equal(page.focused.at(-1), '#merge-ref');
    await click({ dataset: { mergePreview: '' }, disabled: false });
    refusal = { message: 'The merged map would not be valid, so nothing was saved.', code: 'invalid' };
    await click(button);
    assert.match(page.element('merge-body').innerHTML, /data-merge-apply/, 'the view stays'); assert.equal(button.disabled, false);
  } finally { delete globalThis.document; }
});

test('no warning when the branch took in a third person\'s work that this side does not have', async () => {
  // Bob takes in Carol's work; this side never had Carol's commit, so nothing of its own can come back.
  const r = await repository();
  run(r.workspace, 'branch', 'carol');
  r.checkout('carol'); await r.explore('Sync'); r.commit('C1');
  const carol = run(r.workspace, 'rev-parse', 'HEAD');
  r.checkout('teammate');
  let store = r.store(); await apply(store, r.mapId, await previewMerge(store, r.mapId, { ref: 'carol' })); r.commit('B1: took Carol in');
  assert.deepEqual((await r.store().get(r.mapId)).merged.map(entry => entry.commit), [carol]);
  r.checkout('main'); await r.act({ type: 'position', nodeId: r.rootId, x: 5, y: 5 }); r.commit('A1');
  store = r.store();
  const preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual([preview.bothWays, preview.source.head], [false, run(r.workspace, 'rev-parse', 'HEAD')], 'Carol\'s commit is not in this side\'s history');
});

test('a merged entry needs a full object ID and its time, and a record holds at most 20', () => {
  const at = '2026-01-01T00:00:00.000Z';
  assert.deepEqual([isMergedEntry({ commit: 'a'.repeat(40), at }), isMergedEntry({ commit: 'b'.repeat(64), at })], [true, true], 'SHA-1 and SHA-256');
  for (const commit of ['abc1234', 'a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), `${'a'.repeat(40)}\n`]) assert.equal(isMergedEntry({ commit, at }), false, JSON.stringify(commit));
  const entries = count => Array.from({ length: count }, (_, i) => ({ commit: (i + 1).toString(16).padStart(40, '0'), at }));
  const problems = count => validateMap(version([idea('root')], { merged: entries(count) })).errors.filter(error => error.at === 'merged');
  assert.deepEqual([problems(20).length, problems(21).length], [0, 1], 'more than 20 is reported');
});
