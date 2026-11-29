import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rename, rm, symlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { Store } from '../skills/explore/scripts/store.mjs';
import { runDoctor } from '../skills/explore/scripts/doctor.mjs';
import { recoverHtml } from '../skills/explore/assets/recover-dialog.js';
import { versionLabel } from '../skills/explore/assets/workspace-view.js';
import { testRoot } from './helpers/temp.mjs';
import { browserToken } from './helpers/browser.mjs';

// Recovery tools (J2, #44). Illustrative maps under .test-output, never ideas/.
async function workspace() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'recovery-'));
  const app = await startServer({ workspace: dir, port: 0 });
  return { dir, app, ...await client(app) };
}
// Authenticated API calls to a running server.
async function client(app) {
  const token = await browserToken(app); // Copying a version out is the user's (#145).
  const call = async (route, body) => {
    const response = await fetch(`${app.address}/api${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  return { token, call };
}
const anyPath = /[A-Za-z]:\\|\/Users\/|\/home\/|\.test-output/;
// Every file in a folder and its bytes' hash, to prove nothing in it changed.
async function fingerprint(folder) {
  const out = {};
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    out[path.relative(folder, file)] = createHash('sha256').update(await readFile(file)).digest('hex');
  }
  return out;
}
// A map with a few saved versions, one of them while work was queued.
async function versioned(app) {
  let map = await app.store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const job = await app.store.claim('test', map.id); await app.store.complete(map.id, job.jobId, job.claimKey, { summary: 'Offline first.', body: 'Findings.' });
  map = await app.store.get(map.id);
  map = await app.store.action(map.id, { expectedRevision: map.revision, type: 'suggest', nodeId: map.rootId, title: 'Sync', body: 'How notes sync.' });
  map = await app.store.action(map.id, { expectedRevision: map.revision, type: 'activate', nodeId: map.nodes[1].id });
  return map;
}

test('a damaged map never stops the workspace: its versions list, preview and copy out, and its folder is untouched', async () => {
  const { dir, app, call } = await workspace();
  try {
    const damaged = await versioned(app), healthy = await app.store.create({ title: 'Garden plan', idea: 'A shared allotment.' });
    const folder = path.join(dir, 'ideas', damaged.id);
    await writeFile(path.join(folder, 'map.json'), '{ "this is": not json');
    const before = await fingerprint(folder);
    const listed = (await call('/maps?archived=include')).body.maps;
    assert.deepEqual(listed.find(map => map.id === damaged.id), { id: damaged.id, unreadable: true, problem: 'invalid-json' });
    assert.equal((await call(`/maps/${healthy.id}`)).status, 200, 'other maps still open');
    const { versions } = (await call(`/maps/${damaged.id}/versions`)).body;
    assert.ok(versions.length >= 3); assert.ok(versions.every(version => !version.problem));
    const queued = versions.find(version => version.labels.includes('activated'));
    const preview = (await call(`/maps/${damaged.id}/versions/${queued.id}`)).body;
    assert.equal(preview.damaged, true); assert.equal(preview.map.nodes.length, 2);
    const copy = await call('/recover-copy', { mapId: damaged.id, version: queued.id });
    assert.equal(copy.status, 200); assert.notEqual(copy.body.recovered, damaged.id);
    const opened = (await call(`/maps/${copy.body.recovered}`)).body;
    assert.deepEqual(opened.recoveredFrom, { mapId: damaged.id, version: queued.id, revision: queued.revision });
    assert.match(opened.title, /\(recovered\)$/);
    assert.ok(!opened.jobs.some(job => ['queued', 'running'].includes(job.status)), 'no queued or running work in the copy');
    assert.ok(!opened.nodes.some(node => ['queued', 'running'].includes(node.status)));
    assert.equal(opened.library, undefined); assert.ok(!JSON.stringify(opened.jobs).includes('claimHash'));
    assert.match(opened.jobs.find(job => job.status === 'interrupted').error, /^Recovered/);
    assert.equal(versionLabel((await call(`/maps/${copy.body.recovered}/versions`)).body.versions[0]), 'Recovered from a version');
    assert.deepEqual(await fingerprint(folder), before, 'the damaged map’s files are byte-for-byte unchanged');
  } finally { await app.close(); }
});

test('a server starts with a damaged map, and the doctor names it', async () => {
  const { dir, app } = await workspace();
  const map = await app.store.create({ title: 'Field notebook', idea: 'Notes.' });
  await app.close();
  await writeFile(path.join(dir, 'ideas', map.id, 'map.json'), '<<<<<<< ours\n{}\n=======\n{}\n>>>>>>> theirs\n');
  const again = await startServer({ workspace: dir, port: 0 });
  try {
    const report = JSON.parse((await runDoctor({ workspace: dir })).stdout);
    const check = report.checks.find(entry => entry.name === 'damaged-maps');
    assert.equal(check.status, 'warning'); assert.match(check.message, new RegExp(`${map.id} \\(conflict-markers\\)`));
    assert.deepEqual(report.damagedMaps, [{ id: map.id, problem: 'conflict-markers' }]);
  } finally { await again.close(); }
});

// A failure as the file system reports it: its message holds the absolute path of the file it could not write.
const writeFailure = file => Object.assign(new Error(`ENOENT: no such file or directory, open '${file}'`), { code: 'ENOENT' });

test('a map whose views cannot be written never stops the server: the others are regenerated, and the list and the doctor name it', async () => {
  const { dir, app } = await workspace();
  const bad = await app.store.create({ title: 'Field notebook', idea: 'Notes.' }), good = await app.store.create({ title: 'Garden plan', idea: 'A shared allotment.' });
  const claimed = await app.store.claim('test', bad.id);
  await app.store.complete(bad.id, claimed.jobId, claimed.claimKey, { summary: 'Offline first.', body: 'Findings.' });
  const settled = await app.store.get(bad.id);
  await app.store.action(bad.id, { expectedRevision: settled.revision, type: 'archive', archived: true }); // Archived, so doctor must ask for archived maps.
  await app.close();
  const readme = path.join(dir, 'ideas', good.id, 'README.md');
  await writeFile(readme, 'An old view.');
  const project = Store.prototype.project;
  Store.prototype.project = async function (map, ...rest) {
    if (map.id === bad.id) throw writeFailure(path.join(this.directory, map.id, 'nodes', `${map.rootId}.md`));
    return project.call(this, map, ...rest);
  };
  let again;
  try {
    again = await startServer({ workspace: dir, port: 0 });
    assert.notEqual(await readFile(readme, 'utf8'), 'An old view.', 'the good map’s views are regenerated');
    const { call } = await client(again);
    const listed = (await call('/maps?archived=include')).body.maps;
    assert.deepEqual(listed.map(map => map.id).sort(), [bad.id, good.id].sort());
    const failed = listed.find(map => map.id === bad.id);
    assert.equal(failed.viewsFailed, true); assert.equal(failed.title, 'Field notebook', 'still listed as a map that opens');
    assert.match(failed.viewProblem, /ENOENT/); assert.doesNotMatch(failed.viewProblem, anyPath);
    assert.equal(listed.find(map => map.id === good.id).viewsFailed, undefined);
    const report = JSON.parse((await runDoctor({ workspace: dir })).stdout);
    const check = report.checks.find(entry => entry.name === 'views-failed');
    assert.equal(check.status, 'warning'); assert.doesNotMatch(check.message, anyPath);
    assert.match(check.message, new RegExp(`${bad.id}: a view could not be written \\(ENOENT\\)`));
    assert.deepEqual(report.viewsFailed.map(map => map.id), [bad.id]);
    assert.equal(report.savedMaps, 2, 'archived maps count too');
    assert.equal((await call(`/maps/${bad.id}`)).status, 200, 'its map.json still opens');
  } finally { Store.prototype.project = project; await again?.close(); }
});

test('a map start-up cannot check is named for what happened, and start-up goes on', async () => {
  const { dir, app } = await workspace();
  const stuck = await app.store.create({ title: 'Field notebook', idea: 'Notes.' }), good = await app.store.create({ title: 'Garden plan', idea: 'A shared allotment.' });
  const running = await app.store.claim('test', stuck.id); // Running work makes start-up save the map.
  await app.close();
  const save = Store.prototype.save;
  Store.prototype.save = async function (map, ...rest) {
    if (map.id === stuck.id) throw Object.assign(new Error(`EACCES: permission denied, open '${this.file(map.id)}'`), { code: 'EACCES' });
    return save.call(this, map, ...rest);
  };
  let again;
  try {
    again = await startServer({ workspace: dir, port: 0 });
    const listed = (await again.store.list()).find(map => map.id === stuck.id);
    assert.equal(listed.viewsFailed, true);
    assert.equal(listed.viewProblem, 'start-up could not check it, so its views and any running work were left as they were (EACCES)');
    assert.equal((await again.store.get(stuck.id)).jobs.find(job => job.id === running.jobId).status, 'running', 'as the problem says');
    const check = JSON.parse((await runDoctor({ workspace: dir })).stdout).checks.find(entry => entry.name === 'views-failed');
    assert.equal(check.message, `These maps had a problem with their readable views: ${stuck.id}: ${listed.viewProblem}. Their views are written again at their next change or server restart.`);
    assert.equal((await again.store.list()).find(map => map.id === good.id).viewsFailed, undefined);
  } finally { Store.prototype.save = save; await again?.close(); }
});

// Shapes the validator lets through but the views cannot show (CORE-1). Validation will never cover every
// future field, so startup must not depend on it.
for (const [name, change] of [
  ['an earlier-answers list that is text', node => { node.questions = [{ id: 'q-1', text: 't', answer: 'a', previousAnswers: 'x' }]; }],
  ['options that are text', node => { node.options = 'x'; }],
  ['review causes that are text', node => { node.reviewCauses = 'x'; node.stale = true; }],
]) {
  test(`a server starts beside a map with ${name}, and the healthy map opens, edits and claims`, async () => {
    const { dir, app } = await workspace();
    const odd = await app.store.create({ title: 'Field notebook', idea: 'Notes.' }), healthy = await app.store.create({ title: 'Garden plan', idea: 'A shared allotment.' });
    await app.close();
    const file = path.join(dir, 'ideas', odd.id, 'map.json'), saved = JSON.parse(await readFile(file, 'utf8'));
    change(saved.nodes[0]); await writeFile(file, JSON.stringify(saved, null, 2));
    const again = await startServer({ workspace: dir, port: 0 });
    try {
      const { call } = await client(again);
      const listed = (await call('/maps?archived=include')).body.maps;
      assert.deepEqual(listed.map(map => map.id).sort(), [odd.id, healthy.id].sort());
      const oddListed = listed.find(map => map.id === odd.id);
      assert.ok(oddListed.viewsFailed || oddListed.unreadable, 'named, whether its views failed or validation refuses it (#194)');
      const opened = await call(`/maps/${healthy.id}`);
      assert.equal(opened.status, 200);
      const edited = await call(`/maps/${healthy.id}/action`, { expectedRevision: opened.body.revision, type: 'suggest', nodeId: healthy.rootId, title: 'Beds', body: 'Who waters which bed.' });
      assert.equal(edited.status, 200); assert.equal(edited.body.nodes.at(-1).title, 'Beds');
      const packet = await again.store.claim('test', healthy.id);
      assert.ok(packet?.claimKey, 'the healthy map’s work is claimed');
    } finally { await again.close(); }
  });
}

test('a claim whose views fail after its save still hands over the packet, and its key delivers', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'claim-views-')), 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const project = store.project;
  store.project = async saved => { store.project = project; throw writeFailure(path.join(store.directory, saved.id, 'README.md')); };
  const packet = await store.claim('test', map.id);
  assert.ok(packet.claimKey); assert.equal(packet.mapRevision, (await store.get(map.id)).revision);
  assert.deepEqual(packet.warnings.map(warning => warning.code), ['saved-with-problem']);
  assert.doesNotMatch(packet.warnings[0].message, anyPath);
  assert.equal((await store.get(map.id)).jobs.find(job => job.id === packet.jobId).status, 'running');
  assert.equal((await store.list()).find(item => item.id === map.id).viewsFailed, true);
  const delivered = await store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'Offline first.', body: 'Findings.' });
  assert.equal(delivered.jobs.find(job => job.id === packet.jobId).status, 'completed');
  assert.equal((await store.list()).find(item => item.id === map.id).viewsFailed, undefined, 'cleared once its views are written again');
});

test('a claim goes on past work it fails while the map’s views cannot be written', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'claim-views-')), 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const saved = await store.get(map.id); // Work whose idea is gone comes first: claiming fails it and saves.
  saved.jobs.unshift({ id: 'job-0000dead', nodeId: 'node-gone0000', status: 'queued', reason: 'Old work.', createdAt: new Date().toISOString() });
  await writeFile(store.file(map.id), JSON.stringify(saved, null, 2));
  await store.action(map.id, { type: 'run-here', jobId: 'job-0000dead', expectedRevision: (await store.get(map.id)).revision }); // Pulled work runs once chosen here (SEC-5).
  store.project = async () => { throw writeFailure(path.join(store.directory, map.id, 'README.md')); };
  const packet = await store.claim('test', map.id);
  assert.ok(packet.claimKey, 'the next job is still claimed');
  assert.deepEqual(packet.warnings.map(warning => warning.code), ['saved-with-problem']);
  const after = await store.get(map.id);
  assert.equal(after.jobs.find(job => job.id === 'job-0000dead').status, 'failed');
  assert.equal(after.jobs.find(job => job.id === packet.jobId).status, 'running');
});

test('a view that cannot be written is named by its idea, never by a path', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(root, 'view-error-')), 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const view = path.join(store.directory, map.id, 'nodes', `${map.rootId}.md`);
  await rm(view); await mkdir(view); // A folder where the view should go: writing it fails.
  await assert.rejects(store.action(map.id, { expectedRevision: map.revision, type: 'suggest', nodeId: map.rootId, title: 'Sync', body: 'How notes sync.' }), error => {
    assert.equal(error.code, 'saved'); assert.equal(error.status, 500);
    assert.match(error.message, new RegExp(`view of ${map.rootId}`)); assert.doesNotMatch(error.message, anyPath);
    return true;
  });
  assert.equal((await store.get(map.id)).nodes.at(-1).title, 'Sync', 'the change itself is saved');
});

test('versions that cannot be used are listed with a reason and refused, and a newer format is never rewritten', async () => {
  const { dir, app, call } = await workspace();
  try {
    const map = await versioned(app), folder = path.join(dir, 'ideas', map.id, 'versions');
    const [good] = (await call(`/maps/${map.id}/versions`)).body.versions;
    const record = JSON.parse(await readFile(path.join(folder, `${good.id}.json`), 'utf8'));
    const brokenId = '20200101T000000000Z-abcdef', badMapId = '20200102T000000000Z-abcdef';
    await writeFile(path.join(folder, `${brokenId}.json`), '<<<<<<< ours\n{}\n=======\n');
    await writeFile(path.join(folder, `${badMapId}.json`), JSON.stringify({ ...record, at: '2020-01-02T00:00:00.000Z', map: { ...record.map, nodes: [null] } }));
    const listed = (await call(`/maps/${map.id}/versions`)).body;
    assert.deepEqual(listed.unusable, [{ id: brokenId, problem: 'conflict-markers' }]);
    assert.equal(listed.versions.find(version => version.id === badMapId).problem, 'invalid-map');
    const refused = await call('/recover-copy', { mapId: map.id, version: badMapId });
    assert.equal(refused.status, 409); assert.equal(refused.body.error, 'This version’s map is missing required parts or belongs to another folder, so it cannot be copied.'); assert.doesNotMatch(JSON.stringify(refused.body), /[A-Za-z]:\\|\/Users\/|\.test-output/, 'no paths in errors');
    assert.equal((await call('/recover-copy', { mapId: map.id, version: 'nope' })).status, 404);
    // A map saved by a newer Explore is read for recovery but never written.
    const file = path.join(dir, 'ideas', map.id, 'map.json'), newer = JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), schemaVersion: 2 });
    await writeFile(file, newer);
    await call('/maps?archived=include'); await call(`/maps/${map.id}/versions`);
    assert.equal((await call('/recover-copy', { mapId: map.id, version: good.id })).status, 200);
    assert.equal(await readFile(file, 'utf8'), newer);
    assert.equal((await call(`/maps/${'map-'.padEnd(70, 'a')}/versions`)).status, 404, 'an ID no map can have');
  } finally { await app.close(); }
});

test('a healthy map can copy a version out too, and the copy is its own map', async () => {
  const { app, call } = await workspace();
  try {
    const map = await versioned(app), [latest] = (await call(`/maps/${map.id}/versions`)).body.versions;
    const before = (await call(`/maps/${map.id}`)).body.revision;
    const copy = await call('/recover-copy', { mapId: map.id, version: latest.id });
    assert.equal(copy.status, 200); assert.equal((await call(`/maps/${map.id}`)).body.revision, before, 'the original is not changed');
    assert.notEqual(copy.body.recovered, map.id); assert.equal((await call(`/maps/${copy.body.recovered}`)).status, 200, 'the copy opens');
  } finally { await app.close(); }
});

test('the recovery list offers Preview and Copy only for usable versions, and says why the others cannot be used', () => {
  const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const html = recoverHtml({ mapId: 'map-0000000a', problem: 'invalid-json', versions: [{ id: 'v1', at: '2026-11-02T10:00:00.000Z', revision: 4, labels: ['suggested'] }, { id: 'v2', at: '2026-11-01T10:00:00.000Z', revision: 3, labels: ['result'], problem: 'invalid-map' }], unusable: [{ id: 'v0', problem: 'conflict-markers' }] }, { esc });
  assert.match(html, /cannot be opened/); assert.match(html, /copying never changes this map’s own files/);
  assert.match(html, /data-recover-preview="v1"/); assert.match(html, /data-recover-copy="v1"/);
  assert.doesNotMatch(html, /data-recover-preview="v2"|data-recover-copy="v2"|data-recover-copy="v0"/);
  assert.match(html, /revision 3[^<]*<\/strong>[\s\S]*?Cannot be used/); assert.match(html, /Cannot be used: unresolved Git conflict/);
});

test('version files are checked before anything shows them: a text revision, a newer format and a linked folder', async t => {
  const { dir, app, call } = await workspace();
  try {
    const map = await versioned(app), folder = path.join(dir, 'ideas', map.id, 'versions');
    const [good] = (await call(`/maps/${map.id}/versions`)).body.versions;
    const record = JSON.parse(await readFile(path.join(folder, `${good.id}.json`), 'utf8'));
    await writeFile(path.join(folder, '20200101T000000000Z-aaaaaa.json'), JSON.stringify({ ...record, revision: '<img src=x onerror=alert(1)>' }));
    await writeFile(path.join(folder, '20200102T000000000Z-aaaaaa.json'), JSON.stringify({ ...record, version: 2 }));
    const listed = (await call(`/maps/${map.id}/versions`)).body;
    assert.ok(listed.versions.every(version => Number.isSafeInteger(version.revision)));
    assert.deepEqual(listed.unusable, [{ id: '20200102T000000000Z-aaaaaa', problem: 'unsupported-version' }, { id: '20200101T000000000Z-aaaaaa', problem: 'invalid-version' }]);
    // What the list rejects, a direct request refuses too.
    assert.equal((await call(`/maps/${map.id}/versions/20200101T000000000Z-aaaaaa`)).status, 404);
    assert.equal((await call('/recover-copy', { mapId: map.id, version: '20200101T000000000Z-aaaaaa' })).status, 404);
    assert.equal((await call('/recover-copy', { mapId: map.id, version: '20200102T000000000Z-aaaaaa' })).status, 409);
    // A history folder that is a link is never read, so nothing behind it is offered.
    const outside = path.join(dir, 'outside'); await rename(folder, outside);
    try { await symlink(outside, folder, 'junction'); } catch { t.skip('Links cannot be made here.'); return; }
    const linked = (await call(`/maps/${map.id}/versions`)).body;
    assert.deepEqual([linked.versions, linked.unusable], [[], []]);
  } finally { await app.close(); }
});

test('a version is usable by the rule that opens a map, so what the list offers can be copied', async () => {
  const { dir, app, call } = await workspace();
  try {
    const map = await versioned(app), folder = path.join(dir, 'ideas', map.id, 'versions');
    const [good] = (await call(`/maps/${map.id}/versions`)).body.versions;
    const record = JSON.parse(await readFile(path.join(folder, `${good.id}.json`), 'utf8'));
    record.map.nodes[0].sources = [{ title: 'Archive', url: 'ftp://example.org/notes', note: 'An old link.' }];
    record.map.title = 'T'.repeat(100);
    const id = '20200103T000000000Z-aaaaaa';
    await writeFile(path.join(folder, `${id}.json`), JSON.stringify({ ...record, at: '2020-01-03T00:00:00.000Z' }));
    const listed = (await call(`/maps/${map.id}/versions`)).body.versions.find(version => version.id === id);
    assert.equal(listed.problem, undefined);
    const copy = await call('/recover-copy', { mapId: map.id, version: id });
    assert.equal(copy.status, 200);
    const title = (await call(`/maps/${copy.body.recovered}`)).body.title;
    assert.ok(title.length <= 100); assert.match(title, / \(recovered\)$/);
  } finally { await app.close(); }
});

test('the recovery list escapes everything it shows', () => {
  const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const html = recoverHtml({ versions: [{ id: 'v"1', at: '2026-11-02T10:00:00.000Z', revision: '<img src=x onerror=alert(1)>', labels: [], name: '<b>x</b>' }], unusable: [] }, { esc });
  assert.doesNotMatch(html, /<img|<b>/); assert.match(html, /&lt;img/); assert.match(html, /data-recover-copy="v&quot;1"/);
});
