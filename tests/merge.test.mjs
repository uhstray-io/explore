import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { previewMerge, applyMerge, settleMerged } from '../skills/explore/scripts/merge-flow.mjs';
import { mergeMaps } from '../skills/explore/scripts/merge.mjs';
import { validateMap, readProblem, isMergedEntry } from '../skills/explore/scripts/map-validation.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { mergeHtml, mergeDialog } from '../skills/explore/assets/merge-dialog.js';
import { recoverHtml, recoverDialog } from '../skills/explore/assets/recover-dialog.js';
import { versionLabel, reviewStepHtml } from '../skills/explore/assets/workspace-view.js';
import { testRoot } from './helpers/temp.mjs';
import { browserToken } from './helpers/browser.mjs';

// Resolving a Git conflict on one map (H4, #33), in real repositories under .test-output; never ideas/.
// The fixtures use Git write commands to build history and to start the merge; Explore itself only ever reads.
const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryRun = (cwd, ...args) => { try { return run(cwd, ...args); } catch (error) { return error; } };
const state = cwd => ({ head: run(cwd, 'rev-parse', 'HEAD'), refs: run(cwd, 'for-each-ref', '--format=%(refname) %(objectname)'), index: run(cwd, 'ls-files', '-s', '--', '.'), stash: run(cwd, 'stash', 'list') });
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));

// A repository with one map: the first idea explored with two directions, committed on main, and a branch from there.
async function repository() {
  const root = testRoot; await mkdir(root, { recursive: true });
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
  // `git merge teammate` on main, which stops on map.json: both sides saved the map.
  const conflict = async () => {
    assert.ok(tryRun(workspace, 'merge', '-q', '--no-edit', 'teammate') instanceof Error, 'Git stops with a conflict');
    assert.match(await readFile(path.join(workspace, 'ideas', map.id, 'map.json'), 'utf8'), /^<<<<<<< /m, 'on map.json');
    fresh();
  };
  return { workspace, folder: path.join(workspace, 'ideas', map.id), mapId: map.id, rootId: map.rootId, act, explore, commit, checkout, conflict, store: () => fresh() };
}
const apply = (store, mapId, preview, choices = {}) => applyMerge(store, mapId, { source: preview.source, choices, expectedFingerprint: preview.fingerprint });
const resolve = r => previewMerge(r.store(), r.mapId, { conflict: true });

test('edits to different ideas merge without a question, the result validates, and Git is left exactly as it was', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('Storage explored');
  r.checkout('main'); await r.explore('Sync'); r.commit('Sync explored');
  const local = JSON.parse(run(r.workspace, 'show', 'HEAD:./ideas/' + r.mapId + '/map.json'));
  await r.conflict();
  const before = state(r.workspace), store = r.store();
  const preview = await previewMerge(store, r.mapId, { conflict: true });
  assert.deepEqual(preview.conflicts, []); assert.equal(preview.source.mode, 'conflict'); assert.match(preview.source.stages.base, /^[0-9a-f]{40}$/); assert.deepEqual(preview.problems, []);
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
    await r.conflict();
    const store = r.store(), preview = await previewMerge(store, r.mapId, { conflict: true });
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
  const sources = ['main~1', 'teammate', 'main'].map(rev => JSON.parse(run(r.folder, 'show', `${rev}:./map.json`)));
  await r.conflict();
  const store = r.store(), preview = await previewMerge(store, r.mapId, { conflict: true });
  await apply(store, r.mapId, preview);
  const texts = node => JSON.stringify([node.title, node.prompt, node.summary, node.body, node.questions, node.sources]);
  for (const node of (await r.store().get(r.mapId)).nodes) assert.ok(sources.some(version => version.nodes.some(other => other.id === node.id && texts(other) === texts(node))), node.title);
});

test('only a Git conflict is merged: a branch name, a map with no conflict, a missing map and an unreadable version are refused', async () => {
  const r = await repository(), store = r.store();
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'teammate' }), error => error.status === 400 && error.code === 'bad-request', 'Merge from a branch is gone');
  await assert.rejects(previewMerge(store, r.mapId, { conflict: true }), error => error.status === 409 && error.code === 'no-conflict' && /Git lists no conflict/.test(error.message));
  await assert.rejects(previewMerge(store, 'map-0000ffff', { conflict: true }), error => error.status === 404 && /Map not found/.test(error.message), 'never "Git is not installed"');
  // A version Git has, but whose map.json cannot be read, is refused by name.
  r.checkout('teammate'); await writeFile(path.join(r.folder, 'map.json'), '{ not json'); run(r.workspace, 'commit', '-q', '-am', 'Broken');
  r.checkout('main'); await r.explore('Sync'); r.commit('here');
  await r.conflict();
  await assert.rejects(resolve(r), /The incoming side's copy of this map cannot be read/);
});

