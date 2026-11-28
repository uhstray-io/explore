import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { previewMerge, applyMerge } from '../skills/explore/scripts/merge-flow.mjs';
import { mergeMaps } from '../skills/explore/scripts/merge.mjs';
import { validateMap, readProblem } from '../skills/explore/scripts/map-validation.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { mergeHtml, mergeDialog } from '../skills/explore/assets/merge-dialog.js';
import { recoverHtml } from '../skills/explore/assets/recover-dialog.js';

// Merging one map across two Git branches (H4, #33), in real repositories under .test-output; never ideas/.
// The fixtures use Git write commands to build history; Explore itself only ever reads.
const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryRun = (cwd, ...args) => { try { return run(cwd, ...args); } catch (error) { return error; } };
const state = cwd => ({ head: run(cwd, 'rev-parse', 'HEAD'), refs: run(cwd, 'for-each-ref', '--format=%(refname) %(objectname)'), index: run(cwd, 'ls-files', '-s', '--', '.'), stash: run(cwd, 'stash', 'list') });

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

test('edits to different ideas merge without a question, the result validates, and Git is left exactly as it was', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('Storage explored');
  r.checkout('main'); await r.explore('Sync'); r.commit('Sync explored');
  const before = state(r.workspace), store = r.store();
  const preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  assert.deepEqual(preview.conflicts, []); assert.equal(preview.source.mode, 'branch'); assert.match(preview.source.commit, /^[0-9a-f]{40}$/);
  const local = await store.get(r.mapId);
  const applied = await applyMerge(store, r.mapId, { source: preview.source, choices: {}, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint });
  const map = await r.store().get(r.mapId), byTitle = title => map.nodes.find(node => node.title === title);
  assert.equal(byTitle('Storage').summary, 'Storage: found.', 'the teammate\'s idea'); assert.equal(byTitle('Sync').summary, 'Sync: found.', 'and this side\'s');
  assert.ok(map.revision > local.revision); assert.deepEqual(validateMap(map).errors, []);
  assert.equal(applied.map.history.at(-1)?.type ?? map.history.at(-1).type, 'map-merged');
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
    await assert.rejects(applyMerge(store, r.mapId, { source: preview.source, choices: {}, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint }), error => error.status === 409 && /Choose a side for every conflict: 1 left/.test(error.message));
    await applyMerge(store, r.mapId, { source: preview.source, choices: { [`nodes:${r.rootId}`]: side }, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint });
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
  await applyMerge(store, r.mapId, { source: preview.source, choices: {}, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint });
  const texts = node => JSON.stringify([node.title, node.prompt, node.summary, node.body, node.questions, node.sources]);
  for (const node of (await r.store().get(r.mapId)).nodes) assert.ok(sources.some(version => version.nodes.some(other => other.id === node.id && texts(other) === texts(node))), node.title);
});

test('an unknown name, unrelated histories and a base without the map are refused', async () => {
  const r = await repository(), store = r.store();
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'no-such-branch' }), error => error.status === 409 && /No branch, tag or commit named “no-such-branch”/.test(error.message));
  run(r.workspace, 'checkout', '-q', '--orphan', 'unrelated'); run(r.workspace, 'commit', '-q', '-m', 'Unrelated');
  r.checkout('main');
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'unrelated' }), /share no commit/);
  run(r.workspace, 'checkout', '-q', '-b', 'early', 'main~1'); await writeFile(path.join(r.workspace, 'notes.txt'), 'x'); run(r.workspace, 'add', 'notes.txt'); run(r.workspace, 'commit', '-q', '-m', 'Early');
  r.checkout('main');
  await assert.rejects(previewMerge(store, r.mapId, { ref: 'early' }), /has no copy of this map/);
  await assert.rejects(previewMerge(store, r.mapId, { ref: '--output=x' }), /No branch, tag or commit/, 'never read as an option');
});

test('a local change after the preview makes apply fail with 409, and nothing is written', async () => {
  const r = await repository();
  r.checkout('teammate'); await r.explore('Storage'); r.commit('there');
  r.checkout('main');
  const store = r.store(), preview = await previewMerge(store, r.mapId, { ref: 'teammate' });
  await r.act({ type: 'position', nodeId: r.rootId, x: 10, y: 20 });
  const bytes = await readFile(path.join(r.folder, 'map.json'));
  await assert.rejects(applyMerge(r.store(), r.mapId, { source: preview.source, choices: {}, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint }), error => error.status === 409 && /changed since the merge preview/.test(error.message));
  assert.deepEqual(await readFile(path.join(r.folder, 'map.json')), bytes);
});

