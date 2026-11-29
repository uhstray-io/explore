import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, rename, symlink } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { removable } from '../skills/explore/scripts/versions.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { testRoot } from './helpers/temp.mjs';
import { browserToken } from './helpers/browser.mjs';

async function fixture(options) {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'versions-'));
  const store = new Store(path.join(dir, 'ideas'), options);
  const map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  return { dir, store, map };
}
async function act(store, mapId, input, actor) {
  const map = await store.get(mapId);
  return store.action(mapId, { expectedRevision: map.revision, ...input }, actor ? { actor } : {});
}
const suggest = (store, map, title) => act(store, map.id, { type: 'suggest', nodeId: map.rootId, title, body: `About ${title}.` });
const files = async (store, mapId) => { try { return (await readdir(path.join(store.directory, mapId, 'versions'))).sort(); } catch (error) { if (error.code === 'ENOENT') return []; throw error; } };

test('each content change records one version; moving an idea and claiming work do not', async () => {
  const { store, map } = await fixture();
  assert.equal((await store.versions.list(map.id)).versions.length, 1, 'creating the map is the first version');
  await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 10, y: 20 });
  const job = await store.claim('test');
  assert.equal((await store.versions.list(map.id)).versions.length, 1);
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Found.', body: 'Details.', questions: ['Who decides?'] });
  let saved = await store.get(map.id);
  await act(store, map.id, { type: 'answer', nodeId: map.rootId, questionId: saved.nodes[0].questions[0].id, answer: 'The owner.' }, { name: 'Ana' });
  await suggest(store, map, 'Sync timing');
  const { versions } = await store.versions.list(map.id);
  assert.equal(versions.length, 4);
  assert.deepEqual(versions.map(v => v.labels.join(',')), ['suggested', 'answered,activated', 'result', 'activated']);
  assert.equal(versions[1].author, 'Ana'); assert.equal(versions[0].author, undefined);
  assert.equal((await files(store, map.id)).length, 4, 'one standalone file per version, no index file');
});

test('a new version names the ideas its change was about, from its own snapshot; an older version is labelled as before (#256)', async () => {
  const { versionLabel } = await import('../skills/explore/assets/workspace-view.js');
  const { store, map } = await fixture();
  const job = await store.claim('test');
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Found.', body: 'Details.', questions: ['Who decides?'] });
  let [latest] = (await store.versions.list(map.id)).versions;
  const raw = JSON.parse(await readFile(path.join(store.directory, map.id, 'versions', `${latest.id}.json`), 'utf8'));
  assert.deepEqual(raw.nodeIds, [map.rootId], 'the version file records the event ideas');
  assert.equal(latest.ideaCount, 1); assert.equal(latest.ideaTitle, 'Field notebook');
  assert.equal(versionLabel(latest), 'Agent result · Field notebook');
  // Two ideas changed in one save: named by count.
  const twice = await store.get(map.id);
  store.event(twice, 'suggested', 'idea-a'); store.event(twice, 'suggested', 'idea-b');
  await store.save(twice);
  [latest] = (await store.versions.list(map.id)).versions;
  assert.equal(latest.ideaCount, 2); assert.equal(versionLabel(latest), 'Direction added · 2 ideas');
  // A version file from before nodeIds were recorded, or with a list that is not one: the label it always had.
  const folder = path.join(store.directory, map.id, 'versions');
  for (const [name, nodeIds] of [['20200101T000000000Z-a0a0a0', undefined], ['20200101T000000001Z-a1a1a1', 'root']]) {
    const old = { ...raw, at: '2020-01-01T00:00:00.000Z', labels: ['result'] }; if (nodeIds === undefined) delete old.nodeIds; else old.nodeIds = nodeIds;
    await writeFile(path.join(folder, `${name}.json`), JSON.stringify(old));
  }
  const older = (await store.versions.list(map.id)).versions.filter(version => version.at.startsWith('2020'));
  assert.equal(older.length, 2);
  for (const version of older) { assert.equal(version.ideaCount, undefined); assert.equal(versionLabel(version), 'Agent result'); }
});

