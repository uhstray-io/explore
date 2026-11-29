import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { inspectLock, lockIsFree, startGraceMs, acquireLock, releaseLock } from '../skills/explore/scripts/server-lock.mjs';
import { diagnose, runDoctor } from '../skills/explore/scripts/doctor.mjs';
import { testRoot } from './helpers/temp.mjs';

// CORE-22 (#212): after a crash and a reboot the lock's PID may belong to another program. The test runner's
// own PID stands in for that program: it is alive, but no Explore server for the workspace answers.
const temporary = async prefix => {
  const root = testRoot; await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, prefix));
};
const lockFile = workspace => path.join(workspace, '.explore', 'server.lock');
// Moves a lock's start, and its file's time, to before the grace period.
const backdate = async file => {
  const old = new Date(Date.now() - startGraceMs - 60_000), lock = JSON.parse(await readFile(file, 'utf8'));
  if ('startedAt' in lock) await writeFile(file, JSON.stringify({ ...lock, startedAt: old.toISOString() }));
  await utimes(file, old, old);
};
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
    const lock = JSON.parse(await readFile(lockFile(workspace), 'utf8'));
    assert.deepEqual(Object.keys(lock).sort(), ['nonce', 'pid', 'startedAt']); assert.equal(lock.pid, process.pid);
    assert.match(lock.nonce, /^[0-9a-f]{32}$/); assert.ok(Math.abs(Date.parse(lock.startedAt) - Date.now()) < 60_000);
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

// #152: taking, replacing and releasing the lock.
test('two servers starting together, over no lock or a stale one, end with exactly one running', async () => {
  for (const stale of [false, true]) {
    const workspace = await temporary('lock-race-');
    if (stale) await leftoverLock(workspace);
    const results = await Promise.allSettled([startServer({ workspace, port: 0 }), startServer({ workspace, port: 0 })]);
    const started = results.filter(result => result.status === 'fulfilled').map(result => result.value);
    try {
      assert.equal(started.length, 1, `exactly one server ${stale ? 'over a stale lock' : 'with no lock'}`);
      assert.match(results.find(result => result.status === 'rejected').reason.message, /already owns|is starting/);
      assert.equal((await inspectLock(workspace)).state, 'process-present');
      assert.deepEqual((await readdir(path.join(workspace, '.explore'))).filter(name => name.startsWith('server.lock')), ['server.lock'], 'no temporary or takeover file is left');
    } finally { for (const app of started) await app.close(); }
  }
});

test('many takers over one stale lock: exactly one gets it, and none removes the lock another took', async () => {
  const workspace = await temporary('lock-takers-');
  await leftoverLock(workspace);
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => acquireLock(workspace)));
  const won = results.filter(result => result.status === 'fulfilled');
  assert.equal(won.length, 1);
  assert.equal(JSON.parse(await readFile(lockFile(workspace), 'utf8')).nonce, won[0].value);
  await releaseLock(workspace, 'not-this-one');
  assert.equal(JSON.parse(await readFile(lockFile(workspace), 'utf8')).nonce, won[0].value, 'another nonce removes nothing');
  await releaseLock(workspace, won[0].value);
  assert.equal((await inspectLock(workspace)).state, 'absent');
  await releaseLock(workspace, won[0].value); // Already gone: nothing to do.
});

test('close() removes the lock even when connection.json is already gone, and never a lock another server took', async () => {
  const workspace = await temporary('lock-close-');
  let app = await startServer({ workspace, port: 0 });
  await rm(path.join(workspace, '.explore', 'connection.json'));
  await app.close();
  assert.equal((await inspectLock(workspace)).state, 'absent');
  // Another server replaced this one's lock while it was shutting down (#413's case): closing leaves that lock alone.
  app = await startServer({ workspace, port: 0 });
  const theirs = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), nonce: 'f'.repeat(32) });
  await writeFile(lockFile(workspace), theirs);
  await app.close();
  assert.equal(await readFile(lockFile(workspace), 'utf8'), theirs);
});