test('a change to the working file or different stages after the preview makes apply fail with 409, and nothing is written', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main'); await r.explore('Sync'); r.commit('here');
  await r.conflict();
  const preview = await resolve(r), file = path.join(r.folder, 'map.json');
  await assert.rejects(applyMerge(r.store(), r.mapId, { source: { ...preview.source, stages: { ...preview.source.stages, base: preview.source.stages.local } }, choices: {}, expectedFingerprint: preview.fingerprint }), error => error.status === 409 && /changed since the preview/.test(error.message), 'never a base Explore did not read');
  await writeFile(file, `${await readFile(file, 'utf8')}\n`);
  const bytes = await readFile(file);
  await assert.rejects(apply(r.store(), r.mapId, preview), error => error.status === 409 && /changed since the merge preview/.test(error.message));
  assert.deepEqual(await readFile(file), bytes);
});

test('a Git conflict on map.json becomes a readable map with regenerated views; the index is left for the user', async () => {
  const r = await repository();
  const answer = async text => { const map = await r.store().get(r.mapId); return r.act({ type: 'answer', nodeId: r.rootId, questionId: map.nodes[0].questions[0].id, answer: text }); };
  r.checkout('teammate'); await r.explore('Storage'); await answer('The whole team.'); r.commit('there'); // Storage first: the answer queues the first idea.
  r.checkout('main'); await answer('Only the lead.'); await r.store().claim('agent', r.mapId); r.commit('here'); // Work running when this side committed.
  await r.conflict();
  await assert.rejects(r.store().get(r.mapId), error => error.status === 409, 'unreadable while the markers are there');
  const before = state(r.workspace), store = r.store();
  const preview = await previewMerge(store, r.mapId, { conflict: true });
  assert.equal(preview.source.mode, 'conflict'); assert.deepEqual(preview.conflicts.map(conflict => conflict.key), [`nodes:${r.rootId}`]);
  await assert.rejects(applyMerge(store, r.mapId, { source: { ...preview.source, stages: { ...preview.source.stages, incoming: preview.source.stages.base } }, choices: { [`nodes:${r.rootId}`]: 'incoming' }, expectedFingerprint: preview.fingerprint }), /changed since the preview/, 'the stages Git lists, not the ones sent');
  await apply(store, r.mapId, preview, { [`nodes:${r.rootId}`]: 'incoming' });
  const map = await r.store().get(r.mapId);
  assert.equal(readProblem(map), null); assert.equal(map.nodes[0].questions[0].answer, 'The whole team.'); assert.equal('merged' in map, false, 'Git records this merge itself');
  assert.equal(map.jobs.some(job => job.status === 'running'), false, 'work committed as running is stopped, not waited for');
  assert.equal(map.nodes.find(node => node.title === 'Storage').summary, 'Storage: found.', 'the teammate\'s idea came with it');
  const view = await readFile(path.join(r.folder, 'nodes', `${r.rootId}.md`), 'utf8');
  assert.doesNotMatch(view, /^<<<<<<< /m); assert.match(view, /The whole team\./, 'views regenerated');
  assert.deepEqual(state(r.workspace).index, before.index, 'staging is left to the user');
});

test('an old map\'s merged record still opens and validates, is kept as this side had it, and is never read or extended', async () => {
  const r = await repository();
  const at = '2026-01-01T00:00:00.000Z', record = [{ commit: 'a'.repeat(40), at }, { commit: 'b'.repeat(40), at }];
  const file = path.join(r.folder, 'map.json'), old = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...old, merged: record }, null, 2) + '\n'); r.commit('A map from before #356');
  const loaded = await r.store().get(r.mapId);
  assert.deepEqual([loaded.merged, validateMap(loaded).errors], [record, []], 'it loads and validates');
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main'); await r.explore('Sync'); r.commit('here');
  assert.deepEqual((await r.store().get(r.mapId)).merged, record, 'an ordinary save keeps it');
  await r.conflict();
  const store = r.store(), preview = await previewMerge(store, r.mapId, { conflict: true });
  await apply(store, r.mapId, preview);
  assert.deepEqual((await r.store().get(r.mapId)).merged, record, 'resolving a conflict neither reads nor extends it');
  // A malformed record is reported by validation, but the map still opens.
  const broken = { ...old, merged: [null, { commit: '--output=x', at: 'x' }] };
  assert.ok(validateMap(broken).errors.some(error => error.at === 'merged')); assert.equal(readProblem(broken), null);
});