test('a version holds the map exactly as it was, without claim data', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test');
  const completed = await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Found.', body: 'Details.' });
  const [latest] = (await store.versions.list(map.id)).versions;
  const { map: snapshot } = await store.versions.get(map.id, latest.id);
  assert.equal(snapshot.revision, completed.revision);
  assert.equal(snapshot.nodes[0].summary, 'Found.');
  const raw = await readFile(path.join(store.directory, map.id, 'versions', `${latest.id}.json`), 'utf8');
  assert.doesNotMatch(raw, /claimKey|claimHash|inputSignature|resultSha256/);
  assert.match(await readFile(store.file(map.id), 'utf8'), /resultSha256/, 'map.json keeps the result hash');
});

test('versions from two people merge as separate files and list in time order', async () => {
  const { store, map } = await fixture();
  await suggest(store, map, 'Mine');
  const [mine] = (await store.versions.list(map.id)).versions;
  const folder = path.join(store.directory, map.id, 'versions');
  const theirs = JSON.parse(await readFile(path.join(folder, `${mine.id}.json`), 'utf8'));
  theirs.at = new Date(Date.parse(mine.at) - 1000).toISOString(); theirs.author = 'Bo'; theirs.labels = ['suggested']; theirs.map.title = 'Their edit';
  await writeFile(path.join(folder, '20200101T000000000Z-b0b0b0.json'), JSON.stringify(theirs, null, 2));
  const { versions } = await store.versions.list(map.id);
  assert.equal(versions.length, 3);
  assert.ok(versions.some(v => v.author === 'Bo'), 'their version is listed beside mine');
  assert.deepEqual(versions.map(v => v.at), versions.map(v => v.at).sort().reverse(), 'newest first across both histories');
});

test('identical snapshots are not written twice', async () => {
  const { store, map } = await fixture();
  const before = await files(store, map.id);
  const current = await store.get(map.id);
  await store.versions.record(current, { labels: ['suggested'] });
  assert.deepEqual(await files(store, map.id), before);
});

test('retention keeps every named version and stays within the count and byte limits', async () => {
  const { store, map } = await fixture({ versionLimits: { count: 3, bytes: 1e9, names: 10 } });
  const first = (await store.versions.list(map.id)).versions[0];
  await act(store, map.id, { type: 'name-version', version: first.id, name: 'Starting point' });
  for (const title of ['A', 'B', 'C', 'D', 'E']) await suggest(store, map, title);
  let { versions } = await store.versions.list(map.id);
  assert.equal(versions.filter(v => !v.name).length, 3);
  assert.equal(versions.find(v => v.id === first.id).name, 'Starting point');
  const small = await fixture({ versionLimits: { count: 50, bytes: 9000, names: 10 } });
  for (const title of ['A', 'B', 'C', 'D', 'E', 'F']) await suggest(small.store, small.map, title);
  versions = (await small.store.versions.list(small.map.id)).versions;
  // Only the newest version and the one Undo restores may take history past the byte limit.
  let sum = 0;
  versions.forEach((v, i) => { sum += v.bytes; if (sum > 9000) assert.ok(i <= 1, `version ${i} is over the limit`); });
  assert.ok(versions.length >= 1, 'the newest version is always kept');
  const newest = (await small.store.get(small.map.id)).revision;
  assert.equal(versions[0].revision, newest, 'and it is the newest');
});

test('versions are written as compact JSON, and older pretty-printed ones still list, preview, dedupe and restore (#200)', async () => {
  const { store, map } = await fixture();
  await suggest(store, map, 'Keep me');
  const folder = path.join(store.directory, map.id, 'versions');
  for (const name of await files(store, map.id)) {
    const text = await readFile(path.join(folder, name), 'utf8');
    assert.equal(text.indexOf('\n'), text.length - 1, `${name} has one newline, at the end`);
  }
  // Rewrite the newest version as an older Explore did: pretty-printed, same content.
  const [newest] = (await store.versions.list(map.id)).versions, file = path.join(folder, `${newest.id}.json`);
  await writeFile(file, JSON.stringify(JSON.parse(await readFile(file, 'utf8')), null, 2) + '\n');
  const relisted = (await store.versions.list(map.id)).versions;
  assert.equal(relisted[0].id, newest.id); assert.equal(relisted[0].contentHash, newest.contentHash);
  assert.ok(relisted[0].bytes > newest.bytes, 'the pretty-printed file is larger');
  assert.deepEqual((await store.versions.get(map.id, newest.id)).map.nodes.map(n => n.title), ['Field notebook', 'Keep me']);
  // The same content is still recognised as already recorded, so no duplicate is written.
  assert.equal((await store.versions.findContent(map.id, await store.get(map.id)))?.id, newest.id);
  await suggest(store, map, 'Restore removes me');
  const restored = await act(store, map.id, { type: 'restore-version', version: newest.id });
  assert.deepEqual(restored.nodes.map(n => n.title), ['Field notebook', 'Keep me']);
});

