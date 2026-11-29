import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { diagnose } from '../skills/explore/scripts/doctor.mjs';
import { testRoot } from './helpers/temp.mjs';

async function fixture() {
  const root = testRoot;
  await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'bridge-presence-'));
  const app = await startServer({ workspace, port: 0 });
  const headers = { Authorization: `Bearer ${app.token}` };
  const get = async route => {
    const response = await fetch(`${app.address}/api${route}`, { headers });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { app, workspace, get };
}

test('bridge presence identifies covered maps and preserves unscoped listeners', async () => {
  const { app, workspace, get } = await fixture();
  try {
    const a = await app.store.create({ title: 'Map A', idea: 'Explore map A.' });
    const b = await app.store.create({ title: 'Map B', idea: 'Explore map B.' });
    await get(`/next?map=${a.id}&worker=worker-a`);
    let result = await get('/maps');
    assert.equal(result.bridge.listening, true);
    assert.deepEqual(result.bridge.scopes, [{ mapId: a.id, worker: 'worker-a', listening: true }]);
    assert.equal(result.maps.find(map => map.id === b.id).pending, 1, 'a scoped listener leaves another map queued');
    const doctor = await diagnose({ workspace });
    assert.deepEqual(doctor.bridge.scopes, result.bridge.scopes);
    await get(`/next?map=${b.id}&worker=worker-b`);
    result = await get('/maps');
    assert.deepEqual(new Set(result.bridge.scopes.map(scope => scope.mapId)), new Set([a.id, b.id]));
    await get('/next?worker=all-maps');
    result = await get('/maps');
    assert.ok(result.bridge.scopes.some(scope => scope.mapId === null && scope.worker === 'all-maps'));
    assert.equal(result.bridge.worker, 'all-maps');
  } finally { await app.close(); }
});

test('expired listener scopes stop advertising coverage', async t => {
  const { app, get } = await fixture();
  try {
    await get('/next?worker=idle-worker');
    assert.equal((await get('/maps')).bridge.listening, true);
    const expired = Date.now() + 41000;
    t.mock.method(Date, 'now', () => expired);
    const { bridge } = await get('/maps');
    assert.equal(bridge.listening, false);
    assert.deepEqual(bridge.scopes, []);
  } finally { await app.close(); }
});

// AGENT-12: a poll may wait up to 300 seconds, says how long it waited, and keeps presence live throughout.
// The clock is moved forward rather than waited for; the poll loop still sleeps 500 ms between checks.
test('a long poll waits as asked, up to 300 seconds, and presence stays live while it waits', async t => {
  const { app, get } = await fixture();
  const realNow = Date.now; let offset = 0;
  t.mock.method(Date, 'now', () => realNow() + offset);
  const settle = () => new Promise(resolve => setTimeout(resolve, 700)); // Longer than one turn of the poll loop.
  try {
    const long = get('/next?worker=long-poll&wait=40');
    await settle();
    offset = 30000; await settle();
    offset = 45000; await settle(); // Past the 40-second presence expiry since the poll began.
    assert.equal((await get('/maps')).bridge.listening, true, 'presence stays live during a 40-second poll');
    const idle = await long;
    assert.equal(idle.idle, true); assert.ok(idle.waitedSeconds >= 40 && idle.waitedSeconds <= 47, `waited ${idle.waitedSeconds}`);
    assert.equal(idle.clamped, undefined);
    const clamped = get('/next?worker=long-poll&wait=400');
    await settle(); offset += 301000;
    const reply = await clamped;
    assert.equal(reply.clamped, true); assert.equal(reply.wait, 300); assert.ok(reply.waitedSeconds >= 300);
    assert.equal((await get('/next?worker=long-poll&wait=0')).waitedSeconds, 0);
  } finally { await app.close(); }
});

test('concurrent map waits keep their own worker identity', async () => {
  const { app, get } = await fixture();
  try {
    let a = await app.store.create({ title: 'Map A', idea: 'Explore map A.' });
    const initial = await app.store.claim('setup', a.id);
    a = await app.store.complete(a.id, initial.jobId, initial.claimKey, {
      summary: 'The initial framing is complete.', body: 'A separate direction remains available.',
      suggestions: [{ title: 'A next direction', body: 'Investigate when the user chooses it.' }],
    });
    const b = await app.store.create({ title: 'Map B', idea: 'Explore map B.' });
    const waiting = get(`/next?map=${a.id}&worker=worker-a&wait=2`);
    const deadline = Date.now() + 2000;
    while (!(await get('/maps')).bridge.scopes.some(scope => scope.mapId === a.id)) {
      assert.ok(Date.now() < deadline, 'the first worker should register its wait');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await get(`/next?map=${b.id}&worker=worker-b`);
    await app.store.action(a.id, { type: 'activate', nodeId: a.nodes[1].id, expectedRevision: a.revision });
    const claimed = await waiting;
    assert.equal(claimed.mapId, a.id);
    const saved = await app.store.get(a.id);
    assert.equal(saved.jobs.find(job => job.id === claimed.jobId).worker, 'worker-a');
  } finally { await app.close(); }
});