test('the server previews and applies a merge, and refuses one it did not preview', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main'); await r.explore('Sync'); r.commit('here');
  await r.conflict();
  const app = await startServer({ workspace: r.workspace, port: 0 });
  try {
    const token = await browserToken(app), headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const post = (route, body) => fetch(`${app.address}/api/maps/${r.mapId}/merge/${route}`, { method: 'POST', headers, body: JSON.stringify(body) });
    let response = await post('preview', { ref: 'teammate' });
    assert.equal(response.status, 400, 'a branch name is no longer a merge');
    response = await post('preview', { conflict: true });
    assert.equal(response.status, 200);
    const preview = await response.json();
    response = await post('apply', { source: { ...preview.source, stages: { ...preview.source.stages, base: 'not-an-object' } }, choices: {}, expectedFingerprint: preview.fingerprint });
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
const scratchStore = async () => new Store(path.join(await mkdtemp(path.join(testRoot, 'merge-store-')), 'ideas'));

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
  // Different goal fields changed on each side merge by themselves; the goal's time is the later of the two (#163).
  const goal = { ...structuredClone(base), mode: 'explore', guidanceUpdatedAt: '2026-01-01T00:00:00.000Z' };
  const moded = { ...structuredClone(goal), mode: 'decide', guidanceUpdatedAt: '2026-02-01T00:00:00.000Z' };
  const aimed = { ...structuredClone(goal), objective: 'Pick one.', guidanceUpdatedAt: '2026-03-01T00:00:00.000Z' };
  for (const [one, two] of [[moded, aimed], [aimed, moded]]) {
    const merged = mergeMaps(goal, one, two);
    assert.deepEqual(merged.conflicts, [], 'no conflict on the goal\'s time');
    assert.deepEqual([merged.map.mode, merged.map.objective, merged.map.guidanceUpdatedAt], ['decide', 'Pick one.', '2026-03-01T00:00:00.000Z']);
  }
  assert.equal(mergeMaps(goal, moded, goal).map.guidanceUpdatedAt, '2026-02-01T00:00:00.000Z', 'one side\'s goal edit brings its time');
});