test('restoring brings back the map as it was, keeps the event log and growth, and can be undone', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test');
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Found.', body: 'Details.', questions: ['Next?'] });
  await suggest(store, map, 'Keep me');
  const withA = (await store.versions.list(map.id)).versions[0];
  await suggest(store, map, 'Restore removes me');
  const before = await store.get(map.id);
  const restored = await act(store, map.id, { type: 'restore-version', version: withA.id });
  assert.deepEqual(restored.nodes.map(n => n.title), ['Field notebook', 'Keep me']);
  assert.ok(restored.history.length > before.history.length, 'the event log only grows');
  assert.deepEqual(restored.growth, before.growth, 'growth history is kept');
  assert.equal(restored.revision, before.revision + 1);
  const latest = (await store.versions.list(map.id)).versions;
  assert.deepEqual(latest[0].labels, ['version-restored']);
  const undone = await act(store, map.id, { type: 'restore-version', version: latest[1].id });
  assert.deepEqual(undone.nodes.map(n => n.title), ['Field notebook', 'Keep me', 'Restore removes me']);
});

test('restoring keeps today’s positions for ideas that still exist', async () => {
  const { store, map } = await fixture();
  const first = (await store.versions.list(map.id)).versions[0];
  await suggest(store, map, 'Later');
  await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 123, y: 45 });
  const job = await store.claim('test'); await store.fail(map.id, job.jobId, job.claimKey, 'Stopped for the test.');
  const restored = await act(store, map.id, { type: 'restore-version', version: first.id });
  assert.deepEqual(restored.view.positions[map.rootId], { x: 123, y: 45 });
});

test('restore cancels queued work, is refused while work is running, and when nothing would change', async () => {
  const { store, map } = await fixture();
  const first = (await store.versions.list(map.id)).versions[0];
  await suggest(store, map, 'A');
  assert.equal((await store.versions.preview(map.id, first.id)).queuedCancelled, 1);
  let restored = await act(store, map.id, { type: 'restore-version', version: first.id });
  assert.ok(!restored.jobs.some(j => ['queued', 'running'].includes(j.status)), 'the queued exploration is cancelled');
  restored = await act(store, map.id, { type: 'activate', nodeId: map.rootId });
  await suggest(store, map, 'B');
  const job = await store.claim('test');
  await assert.rejects(act(store, map.id, { type: 'restore-version', version: first.id }), error => error.status === 409 && /running/.test(error.message));
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Found.', body: 'Details.', questions: ['Next?'] });
  const latest = (await store.versions.list(map.id)).versions[0];
  await assert.rejects(act(store, map.id, { type: 'restore-version', version: latest.id }), error => error.status === 409 && /already matches/.test(error.message));
  await assert.rejects(act(store, map.id, { type: 'restore-version', version: 'missing-000000' }), error => error.status === 404);
});

test('work that was active in the restored version comes back interrupted, so an old claim cannot deliver', async () => {
  const { store, map } = await fixture();
  const queued = (await store.versions.list(map.id)).versions[0];
  const job = await store.claim('test');
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Found.', body: 'Details.', questions: ['Next?'] });
  const restored = await act(store, map.id, { type: 'restore-version', version: queued.id });
  assert.equal(restored.jobs[0].status, 'interrupted'); assert.equal(restored.jobs[0].claimKey, undefined);
  assert.equal(restored.nodes[0].status, 'interrupted');
  await assert.rejects(store.complete(map.id, job.jobId, job.claimKey, { summary: 'Late.', body: 'Too late.' }), error => error.status === 409);
  assert.equal(await store.claim('test'), null, 'restoring never starts research');
});

