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
    assert.deepEqual(result.bridge.scopes, [{ mapId: a.id, worker: 'worker-a', listening: true, minutesLeft: 2 }], 'with how long its window has left (#165)');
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
// The clock is moved forward rather than waited for. A waiting poll sleeps until a save (#151), so a save to another
// map wakes it to notice its deadline has passed.
test('a long poll waits as asked, up to 300 seconds, and presence stays live while it waits', async t => {
  const { app, get } = await fixture();
  const a = await app.store.create({ title: 'Map A', idea: 'Explore map A.' });
  await app.store.claim('setup', a.id); // Nothing left to claim on A.
  const realNow = Date.now; let offset = 0;
  t.mock.method(Date, 'now', () => realNow() + offset);
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  const wakeUp = title => app.store.create({ title, idea: 'A save elsewhere.' });
  try {
    const long = get(`/next?worker=long-poll&map=${a.id}&wait=40`);
    await settle();
    offset = 45000; // Past the 40-second presence expiry since the poll began, though nothing has woken the poll.
    assert.equal((await get('/maps')).bridge.listening, true, 'presence stays live during a 40-second poll');
    await wakeUp('Map B');
    const idle = await long;
    assert.equal(idle.idle, true); assert.ok(idle.waitedSeconds >= 40 && idle.waitedSeconds <= 47, `waited ${idle.waitedSeconds}`);
    assert.equal(idle.clamped, undefined);
    const clamped = get(`/next?worker=long-poll&map=${a.id}&wait=400`);
    await settle(); offset += 301000; await wakeUp('Map C');
    const reply = await clamped;
    assert.equal(reply.clamped, true); assert.equal(reply.wait, 300); assert.ok(reply.waitedSeconds >= 300);
    assert.equal((await get(`/next?worker=long-poll&map=${a.id}&wait=0`)).waitedSeconds, 0);
  } finally { await app.close(); }
});

// #151: a waiting poll wakes as soon as work is saved, not on a timer, and one whose client leaves or whose server
// closes ends at once and leaves no timer behind. Each sleeping poll holds one timer and one close handler, counted by
// `app.waiting()`, so the checks read the server's own state rather than every timer in the process.
test('a waiting poll wakes on the save that queues work, and ends at once when its client leaves or the server closes', async () => {
  const { app, get } = await fixture();
  const until = async (ready, what) => {
    const deadline = Date.now() + 3000;
    while (!ready()) { assert.ok(Date.now() < deadline, what); await new Promise(resolve => setTimeout(resolve, 10)); }
  };
  try {
    let a = await app.store.create({ title: 'Map A', idea: 'Explore map A.' });
    const initial = await app.store.claim('setup', a.id);
    a = await app.store.complete(a.id, initial.jobId, initial.claimKey, {
      summary: 'The framing is complete.', body: 'One direction remains.', suggestions: [{ title: 'Next', body: 'When chosen.' }],
    });
    const waiting = get(`/next?map=${a.id}&worker=quick&wait=60`);
    await until(() => app.waiting() === 1, 'the poll should go to sleep');
    await app.store.action(a.id, { type: 'activate', nodeId: a.nodes[1].id, expectedRevision: a.revision });
    const savedAt = Date.now();
    assert.equal((await waiting).mapId, a.id);
    // Only "woken by the save" has to be told apart from "woken by the 5-second backstop".
    assert.ok(Date.now() - savedAt < 2500, `woke ${Date.now() - savedAt} ms after the save`);
    assert.equal(app.waiting(), 0);

    const leaving = new AbortController();
    const abandoned = fetch(`${app.address}/api/next?map=${a.id}&worker=leaving&wait=60`, { headers: { Authorization: `Bearer ${app.token}` }, signal: leaving.signal }).catch(() => 'aborted');
    await until(() => app.waiting() === 1, 'the poll should be waiting on its backstop timer');
    leaving.abort(); assert.equal(await abandoned, 'aborted');
    await until(() => app.waiting() === 0, 'the abandoned poll should leave no timer');

    const pending = get(`/next?map=${a.id}&worker=closing&wait=60`).catch(() => 'closed');
    await until(() => app.waiting() === 1, 'the poll should go to sleep before the server closes');
    const closingAt = Date.now(); await app.close();
    assert.ok(Date.now() - closingAt < 2000, 'close does not wait for the poll'); await pending;
    assert.equal(app.waiting(), 0, 'the closed poll left no timer');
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