test('nested contested deletions are settled by the branch nearest each idea, whichever side deleted first (#163)', () => {
  // The base has a with b below it. This side moved b up to the first idea and deleted a; the incoming side worked on
  // a and deleted b. Two contests: a's branch (a and b, as the base had it) and b alone.
  const base = version([idea('root'), idea('a'), idea('b', { parentId: 'a' })]);
  const local = version([idea('root'), idea('b', { summary: 'Moved up.' })]);
  const incoming = version([idea('root'), idea('a', { summary: 'Worked on.' })]);
  for (const [first, second] of [[local, incoming], [incoming, local]]) {
    const order = first === local ? 'mover first' : 'worker first';
    const keys = mergeMaps(base, first, second).conflicts.map(conflict => conflict.key).sort();
    assert.deepEqual(keys, ['nodes:a', 'nodes:b'], order);
    // Keep a (from the side that worked on it) and keep b (from the side that moved it): both survive, b as moved.
    const hasA = first === incoming ? 'local' : 'incoming', hasB = first === local ? 'local' : 'incoming';
    const kept = mergeMaps(base, first, second, { choices: { 'nodes:a': hasA, 'nodes:b': hasB } }).map;
    assert.deepEqual(ids(kept), ['a', 'b', 'root'], order);
    assert.equal(kept.nodes.find(node => node.id === 'b').summary, 'Moved up.');
    assert.deepEqual(broken(kept), []);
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
  await r.act({ type: 'comment', nodeId: await byTitle('Sync'), text: 'Ana, can you look?' }); r.commit('Asked Ana');
  r.checkout('main'); await r.explore('Storage', { summary: 'Storage: found.', body: 'Findings.', suggestions: [{ title: 'Cache', body: 'What to keep.' }] }); r.commit('A link here moves theirs along the list');
  await r.conflict();
  let store = r.store(), preview = await previewMerge(store, r.mapId, { conflict: true });
  assert.deepEqual(preview.problems, [], 'a problem the incoming side already had is not new');
  await apply(store, r.mapId, preview);
  // Both sides hold an open request (saved before #365) on the same idea: the merge would break "one open request per idea".
  const r2 = await repository(), sync = (await r2.store().get(r2.mapId)).nodes.find(node => node.title === 'Sync').id;
  const ask = async to => {
    const saved = path.join(r2.folder, 'map.json'), json = JSON.parse(await readFile(saved, 'utf8'));
    json.assignments = { version: 1, items: [{ id: `assignment-${to.toLowerCase()}`, nodeId: sync, requestedFor: to, status: 'requested', events: [] }] };
    await writeFile(saved, JSON.stringify(json, null, 2) + '\n'); run(r2.workspace, 'commit', '-q', '-am', `Asked ${to}`);
  };
  r2.checkout('teammate'); await ask('Ana');
  r2.checkout('main'); await ask('Ben');
  await r2.conflict();
  store = r2.store(); preview = await previewMerge(store, r2.mapId, { conflict: true });
  assert.deepEqual(preview.problems.map(problem => problem.code), ['duplicate-open-assignment']);
  const before = await readFile(path.join(r2.folder, 'map.json'));
  await assert.rejects(apply(store, r2.mapId, preview), error => error.status === 409 && /would not be valid, so nothing was saved/.test(error.message));
  assert.deepEqual(await readFile(path.join(r2.folder, 'map.json')), before);
});

test('versions of different maps are refused', async () => {
  const r = await repository();
  const file = path.join(r.folder, 'map.json'), map = JSON.parse(await readFile(file, 'utf8'));
  r.checkout('teammate'); await writeFile(file, JSON.stringify({ ...map, createdAt: '2001-01-01T00:00:00.000Z' }, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'Another map with this ID');
  r.checkout('main'); await writeFile(file, JSON.stringify({ ...map, createdAt: '2002-02-02T00:00:00.000Z' }, null, 2) + '\n'); run(r.workspace, 'commit', '-q', '-am', 'And another');
  await r.conflict();
  await assert.rejects(resolve(r), error => error.code === 'different-maps' && /not versions of one map/.test(error.message));
});

test('the dialog shows what merges by itself, one conflict at a time with what differs, nothing chosen until you choose', () => {
  const node = (answer, title = 'Field <notebook>') => ({ id: 'root', title, prompt: 'Notes that work offline.', summary: 'S', status: 'explored', reviewState: 'unreviewed', questions: [{ text: 'Who edits?', answer }] });
  const preview = { counts: { local: 1, incoming: 2, both: 0 }, flagged: [{ id: 'a', title: 'Storage <x>' }], dropped: [{ from: 'a', to: 'b', type: 'supports' }], cancelled: ['job-i'], problems: [],
    conflicts: [{ key: 'nodes:root', kind: 'nodes', label: 'idea', local: node('Only the lead.'), incoming: node('The whole <team>.') }, { key: 'field:title', kind: 'field', label: 'title', local: 'Mine', incoming: null },
      { key: 'glossary:term-1', kind: 'glossary', label: 'glossary term', local: { id: 'term-1', term: 'Sync', definition: 'Phones <talk>.', status: 'agreed' }, incoming: { id: 'term-1', term: 'Sync', definition: 'Servers talk.', status: 'agreed' } },
      { key: 'inbox:thought-1', kind: 'inbox', label: 'thought', local: { id: 'thought-1', text: 'Try paper.', state: 'open' }, incoming: { id: 'thought-1', text: 'Try paper.', state: 'discarded' } },
      { key: 'edges:a supports b', kind: 'edges', label: 'link', local: { from: 'a', to: 'b', type: 'supports', note: 'Mine.' }, incoming: { from: 'a', to: 'b', type: 'supports', note: 'Theirs.' } }] };
  let html = mergeHtml(preview, { esc });
  assert.match(html, /^<p class="form-note" id="merge-base">Compared with the version Git found where the branches split\.<\/p><p>2 changes from the incoming side and 1 from this side merge by themselves\.<\/p><p class="form-note">Flagged for review[^<]*Storage &lt;x&gt;\.<\/p><p class="form-note">1 link dropped[\s\S]*1 queued piece of work cancelled/);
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
  assert.doesNotMatch(mergeHtml({ ...preview, conflicts: [], source: { mode: 'conflict' } }, { esc }), /taken in|one-way|merge-ref/, 'nothing of Merge from a branch is left');
  assert.match(recoverHtml({ problem: 'conflict-markers', versions: [] }, { esc }), /data-recover-merge>Resolve the Git conflict<\/button>/);
  assert.doesNotMatch(recoverHtml({ problem: 'invalid-map', versions: [] }, { esc }), /data-recover-merge/, 'only for a Git conflict');
});

test('Map tools has no Merge from a branch: the merge opens only from Recover on a conflicted map', async () => {
  const html = await readFile(path.resolve('skills/explore/assets/index.html'), 'utf8');
  assert.doesNotMatch(html, /merge-open|Merge from a branch/);
  assert.match(html, /id="merge-dialog"/, 'the dialog that resolves a Git conflict stays');
});

// A dialog in a fake page: elements by id, and clicks by data attributes.
function fakePage() {
  const elements = new Map(), page = { focused: [] };
  page.element = id => {
    if (!elements.has(id)) {
      const handlers = {};
      elements.set(id, { id, innerHTML: '', textContent: '', open: false, addEventListener: (type, fn) => { (handlers[type] ??= []).push(fn); }, fire: (type, event = {}) => Promise.all((handlers[type] ?? []).map(fn => fn(event))),
        showModal() { this.open = true; }, close() { this.open = false; }, focus() { page.focused.push(`#${id}`); },
        querySelector: selector => ({ focus: () => page.focused.push(selector) }) });
    }
    return elements.get(id);
  };
  globalThis.document = { querySelector: selector => page.element(selector.replace(/^#/, '')) };
  return page;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('the dialog previews a Git conflict at once, previews again with each choice, steps between conflicts and applies', async () => {
  const page = fakePage(), calls = [], merged = [], toasts = [];
  const source = { mode: 'conflict', stages: { base: 'b'.repeat(40), local: 'c'.repeat(40), incoming: 'd'.repeat(40) } };
  const preview = choices => ({ source, fingerprint: 'f', counts: { local: 0, incoming: 1, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [],
    conflicts: ['nodes:root', 'nodes:a'].map(key => ({ key, kind: 'nodes', label: 'idea', local: null, incoming: null, ...(choices?.[key] ? { choice: choices[key] } : {}) })) });
  const api = async (route, body) => { calls.push([route, body]); return route.endsWith('/preview') ? preview(body.choices) : { map: { id: 'map-2' }, flagged: ['a'] }; };
  const dialog = mergeDialog({ api, esc: String, toast: message => toasts.push(message), onMerged: map => merged.push(map.id) });
  const click = dataset => page.element('merge-body').fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
  try {
    dialog.open({ mapId: 'map-2', title: 'Broken' }); await settle();
    assert.equal(page.element('merge-dialog').open, true);
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/preview', { conflict: true, choices: {} }], 'a conflict is previewed at once');
    assert.match(page.element('merge-title').textContent, /Resolve the Git conflict in Broken/);
    assert.match(page.element('merge-body').innerHTML, /Conflict 1 of 2/);
    await click({ mergeStep: '1' }); assert.match(page.element('merge-body').innerHTML, /Conflict 2 of 2/);
    await click({ mergeStep: '-1' }); assert.match(page.element('merge-body').innerHTML, /Conflict 1 of 2/);
    await click({ mergeChoose: 'incoming' });
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/preview', { conflict: true, choices: { 'nodes:root': 'incoming' }, pinned: { source, fingerprint: 'f' } }], 'each choice previews again, against what the first preview read');
    assert.match(page.element('merge-body').innerHTML, /Conflict 2 of 2/, 'on to the next one left');
    await click({ mergeChoose: 'local' });
    await click({ mergeApply: '' });
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/apply', { source, choices: { 'nodes:root': 'incoming', 'nodes:a': 'local' }, expectedFingerprint: 'f' }]);
    assert.deepEqual([merged, page.element('merge-dialog').open], [['map-2'], false]);
    assert.match(toasts.at(-1), /^Merged\. 1 idea is flagged for review\. Review the map, then stage map\.json and its views in Git/);
  } finally { delete globalThis.document; }
});

test('a Git conflict that cannot be previewed offers Try again; Recover opens it', async () => {
  const page = fakePage(), calls = [];
  let fail = true;
  const api = async (route, body) => { calls.push([route, body]); if (fail) throw new Error('Git lists no conflict for this map.'); return { source: { mode: 'conflict', stages: {} }, fingerprint: 'f', counts: { local: 0, incoming: 0, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [], conflicts: [] }; };
  const dialog = mergeDialog({ api, esc: String, toast: () => {}, onMerged: () => {} });
  try {
    dialog.open({ mapId: 'map-2', title: 'Broken' }); await settle();
    assert.equal(page.element('merge-status').textContent, 'Git lists no conflict for this map.');
    assert.match(page.element('merge-body').innerHTML, /data-merge-retry>Try again/); assert.equal(page.focused.at(-1), '[data-merge-retry]');
    fail = false; await page.element('merge-body').fire('click', { target: { closest: () => ({ dataset: { mergeRetry: '' }, disabled: false }) } });
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/preview', { conflict: true, choices: {} }]); assert.match(page.element('merge-body').innerHTML, /No conflicts/);
    // Recover's button opens the merge for the map it shows.
    const opened = [], openRecover = recoverDialog({ api: async () => ({ versions: [] }), esc: String, openMap: () => {}, refresh: () => {}, resolveConflict: target => opened.push(target) });
    await openRecover({ id: 'map-3', title: 'Notes', problem: 'conflict-markers' });
    await page.element('recover-body').fire('click', { target: { closest: selector => (selector === '[data-recover-merge]' ? {} : null) } });
    assert.deepEqual([opened, page.element('recover-dialog').open], [[{ id: 'map-3', title: 'Notes' }], false]);
  } finally { delete globalThis.document; }
});

test('the preview pins what it read: a later preview or the apply that finds anything else is refused', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main'); await r.explore('Sync'); r.commit('here');
  await r.conflict();
  const preview = await resolve(r), pinned = { source: preview.source, fingerprint: preview.fingerprint };
  assert.equal((await previewMerge(r.store(), r.mapId, { conflict: true, pinned })).fingerprint, preview.fingerprint, 'the same versions: fine');
  const moved = { ...pinned, source: { ...pinned.source, stages: { ...pinned.source.stages, incoming: pinned.source.stages.local } } };
  await assert.rejects(previewMerge(r.store(), r.mapId, { conflict: true, pinned: moved }), error => error.status === 409 && /What you are merging from changed/.test(error.message));
  const file = path.join(r.folder, 'map.json'); await writeFile(file, `${await readFile(file, 'utf8')}\n`);
  await assert.rejects(previewMerge(r.store(), r.mapId, { conflict: true, pinned }), error => error.status === 409 && /This map changed since the merge preview/.test(error.message));
});

test('the dialog drops an answer that arrives late, and starts over with Try again when what it read changed', async () => {
  const page = fakePage(), calls = [], pending = [];
  const answer = (choices = {}) => ({ source: { mode: 'conflict', stages: { base: 'b'.repeat(40), local: 'c'.repeat(40), incoming: 'd'.repeat(40) } }, fingerprint: 'f', counts: { local: 0, incoming: 0, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [],
    conflicts: ['nodes:root', 'nodes:a', 'nodes:b'].map(key => ({ key, kind: 'nodes', label: 'idea', local: null, incoming: null, ...(choices[key] ? { choice: choices[key] } : {}) })) });
  const api = (route, body) => { calls.push([route, body]); const n = calls.length; return new Promise((resolve, reject) => pending.push({ resolve: () => resolve({ ...answer(body.choices), counts: { local: 0, incoming: n, both: 0 }, fingerprint: `f${n}` }), reject })); };
  const dialog = mergeDialog({ api, esc: String, toast: () => {}, onMerged: () => {} });
  const click = dataset => page.element('merge-body').fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
  try {
    dialog.open({ mapId: 'map-1', title: 'Notebook' }); pending.shift().resolve(); await settle();
    const one = click({ mergeChoose: 'incoming' }), two = click({ mergeChoose: 'local' });
    const [early, late] = pending.splice(0); late.resolve(); await two; early.resolve(); await one;
    assert.deepEqual(calls.slice(1).map(([, body]) => body.choices), [{ 'nodes:root': 'incoming' }, { 'nodes:root': 'local' }]);
    assert.match(page.element('merge-body').innerHTML, /^[\s\S]*3 changes from the incoming side[\s\S]*Conflict 2 of 3/, 'the newest answer stands; the late one is dropped');
    assert.deepEqual(calls.slice(1).map(([, body]) => body.pinned.fingerprint), ['f1', 'f1'], 'every later preview carries what the first one read');
    const third = click({ mergeChoose: 'local' });
    assert.equal(calls.at(-1)[1].pinned.fingerprint, 'f1', 'after answers came back, the pin is still from the first preview');
    pending.shift().reject(new Error('What you are merging from changed since the preview. Preview the merge again.')); await third;
    assert.equal(page.element('merge-status').textContent, 'What you are merging from changed since the preview. Preview the merge again.');
    assert.match(page.element('merge-body').innerHTML, /data-merge-retry>Try again/); assert.equal(page.focused.at(-1), '[data-merge-retry]', 'Try again, not Close');
    const retry = click({ mergeRetry: '' }); pending.shift().resolve(); await retry;
    assert.deepEqual([calls.at(-1)[1].conflict, 'pinned' in calls.at(-1)[1], pending.length], [true, false, 0], 'a fresh preview pins afresh');
  } finally { delete globalThis.document; }
});

test('a finding the merge flagged says a merge from Git brought the change in', () => {
  const map = { nodes: [{ id: 'a', title: 'Storage', stale: true, reviewState: 'unreviewed', questions: [], reviewCauses: [{ sourceId: 'b', kind: 'merged', at: '2026-11-28T10:00:00.000Z' }] }, { id: 'b', title: 'Sync <x>', questions: [] }], history: [] };
  assert.match(reviewStepHtml({ map, nodeId: 'a', index: 0, total: 1, esc }), /Sync &lt;x&gt;<\/button> changed on another branch, and a merge from Git brought the change in on/);
});

test('an idea this side once had and removed, which the other side still has, is asked about rather than brought back', () => {
  // This side added x, the teammate took it in, this side removed x; now the two are merged again.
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
  const answer = { source: { mode: 'conflict', stages: { base: 'b'.repeat(40), local: 'c'.repeat(40), incoming: 'd'.repeat(40) } }, fingerprint: 'f', counts: { local: 0, incoming: 1, both: 0 }, flagged: [], dropped: [], cancelled: [], problems: [], conflicts: [] };
  const api = async route => { if (route.endsWith('/apply')) throw Object.assign(new Error(refusal.message), { code: refusal.code }); return answer; };
  const dialog = mergeDialog({ api, esc, toast: () => {}, onMerged: () => {} });
  const click = target => page.element('merge-body').fire('click', { target: { closest: () => target } });
  try {
    dialog.open({ mapId: 'map-1', title: 'Notebook' }); await settle();
    await click(button);
    assert.equal(page.element('merge-status').textContent, refusal.message);
    assert.match(page.element('merge-body').innerHTML, /data-merge-retry>Try again/); assert.doesNotMatch(page.element('merge-body').innerHTML, /data-merge-apply/);
    assert.equal(page.focused.at(-1), '[data-merge-retry]');
    await click({ dataset: { mergeRetry: '' }, disabled: false });
    refusal = { message: 'The merged map would not be valid, so nothing was saved.', code: 'invalid' };
    await click(button);
    assert.match(page.element('merge-body').innerHTML, /data-merge-apply/, 'the view stays'); assert.equal(button.disabled, false);
  } finally { delete globalThis.document; }
});

test('a merged entry needs a full object ID and its time, and a record holds at most 20', () => {
  const at = '2026-01-01T00:00:00.000Z';
  assert.deepEqual([isMergedEntry({ commit: 'a'.repeat(40), at }), isMergedEntry({ commit: 'b'.repeat(64), at })], [true, true], 'SHA-1 and SHA-256');
  for (const commit of ['abc1234', 'a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), `${'a'.repeat(40)}\n`]) assert.equal(isMergedEntry({ commit, at }), false, JSON.stringify(commit));
  const entries = count => Array.from({ length: count }, (_, i) => ({ commit: (i + 1).toString(16).padStart(40, '0'), at }));
  const problems = count => validateMap(version([idea('root')], { merged: entries(count) })).errors.filter(error => error.at === 'merged');
  assert.deepEqual([problems(20).length, problems(21).length], [0, 1], 'more than 20 is reported');
});