test('the preview shows the version exactly, counts the differences and lists reopened branches', async () => {
  const { store, map } = await fixture();
  const queued = (await store.versions.list(map.id)).versions[0];
  const job = await store.claim('test');
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Finished.', body: 'Complete.', suggestions: [{ title: 'Child', body: 'Later.' }] });
  const before = await readFile(store.file(map.id), 'utf8');
  const preview = await store.versions.preview(map.id, queued.id);
  assert.equal(preview.map.nodes.length, 1); assert.equal(preview.map.nodes[0].status, 'queued');
  assert.deepEqual(preview.counts, { nodesAdded: 0, nodesRemoved: 1, nodesChanged: 1, linksAdded: 0, linksRemoved: 1, termsChanged: 0, thoughtsChanged: 0, assignmentsChanged: 0, briefChanged: false, discussionsChanged: 0, reviewsChanged: 0, guidanceChanged: false, titleChanged: false, originalIdeaChanged: false });
  assert.deepEqual(preview.reopened, [map.rootId]);
  assert.equal(await readFile(store.file(map.id), 'utf8'), before, 'previewing writes nothing');
});

test('versions can be named, at most ten, each unique and 1–120 characters', async () => {
  const { store, map } = await fixture({ versionLimits: { count: 50, bytes: 1e9, names: 2 } });
  await suggest(store, map, 'A'); await suggest(store, map, 'B');
  const [c, b, a] = (await store.versions.list(map.id)).versions;
  await act(store, map.id, { type: 'name-version', version: a.id, name: 'First' });
  await assert.rejects(act(store, map.id, { type: 'name-version', version: b.id, name: 'First' }), /already used/);
  await assert.rejects(act(store, map.id, { type: 'name-version', version: b.id, name: 'x'.repeat(121) }), /120/);
  await act(store, map.id, { type: 'name-version', version: b.id, name: 'Second' });
  await assert.rejects(act(store, map.id, { type: 'name-version', version: c.id, name: 'Third' }), /at most 2/);
  await act(store, map.id, { type: 'unname-version', version: a.id });
  await act(store, map.id, { type: 'name-version', version: c.id, name: 'Third' });
  const names = (await store.versions.list(map.id)).versions.map(v => v.name ?? null);
  assert.deepEqual(names, ['Third', 'Second', null]);
});

test('maps saved before version history load unchanged and say earlier versions are missing', async () => {
  const { store, map } = await fixture();
  await suggest(store, map, 'A');
  await rm(path.join(store.directory, map.id, 'versions'), { recursive: true });
  const restarted = new Store(store.directory);
  const listing = await restarted.versions.list(map.id);
  assert.deepEqual(listing.versions, []); assert.equal(listing.earlierMissing, true);
});

test('a version replaced by an outside change is kept unless an identical version exists', async () => {
  const { store, map } = await fixture();
  await store.get(map.id);
  const count = (await files(store, map.id)).length;
  const file = store.file(map.id);
  const pulled = JSON.parse(await readFile(file, 'utf8')); pulled.title = 'Pulled';
  await writeFile(file, JSON.stringify(pulled, null, 2) + '\n');
  await store.get(map.id);
  assert.equal((await files(store, map.id)).length, count, 'the replaced version was already recorded');
  assert.ok(store.tracking(map.id).outsideChange.preserved);
  pulled.title = 'Pulled again';
  await writeFile(file, JSON.stringify(pulled, null, 2) + '\n');
  await store.get(map.id);
  const { versions } = await store.versions.list(map.id);
  assert.equal(versions.length, count + 1);
  assert.deepEqual(versions[0].labels, ['before-outside-change']);
  assert.equal((await store.versions.get(map.id, versions[0].id)).map.title, 'Pulled');
});

test('copies kept before version history existed are imported as versions', async () => {
  const { store, map } = await fixture();
  const preserved = path.join(store.directory, map.id, 'preserved');
  await mkdir(preserved);
  const old = JSON.parse(await readFile(store.file(map.id), 'utf8')); old.title = 'Kept by H3';
  await writeFile(path.join(preserved, '2026-11-27T10-00-00-000Z-abcdef0123456789.json'), JSON.stringify(old, null, 2));
  const restarted = new Store(store.directory);
  await restarted.recover();
  const { versions } = await restarted.versions.list(map.id);
  assert.ok(versions.some(v => v.labels.includes('preserved')));
  await assert.rejects(readdir(preserved), error => error.code === 'ENOENT');
});