test('no idea ends with two open jobs, and nothing is left running', () => {
  const node = (id, status) => ({ id, parentId: id === 'root' ? null : 'root', title: id, kind: 'research', status, reviewState: 'unreviewed', prompt: 'p', body: 'p', summary: 's', questions: [], sources: [], contentRevision: 1 });
  const map = (nodes, jobs) => ({ id: 'map-1', rootId: 'root', createdAt: 'c', title: 'T', revision: 3, nodes, edges: [], jobs, history: [] });
  const base = map([node('root', 'explored'), node('a', 'suggested'), node('b', 'suggested')], []);
  const local = map([node('root', 'explored'), node('a', 'queued'), node('b', 'running')], [{ id: 'job-l', nodeId: 'a', status: 'queued', type: 'investigate' }, { id: 'job-r', nodeId: 'b', status: 'running', type: 'investigate' }]);
  const incoming = map([node('root', 'explored'), node('a', 'queued'), node('b', 'suggested')], [{ id: 'job-i', nodeId: 'a', status: 'queued', type: 'investigate' }]);
  const result = mergeMaps(base, local, incoming);
  assert.deepEqual(result.map.jobs.map(job => [job.id, job.status]), [['job-l', 'queued'], ['job-r', 'interrupted'], ['job-i', 'cancelled']], 'the local one stays; the other is cancelled with its reason');
  assert.match(result.map.jobs[2].error, /other side already had this work queued/); assert.deepEqual(result.cancelled, ['job-i']);
  assert.equal(result.map.nodes.find(n => n.id === 'b').status, 'interrupted', 'as after a restart');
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
  const applied = await applyMerge(store, r.mapId, { source: preview.source, choices: { [`nodes:${r.rootId}`]: 'incoming' }, expectedFingerprint: preview.fingerprint });
  assert.equal(applied.conflictMode, true);
  const map = await r.store().get(r.mapId);
  assert.equal(readProblem(map), null); assert.equal(map.nodes[0].questions[0].answer, 'The whole team.');
  assert.equal(map.nodes.find(node => node.title === 'Storage').summary, 'Storage: found.', 'the teammate\'s idea came with it');
  const view = await readFile(path.join(r.folder, 'nodes', `${r.rootId}.md`), 'utf8');
  assert.doesNotMatch(view, /^<<<<<<< /m); assert.match(view, /The whole team\./, 'views regenerated');
  assert.deepEqual(state(r.workspace).index, before.index, 'staging is left to the user');
});

