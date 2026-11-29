import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { inspectLock, lockIsFree, startGraceMs } from '../skills/explore/scripts/server-lock.mjs';
import { diagnose, runDoctor } from '../skills/explore/scripts/doctor.mjs';
import { testRoot } from './helpers/temp.mjs';

// CORE-22 (#212): after a crash and a reboot the lock's PID may belong to another program. The test runner's
// own PID stands in for that program: it is alive, but no Explore server for the workspace answers.
const temporary = async prefix => {
  const root = testRoot; await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, prefix));
};
const lockFile = workspace => path.join(workspace, '.explore', 'server.lock');
const backdate = async file => { const old = new Date(Date.now() - startGraceMs - 60_000); await utimes(file, old, old); };
// A lock left by a crashed server whose PID is now this live test process, written before the grace period.
// A connection, if given, records this workspace unless it names another.
const leftoverLock = async (workspace, connection) => {
  await mkdir(path.join(workspace, '.explore'), { recursive: true });
  await writeFile(lockFile(workspace), JSON.stringify({ pid: process.pid }));
  if (connection) await writeFile(path.join(workspace, '.explore', 'connection.json'), JSON.stringify({ workspace, ...connection }));
  await backdate(lockFile(workspace));
};
const listen = async handler => {
  const server = http.createServer(handler); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, address: `http://127.0.0.1:${server.address().port}` };
};
const closedPort = async () => { const { server, address } = await listen(() => {}); await new Promise(resolve => server.close(resolve)); return address; };

test('a lock whose live PID answers as no Explore server is stale, and starting replaces it', async () => {
  const workspace = await temporary('lock-reused-pid-');
  await leftoverLock(workspace);
  const lock = await inspectLock(workspace);
  assert.deepEqual(lock, { state: 'stale-reused-pid', pid: process.pid }); assert.ok(lockIsFree(lock));
  const before = (await stat(lockFile(workspace))).mtimeMs;
  const app = await startServer({ workspace, port: 0 });
  try {
    assert.ok((await stat(lockFile(workspace))).mtimeMs > before, 'the server wrote a new lock');
    assert.deepEqual(JSON.parse(await readFile(lockFile(workspace), 'utf8')), { pid: process.pid });
  } finally { await app.close(); }
});

test('a recorded address that is closed, not Explore, Explore for another workspace, or not on this machine does not hold the lock', async () => {
  const workspace = await temporary('lock-other-answer-');
  const other = await temporary('lock-other-workspace-');
  const notExplore = await listen((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<p>Another program</p>'); });
  const elsewhere = await startServer({ workspace: other, port: 0 });
  try {
    for (const address of [await closedPort(), notExplore.address, elsewhere.address, 'http://example.invalid:4317', 'http://127.0.0.1']) {
      await leftoverLock(workspace, { address });
      assert.equal((await inspectLock(workspace)).state, 'stale-reused-pid', address);
    }
  } finally { await elsewhere.close(); await new Promise(resolve => notExplore.server.close(resolve)); }
});

test('a live PID still holds the lock while its server starts, answers, or is too busy to answer', async () => {
  const workspace = await temporary('lock-held-');
  await leftoverLock(workspace);
  await writeFile(lockFile(workspace), JSON.stringify({ pid: process.pid })); // Just written: its server may not listen yet.
  assert.deepEqual(await inspectLock(workspace), { state: 'process-present', pid: process.pid });
  await assert.rejects(startServer({ workspace, port: 0 }), /already owns/);

  const busy = await listen(() => {}); // Accepts the connection but never answers within the probe's second.
  try {
    await leftoverLock(workspace, { address: busy.address });
    assert.equal((await inspectLock(workspace)).state, 'process-present');
    // A connection.json copied from another workspace is not probed, so even a busy address does not hold the lock.
    await leftoverLock(workspace, { address: busy.address, workspace: path.join(workspace, 'elsewhere') });
    assert.equal((await inspectLock(workspace)).state, 'stale-reused-pid');
  } finally { busy.server.closeAllConnections(); await new Promise(resolve => busy.server.close(resolve)); }

  const fresh = await temporary('lock-running-');
  const app = await startServer({ workspace: fresh, port: 0 });
  try {
    await backdate(lockFile(fresh)); // Past the grace period, only the server's answer keeps the lock held.
    assert.equal((await inspectLock(fresh)).state, 'process-present');
    await assert.rejects(startServer({ workspace: fresh, port: 0 }), /already owns/);
  } finally { await app.close(); }
});

test('doctor reports a stale lock from a reused PID and leaves it in place', async () => {
  const workspace = await temporary('lock-doctor-');
  await leftoverLock(workspace);
  const lockBefore = await stat(lockFile(workspace));
  const diagnosis = await diagnose({ workspace });
  assert.equal(diagnosis.lock.state, 'stale-reused-pid');
  const check = diagnosis.checks.find(item => item.name === 'lock');
  assert.equal(check.status, 'info'); assert.match(check.message, /No Explore server answers for this workspace.*stale.*Starting the server replaces it/s);
  assert.equal(JSON.parse((await runDoctor({ workspace, support: true })).stdout).lock.state, 'stale-reused-pid');
  assert.equal((await stat(lockFile(workspace))).mtimeMs, lockBefore.mtimeMs, 'doctor did not touch the lock');
  assert.deepEqual(JSON.parse(await readFile(lockFile(workspace), 'utf8')), { pid: process.pid });
});

test('a lock whose PID cannot be checked (EPERM) is held only while it is young or its server answers', async t => {
  const workspace = await temporary('lock-eperm-');
  const other = await temporary('lock-eperm-other-');
  const running = await startServer({ workspace: other, port: 0 }); // Started before process.kill is mocked.
  t.mock.method(process, 'kill', () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
  try {
    await leftoverLock(workspace); // Old, no connection.
    let lock = await inspectLock(workspace);
    assert.deepEqual(lock, { state: 'stale-reused-pid', pid: process.pid }); assert.ok(lockIsFree(lock));
    await writeFile(lockFile(workspace), JSON.stringify({ pid: process.pid })); // Fresh.
    lock = await inspectLock(workspace);
    assert.deepEqual(lock, { state: 'unknown', pid: process.pid }); assert.ok(!lockIsFree(lock));
    await backdate(lockFile(other)); // Old, but a real server for that workspace answers at the recorded address.
    lock = await inspectLock(other);
    assert.deepEqual(lock, { state: 'unknown', pid: process.pid }); assert.ok(!lockIsFree(lock));
  } finally { t.mock.restoreAll(); await running.close(); }
});