test('the browser lists versions, previews one without writing, and restores it', async () => {
  const { startServer } = await import('../skills/explore/scripts/server.mjs');
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'versions-http-'));
  const app = await startServer({ workspace, port: 0 });
  try {
    const token = await browserToken(app); // Restoring a version is the user's (#145).
    const call = (route, body, authorized = true) => fetch(app.address + '/api' + route, { method: body ? 'POST' : 'GET', headers: { ...(authorized ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    let map = await (await call('/maps', { title: 'Shared notes', idea: 'Works offline.' })).json();
    const packet = await (await call('/next?worker=test')).json();
    map = await (await call(`/maps/${map.id}/result`, { jobId: packet.jobId, claimKey: packet.claimKey, result: { summary: 'Found.', body: 'Details.', questions: ['Next?'] } })).json();
    map = await (await call(`/maps/${map.id}/action`, { expectedRevision: map.revision, expectedFingerprint: map.fingerprint, nodeId: map.rootId, type: 'suggest', title: 'Later idea', body: 'Added after.' })).json();
    assert.equal((await call(`/maps/${map.id}/versions`, undefined, false)).status, 401);
    const listing = await (await call(`/maps/${map.id}/versions`)).json();
    assert.equal(listing.versions.length, 3); assert.equal(listing.earlierMissing, false);
    const target = listing.versions[1];
    const before = await readFile(path.join(workspace, 'ideas', map.id, 'map.json'), 'utf8');
    const preview = await (await call(`/maps/${map.id}/versions/${target.id}`)).json();
    assert.equal(preview.map.nodes.length, 1); assert.equal(preview.counts.nodesRemoved, 1);
    assert.doesNotMatch(JSON.stringify(preview), /claimKey|claimHash|inputSignature|resultSha256/);
    assert.equal(await readFile(path.join(workspace, 'ideas', map.id, 'map.json'), 'utf8'), before);
    assert.equal((await call(`/maps/${map.id}/versions/nope`)).status, 404);
    assert.equal((await call(`/maps/map-00000000/versions`)).status, 404);
    const restored = await (await call(`/maps/${map.id}/action`, { expectedRevision: map.revision, expectedFingerprint: map.fingerprint, type: 'restore-version', version: target.id })).json();
    assert.equal(restored.nodes.length, 1);
    for (const name of await readdir(path.join(workspace, 'ideas', map.id, 'versions'))) {
      assert.doesNotMatch(await readFile(path.join(workspace, 'ideas', map.id, 'versions', name), 'utf8'), /claimKey|claimHash|inputSignature|resultSha256/);
    }
  } finally { await app.close(); }
});

test('an undo is recorded as an undo, not as another restore', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test'); await store.fail(map.id, job.jobId, job.claimKey, 'Stopped for the test.');
  await suggest(store, map, 'Undo removes me');
  const before = (await store.versions.list(map.id)).versions[1];
  await act(store, map.id, { type: 'restore-version', version: before.id, undo: true });
  assert.deepEqual((await store.versions.list(map.id)).versions[0].labels, ['change-undone']);
});

test('copies kept before version history existed survive the retention limits and keep their time', async () => {
  const { store, map } = await fixture({ versionLimits: { count: 2, bytes: 1e9, names: 10 } });
  for (const title of ['A', 'B', 'C']) await suggest(store, map, title);
  const preserved = path.join(store.directory, map.id, 'preserved');
  await mkdir(preserved);
  const old = JSON.parse(await readFile(store.file(map.id), 'utf8')); old.title = 'Only copy';
  await writeFile(path.join(preserved, '2020-01-02T03-04-05-678Z-abcdef0123456789.json'), JSON.stringify(old, null, 2));
  const restarted = new Store(store.directory, { versionLimits: { count: 2, bytes: 1e9, names: 10 } });
  await restarted.recover();
  await suggest(restarted, map, 'D');
  const kept = (await restarted.versions.list(map.id)).versions.find(v => v.labels.includes('preserved'));
  assert.ok(kept, 'the imported copy is not pruned');
  assert.equal(kept.at, '2020-01-02T03:04:05.678Z');
  assert.equal((await restarted.versions.get(map.id, kept.id)).map.title, 'Only copy');
});

test('a version is recorded only once its change is saved', async () => {
  const { store, map } = await fixture();
  const record = store.versions.record.bind(store.versions);
  const seen = [];
  store.versions.record = async (saved, options) => { seen.push(JSON.parse(await readFile(store.file(saved.id), 'utf8')).revision === saved.revision); return record(saved, options); };
  await suggest(store, map, 'A');
  assert.deepEqual(seen, [true]);
});

test('a failure to record a version leaves the map saved and says so', async () => {
  const { store, map } = await fixture();
  store.versions.record = async () => { throw new Error('disk full'); };
  await assert.rejects(suggest(store, map, 'Still saved'), error => error.status === 500 && /Map saved, but this version could not be recorded/.test(error.message));
  assert.equal(JSON.parse(await readFile(store.file(map.id), 'utf8')).nodes.at(-1).title, 'Still saved');
});

// SEC-2: a versions folder committed as a link (a junction here, which needs no rights on Windows) is never
// written through: the change is saved, no version lands behind the link, and the save says why.
test('a versions folder that is a link gets no version written through it', async t => {
  const { dir, store, map } = await fixture();
  const versions = path.join(store.directory, map.id, 'versions'), outside = path.join(dir, 'outside');
  await rename(versions, outside);
  try { await symlink(outside, versions, 'junction'); } catch (error) { t.skip(`links cannot be made here (${error.code})`); return; }
  const before = (await readdir(outside)).sort();
  await assert.rejects(suggest(store, map, 'Still saved'), error => error.status === 500 && error.code === 'saved'
    && /this version could not be recorded: this map's versions folder is a link/.test(error.message) && !error.message.includes(outside));
  assert.equal(JSON.parse(await readFile(store.file(map.id), 'utf8')).nodes.at(-1).title, 'Still saved');
  await assert.rejects(store.versions.record(await store.get(map.id), { labels: ['before-restart'], name: 'Checkpoint', checkpoint: true }), /versions folder is a link/);
  assert.deepEqual((await readdir(outside)).sort(), before, 'nothing was written behind the link');
  // Nor is a version read or named through it (#147).
  const [id] = before.map(name => name.slice(0, -5));
  await assert.rejects(store.versions.get(map.id, id), error => error.status === 404);
  await assert.rejects(store.versions.name(map.id, id, 'Mine'), error => error.status === 404);
  assert.equal(JSON.parse(await readFile(path.join(outside, `${id}.json`), 'utf8')).name, undefined, 'the file behind the link is untouched');
});

// #147: a version file that is a link (to a version kept elsewhere) is never read, listed or named.
test('a version file that is a link is neither read nor named', async t => {
  const { dir, store, map } = await fixture();
  const folder = path.join(store.directory, map.id, 'versions'), [name] = await files(store, map.id), id = name.slice(0, -5);
  const elsewhere = path.join(dir, 'elsewhere.json');
  await rename(path.join(folder, name), elsewhere);
  try { await symlink(elsewhere, path.join(folder, name), 'file'); } catch (error) { t.skip(`file links cannot be made here (${error.code})`); return; }
  assert.deepEqual((await store.versions.list(map.id)).versions, []);
  await assert.rejects(store.versions.get(map.id, id), error => error.status === 404);
  // The scan that name() checks against is bypassed, as a swap between it and the read would be.
  const scan = store.versions.scan;
  store.versions.scan = async () => [{ id }];
  await assert.rejects(store.versions.name(map.id, id, 'Mine'), error => error.status === 404);
  store.versions.scan = scan;
  assert.equal(JSON.parse(await readFile(elsewhere, 'utf8')).name, undefined);
});

test('a damaged or newer version file is refused instead of restored', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test'); await store.fail(map.id, job.jobId, job.claimKey, 'Stopped for the test.');
  await suggest(store, map, 'A');
  const folder = path.join(store.directory, map.id, 'versions');
  const [latest] = (await store.versions.list(map.id)).versions;
  const record = JSON.parse(await readFile(path.join(folder, `${latest.id}.json`), 'utf8'));
  const damaged = structuredClone(record); damaged.map.title = 'Damaged'; for (const node of damaged.map.nodes) delete node.questions;
  await writeFile(path.join(folder, '20991231T000000000Z-dddddd.json'), JSON.stringify(damaged));
  const newer = structuredClone(record); newer.version = 2; newer.map.title = 'Newer';
  await writeFile(path.join(folder, '20991231T000000001Z-eeeeee.json'), JSON.stringify(newer));
  const before = await readFile(store.file(map.id), 'utf8');
  await assert.rejects(act(store, map.id, { type: 'restore-version', version: '20991231T000000000Z-dddddd' }), error => error.status === 409 && /damaged/.test(error.message));
  await assert.rejects(act(store, map.id, { type: 'restore-version', version: '20991231T000000001Z-eeeeee' }), error => error.status === 409 && /newer version/.test(error.message));
  await assert.rejects(store.versions.get(map.id, '20991231T000000002Z-ffffff'), error => error.status === 404);
  assert.equal(await readFile(store.file(map.id), 'utf8'), before);
});

test('a preview names the revision it compared, so a restore after later changes is refused', async () => {
  const { store, map } = await fixture();
  const first = (await store.versions.list(map.id)).versions[0];
  const job = await store.claim('test'); await store.fail(map.id, job.jobId, job.claimKey, 'Stopped for the test.');
  const preview = await store.versions.preview(map.id, first.id);
  assert.equal(preview.revision, (await store.get(map.id)).revision);
  await suggest(store, map, 'Added after the preview');
  await assert.rejects(store.action(map.id, { type: 'restore-version', version: first.id, expectedRevision: preview.revision }), error => error.status === 409);
});

test('restoring keeps today’s position where there is one and the version’s position otherwise', async () => {
  const { store, map } = await fixture();
  const job = await store.claim('test'); await store.fail(map.id, job.jobId, job.claimKey, 'Stopped for the test.');
  await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 5, y: 5 });
  let saved = await suggest(store, map, 'Placed');
  const child = saved.nodes[1].id;
  await act(store, map.id, { type: 'position', nodeId: child, x: 40, y: 40 });
  saved = await act(store, map.id, { type: 'suggest', nodeId: map.rootId, title: 'Recorded with positions', body: 'Snapshot carries positions.' });
  const withPositions = (await store.versions.list(map.id)).versions[0];
  await act(store, map.id, { type: 'restore-version', version: (await store.versions.list(map.id)).versions.at(-1).id });
  await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 99, y: 99 });
  const restored = await act(store, map.id, { type: 'restore-version', version: withPositions.id });
  assert.deepEqual(restored.view.positions[map.rootId], { x: 99, y: 99 }, 'today wins');
  assert.deepEqual(restored.view.positions[child], { x: 40, y: 40 }, 'the version fills in ideas that have no position today');
});