test('close() waits for a takeover in progress, so a lock replaced between its read and its removal survives', async () => {
  const workspace = await temporary('lock-close-takeover-');
  const app = await startServer({ workspace, port: 0 });
  const guard = `${lockFile(workspace)}.takeover`;
  await writeFile(guard, ''); // Another server is replacing the lock (it judged it stale once connection.json went).
  const closing = app.close();
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal((await inspectLock(workspace)).state, 'process-present', 'close() did not touch the lock while the takeover ran');
  const theirs = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), nonce: 'e'.repeat(32) });
  await writeFile(lockFile(workspace), theirs); await rm(guard); // The takeover finishes.
  await closing;
  assert.equal(await readFile(lockFile(workspace), 'utf8'), theirs);
  assert.deepEqual((await readdir(path.join(workspace, '.explore'))).filter(name => name.startsWith('server.lock')), ['server.lock']);
});

test('a takeover file held now makes a start wait and give up; one left over from a crash is never taken, only reported', async () => {
  const workspace = await temporary('lock-guard-');
  await leftoverLock(workspace);
  const guard = `${lockFile(workspace)}.takeover`, before = await readFile(lockFile(workspace), 'utf8');
  await writeFile(guard, '');
  await assert.rejects(acquireLock(workspace), /^Error: Another Explore server is starting/);
  const old = new Date(Date.now() - 60_000); await utimes(guard, old, old);
  await assert.rejects(acquireLock(workspace), /server\.lock\.takeover.*remove that file/);
  assert.equal(await readFile(lockFile(workspace), 'utf8'), before, 'the stale lock was left for the person to look at');
  await rm(guard);
  const nonce = await acquireLock(workspace);
  assert.equal(JSON.parse(await readFile(lockFile(workspace), 'utf8')).nonce, nonce);
});

test('where hard links fail in any way, the lock is written whole by an exclusive open; leftover temporary files are swept', async t => {
  const workspace = await temporary('lock-no-links-');
  await mkdir(path.join(workspace, '.explore'), { recursive: true });
  const stray = `${lockFile(workspace)}.0123456789ab.tmp`; await writeFile(stray, '{}'); // From a start that crashed.
  const linking = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('no hard links on FAT32'), { code: 'EISDIR' }); });
  const nonce = await acquireLock(workspace);
  assert.equal(linking.mock.callCount(), 1);
  const lock = JSON.parse(await readFile(lockFile(workspace), 'utf8'));
  assert.deepEqual(Object.keys(lock).sort(), ['nonce', 'pid', 'startedAt']); assert.equal(lock.nonce, nonce);
  assert.deepEqual((await readdir(path.join(workspace, '.explore'))).filter(name => name.startsWith('server.lock')), ['server.lock'], 'no temporary file is left');
  await assert.rejects(acquireLock(workspace), /already owns/, 'the exclusive open still refuses a second lock');
  await releaseLock(workspace, nonce);
  assert.equal((await inspectLock(workspace)).state, 'absent');
});

test('a lock\'s recorded start, not its file time, decides the grace period; a start far ahead of the clock is not fresh', async () => {
  const workspace = await temporary('lock-started-');
  await mkdir(path.join(workspace, '.explore'), { recursive: true });
  const write = startedAt => writeFile(lockFile(workspace), JSON.stringify({ pid: process.pid, startedAt, nonce: 'a'.repeat(32) }));
  await write(new Date(Date.now() - startGraceMs - 60_000).toISOString()); // Old start, file just written.
  assert.equal((await inspectLock(workspace)).state, 'stale-reused-pid');
  await write(new Date().toISOString());
  const old = new Date(Date.now() - startGraceMs - 60_000); await utimes(lockFile(workspace), old, old); // New start, old file.
  assert.equal((await inspectLock(workspace)).state, 'process-present');
  await write(new Date(Date.now() + 3_600_000).toISOString()); // An hour ahead: the clock went back since.
  assert.equal((await inspectLock(workspace)).state, 'stale-reused-pid');
});
