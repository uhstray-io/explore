import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, stat, chmod } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { readConnection } from '../skills/explore/scripts/doctor.mjs';
import { atomicJson } from '../skills/explore/scripts/files.mjs';
import { testRoot } from './helpers/temp.mjs';

// SEC-10 (#189): .explore/ holds the token, the lock and claim keys, so on POSIX only its owner may reach them.
// Windows ignores these modes; there the folder inherits the workspace's access list (references/reading.md).
const posixOnly = { skip: process.platform === 'win32' && 'POSIX file modes do not apply on Windows' };
const exec = promisify(execFile);
const cli = path.resolve('skills/explore/scripts/cli.mjs');
const run = (workspace, args) => exec(process.execPath, [cli, ...args, '--workspace', workspace]);
const temporary = async prefix => {
  const root = testRoot; await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, prefix));
};
const modeOf = async file => (await stat(file)).mode & 0o777;
// A permissive umask shows the modes come from Explore, not from the umask. Each test file runs in its own process.
const withUmask = async (mask, body) => { const old = process.umask(mask); try { return await body(); } finally { process.umask(old); } };

test('the runtime folder is 0o700 and its token, lock and claim files are 0o600 after start and after next', posixOnly, () => withUmask(0, async () => {
  const workspace = await temporary('runtime-modes-');
  await mkdir(path.join(workspace, '.explore'), { mode: 0o777 }); // Made by an older version: start tightens it.
  await chmod(path.join(workspace, '.explore'), 0o777);
  const app = await startServer({ workspace, port: 0 });
  try {
    const runtime = path.join(workspace, '.explore');
    assert.equal(await modeOf(runtime), 0o700);
    assert.equal(await modeOf(path.join(runtime, 'connection.json')), 0o600);
    assert.equal(await modeOf(path.join(runtime, 'server.lock')), 0o600);
    const idea = path.join(workspace, 'idea.json'); await writeFile(idea, JSON.stringify({ title: 'Modes', idea: 'Check runtime file modes.' }));
    await run(workspace, ['create', '--file', idea]);
    const job = JSON.parse((await run(workspace, ['next', '--worker', 'test'])).stdout);
    assert.match(job.jobId, /^job-/);
    assert.equal(await modeOf(path.join(runtime, 'claims')), 0o700);
    assert.equal(await modeOf(path.join(runtime, 'claims', `${job.jobId}.json`)), 0o600);
    assert.equal(await modeOf(runtime), 0o700);
    assert.equal(await modeOf(path.join(runtime, 'connection.json')), 0o600);
    assert.equal(await modeOf(path.join(runtime, 'server.lock')), 0o600);
    const map = path.join(workspace, 'ideas', job.mapId, 'map.json');
    assert.equal(await modeOf(map), 0o666, 'map files keep the default mode, which the umask decides');
  } finally { await app.close(); }
}));

test('a connection file that another user owns or can change is refused before any credentials are sent', posixOnly, async () => {
  const workspace = await temporary('runtime-writable-');
  let requests = 0;
  const server = http.createServer((req, res) => { requests++; res.end('{"maps":[],"bridge":{"listening":false}}'); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const file = path.join(workspace, '.explore/connection.json');
    await mkdir(path.dirname(file), { mode: 0o700 });
    await writeFile(file, JSON.stringify({ address: `http://127.0.0.1:${server.address().port}`, token: 'd'.repeat(64), pid: 1, workspace }), { mode: 0o600 });
    await chmod(file, 0o600);
    assert.equal((await readConnection(workspace)).token, 'd'.repeat(64), 'an owner-only file is accepted');
    await chmod(file, 0o666);
    await assert.rejects(readConnection(workspace), error => error.code === 'invalid' && /connection credentials were not sent/.test(error.message));
    await assert.rejects(run(workspace, ['status']), error => /connection credentials were not sent/.test(error.stderr) && !error.stderr.includes('d'.repeat(64)));
    const doctor = JSON.parse((await run(workspace, ['doctor'])).stdout);
    assert.equal(doctor.state, 'invalid'); assert.equal(doctor.ready, false);
    assert.equal(requests, 0, 'nothing reached the address in the file');
    await chmod(file, 0o620);
    await assert.rejects(readConnection(workspace), /connection credentials were not sent/, 'group-writable is refused too');
    await chmod(file, 0o600);
    await assert.rejects(readConnection(workspace, { uid: process.getuid() + 1 }), error => error.code === 'invalid' && /Another user owns/.test(error.message), 'a file owned by another account is refused');
  } finally { server.close(); }
});

test('doctor warns when other users can open the runtime folder, and not once the server has tightened it', posixOnly, async () => {
  const workspace = await temporary('runtime-open-');
  const warning = async () => JSON.parse((await run(workspace, ['doctor'])).stdout).checks.find(check => check.name === 'runtime-access');
  assert.equal(await warning(), undefined, 'no folder, no warning');
  await mkdir(path.join(workspace, '.explore'));
  await chmod(path.join(workspace, '.explore'), 0o755);
  const before = await warning();
  assert.equal(before?.status, 'warning'); assert.match(before.message, /chmod 700 \.explore/);
  const support = JSON.parse((await run(workspace, ['doctor', '--support'])).stdout);
  assert.ok(support.checks.some(check => check.name === 'runtime-access' && check.status === 'warning'));
  const app = await startServer({ workspace, port: 0 });
  try { assert.equal(await warning(), undefined); } finally { await app.close(); }
});

// Runs on Windows too: a read-only mode is the one permission Windows keeps, so it shows the mode reaches the file.
test('atomicJson passes its mode on to the file it writes', async () => {
  const file = path.join(await temporary('runtime-atomic-'), 'value.json');
  await atomicJson(file, { kept: true }, { mode: 0o444 });
  assert.equal((await stat(file)).mode & 0o222, 0, 'nobody can write the new file');
  await chmod(file, 0o644); // Lets the test folder be cleaned up on Windows.
});