test('a contributor who saved once long ago does not stop history being trimmed', async () => {
  const { store, map } = await fixture({ versionLimits: { count: 10, bytes: 1e9, names: 10 } });
  await act(store, map.id, { type: 'suggest', nodeId: map.rootId, title: 'From A', body: 'x' }, { name: 'A' });
  for (let i = 0; i < 40; i++) await act(store, map.id, { type: 'suggest', nodeId: map.rootId, title: `From B ${i}`, body: 'x' }, { name: 'B' });
  const { versions } = await store.versions.list(map.id);
  assert.ok(versions.some(v => v.author === 'A') && versions.some(v => v.author === 'B'), 'both contributors are recorded, and the Undo of A still has its version');
  assert.ok(versions.length <= 14, `${versions.length} versions kept`);
});

test('the header cache keeps headers only, reuses them, and lets go of files no longer on disk', async () => {
  const { store, map } = await fixture();
  await suggest(store, map, 'Second'); await suggest(store, map, 'Third');
  const { versions } = store, folder = path.join(store.directory, map.id, 'versions');
  const cached = () => versions.headers.get(folder) ?? new Map();
  const listed = (await versions.list(map.id)).versions;
  assert.equal(listed.length, 3);
  assert.equal(cached().size, 3);
  for (const entry of cached().values()) {
    assert.deepEqual(Object.keys(entry).sort(), ['header', 'mtimeMs', 'size'], 'only the header and what it is checked by');
    assert.equal(entry.record, undefined, 'no parsed version record is cached');
  }
  // A second scan of unchanged files reads none of them again: every entry is the one already cached.
  const first = new Map(cached());
  await versions.list(map.id);
  for (const [file, entry] of cached()) assert.equal(entry, first.get(file), `${path.basename(file)} was not read again`);
  // A file removed outside Explore (a checkout, a clean, by hand) is let go on the next scan.
  await rm(path.join(folder, `${listed.at(-1).id}.json`));
  assert.equal((await versions.list(map.id)).versions.length, 2);
  assert.deepEqual([...cached().keys()].sort(), listed.slice(0, 2).map(version => path.join(folder, `${version.id}.json`)).sort());
  // So is the whole folder when it goes.
  await rm(folder, { recursive: true });
  assert.deepEqual((await versions.list(map.id)).versions, []);
  assert.equal(versions.headers.has(folder), false);
});