test('the dialog shows what merges by itself, one conflict at a time with both whole versions, nothing chosen until you choose', () => {
  const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const node = (answer, title = 'Field <notebook>') => ({ id: 'root', title, prompt: 'Notes that work offline.', summary: 'S', status: 'explored', reviewState: 'unreviewed', questions: [{ text: 'Who edits?', answer }] });
  const preview = { counts: { local: 1, incoming: 2, both: 0 }, flagged: [{ id: 'a', title: 'Storage <x>' }], dropped: [{ from: 'a', to: 'b', type: 'supports' }], cancelled: ['job-i'],
    conflicts: [{ key: 'nodes:root', kind: 'nodes', label: 'idea', local: node('Only the lead.'), incoming: node('The whole <team>.') }, { key: 'field:title', kind: 'field', label: 'title', local: 'Mine', incoming: null }] };
  let html = mergeHtml(preview, { esc });
  assert.match(html, /^<p>2 changes from the incoming side and 1 from this side merge by themselves\.<\/p><p class="form-note">Flagged for review[^<]*Storage &lt;x&gt;\.<\/p><p class="form-note">1 link dropped[\s\S]*1 queued piece of work cancelled/);
  assert.match(html, /Conflict 1 of 2: idea/); assert.match(html, /<h4>Field &lt;notebook&gt;<\/h4>[\s\S]*<dt>Who edits\?<\/dt><dd>Only the lead\.<\/dd>[\s\S]*<dd>The whole &lt;team&gt;\.<\/dd>/);
  assert.equal((html.match(/aria-pressed="false"/g) ?? []).length, 2, 'nothing preselected'); assert.match(html, /data-merge-apply disabled>Apply the merge<\/button><span class="form-note">2 conflicts left to choose\./);
  html = mergeHtml(preview, { esc, index: 1, choices: { 'nodes:root': 'incoming' } });
  assert.match(html, /Conflict 2 of 2: title/); assert.match(html, /<pre class="merge-value">Mine<\/pre>/); assert.match(html, /Deleted on this side/); assert.match(html, /1 conflict left to choose/);
  html = mergeHtml(preview, { esc, index: 0, choices: { 'nodes:root': 'incoming', 'field:title': 'local' } });
  assert.match(html, /merge-side chosen"><h3>The incoming side<\/h3>[\s\S]*aria-pressed="true"/); assert.match(html, /data-merge-apply>Apply the merge/);
  assert.match(mergeHtml({ ...preview, conflicts: [] }, { esc }), /<p>No conflicts\.<\/p><div class="brief-actions"><button type="button" class="primary" data-merge-apply>/);
  assert.match(recoverHtml({ problem: 'conflict-markers', versions: [] }, { esc }), /data-recover-merge>Resolve the Git conflict<\/button>/);
  assert.doesNotMatch(recoverHtml({ problem: 'invalid-map', versions: [] }, { esc }), /data-recover-merge/, 'only for a Git conflict');
});

test('the dialog previews the name typed, applies with every choice made, and resolves a conflict straight away', async () => {
  const elements = new Map(), calls = [], merged = [], toasts = [];
  const element = id => { if (!elements.has(id)) { const handlers = {}; elements.set(id, { id, innerHTML: '', textContent: '', open: false, addEventListener: (type, fn) => { (handlers[type] ??= []).push(fn); }, fire: (type, event = {}) => Promise.all((handlers[type] ?? []).map(fn => fn(event))), showModal() { this.open = true; }, close() { this.open = false; }, focus() {}, querySelector: selector => (selector === '#merge-ref' ? { value: ' teammate ', focus() {} } : { focus() {} }) }); } return elements.get(id); };
  globalThis.document = { querySelector: selector => element(selector.replace(/^#/, '')) };
  const preview = { source: { mode: 'branch', ref: 'teammate', commit: 'c'.repeat(40), base: 'b'.repeat(40) }, fingerprint: 'f', revision: 7, counts: { local: 0, incoming: 1, both: 0 }, flagged: [], dropped: [], cancelled: [], conflicts: [{ key: 'nodes:root', kind: 'nodes', label: 'idea', local: null, incoming: null }] };
  const api = async (route, body) => { calls.push([route, body]); return route.endsWith('/preview') ? preview : { map: { id: 'map-1' }, conflictMode: body.source.mode === 'conflict' }; };
  const dialog = mergeDialog({ api, esc: String, toast: message => toasts.push(message), currentMap: () => ({ id: 'map-1', title: 'Notebook' }), onMerged: map => merged.push(map.id) });
  const click = dataset => element('merge-body').fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
  try {
    await element('merge-open').fire('click');
    assert.equal(element('merge-dialog').open, true); assert.match(element('merge-body').innerHTML, /id="merge-ref"/); assert.equal(calls.length, 0, 'nothing read before a name');
    await click({ mergePreview: '' });
    assert.deepEqual(calls.at(-1), ['/maps/map-1/merge/preview', { ref: 'teammate' }]);
    await click({ mergeChoose: 'incoming' });
    await click({ mergeApply: '' });
    assert.deepEqual(calls.at(-1), ['/maps/map-1/merge/apply', { source: preview.source, choices: { 'nodes:root': 'incoming' }, expectedRevision: 7, expectedFingerprint: 'f' }]);
    assert.deepEqual([merged, toasts.at(-1), element('merge-dialog').open], [['map-1'], 'Merged.', false]);
    dialog.open({ mode: 'conflict', mapId: 'map-2', title: 'Broken' }); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.at(-1), ['/maps/map-2/merge/preview', { conflict: true }], 'a conflict is previewed at once');
    assert.match(element('merge-title').textContent, /Resolve the Git conflict in Broken/);
  } finally { delete globalThis.document; }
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
    response = await post('apply', { source: { ...preview.source, commit: 'not-a-commit' }, choices: {}, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint });
    assert.equal(response.status, 400, 'a source Explore did not pin');
    response = await post('apply', { source: preview.source, choices: {}, expectedRevision: preview.revision, expectedFingerprint: preview.fingerprint });
    assert.equal(response.status, 200); assert.equal((await response.json()).map.nodes.find(node => node.title === 'Storage').summary, 'Storage: found.');
  } finally { await app.close(); }
});