test('the header cache keeps the most recently scanned history folders within its cap', async () => {
  const { store, map } = await fixture();
  const second = await store.create({ title: 'Second map', idea: 'Another idea.' });
  const third = await store.create({ title: 'Third map', idea: 'A third idea.' });
  const { versions } = store, folderOf = mapId => path.join(store.directory, mapId, 'versions');
  versions.folderCap = 2;
  for (const id of [map.id, second.id, third.id]) await versions.list(id);
  assert.deepEqual([...versions.headers.keys()], [second.id, third.id].map(folderOf), 'the least recently scanned folder goes');
  await versions.list(second.id);
  await versions.list(map.id);
  assert.deepEqual([...versions.headers.keys()], [second.id, map.id].map(folderOf));
  assert.equal((await versions.list(third.id)).versions.length, 1, 'a folder no longer cached is read again');
});

test('a version file no version can be read from is cached with its problem and no header', async () => {
  const { store, map } = await fixture();
  const folder = path.join(store.directory, map.id, 'versions'), file = path.join(folder, '20200101T000000000Z-dead00.json');
  await writeFile(file, '{ not json');
  assert.equal((await store.versions.list(map.id)).unusable.length, 1);
  const entry = store.versions.headers.get(folder).get(file);
  assert.equal(entry.header, null); assert.ok(entry.problem);
  assert.deepEqual(Object.keys(entry).sort(), ['header', 'mtimeMs', 'problem', 'size']);
});

// Pruning lets go of a version only by the rule in `removable`, so it never changes what Undo does.
test('pruning never lets go of a version newer than the deepest Undo target', () => {
  // Newest first: X undid a change; then four changes by Y; X's cancelled change; X's change; Z's change; older ones.
  const v = (id, author, labels = ['suggested']) => ({ id, author, labels });
  const versions = [v('v0', 'X', ['change-undone']), v('v1', 'Y'), v('v2', 'Y'), v('v3', 'Y'), v('v4', 'Y'), v('v5', 'X'), v('v6', 'X'), v('v7', 'Z'), v('v8', 'Z'), v('v9', 'Z')];
  const ids = removable(versions, { keepNewest: 5 }).map(version => version.id);
  // X's Undo walks past Y's changes and X's cancelled change to restore v7; Z's own Undo restores v8.
  assert.deepEqual(ids, ['v9'], 'everything Undo walks or restores, for anyone, is kept');
});

test('pruning keeps the versions a contributor\'s Undo looked at, even when it found nothing to restore', () => {
  const v = (id, author, labels = ['suggested'], name) => ({ id, author, labels, ...(name ? { name } : {}) });
  // W named a change, then undid it, and saved nothing else; both are older than the newest five.
  const versions = [v('b0', 'B'), v('b1', 'B'), v('b2', 'B'), v('b3', 'B'), v('b4', 'B'), v('b5', 'B'), v('w0', 'W', ['change-undone']), v('w1', 'W', ['suggested'], 'Named'), v('b6', 'B'), v('b7', 'B')];
  assert.ok(!removable(versions, { keepNewest: 5 }).some(version => version.id === 'w0'), 'removing it would change what the Undo of W does');
});

// The Storage dialog and its manual cleanup were removed (#362): automatic pruning is the only retention control.
test('the server has no storage routes, dialog or rail button', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const app = await startServer({ workspace: await mkdtemp(path.join(root, 'no-storage-')), port: 0 });
  try {
    const token = await browserToken(app), headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${app.address}/api/storage`, { headers })).status, 404);
    for (const route of ['/api/storage/preview', '/api/storage/clean']) assert.equal((await fetch(`${app.address}${route}`, { method: 'POST', headers, body: '{}' })).status, 404, route);
    for (const asset of ['/storage-dialog.js', '/history-limits.js']) assert.equal((await fetch(`${app.address}${asset}`)).status, 404, asset);
    assert.doesNotMatch(await (await fetch(`${app.address}/`)).text(), /storage-open|storage-dialog/);
  } finally { await app.close(); }
});
