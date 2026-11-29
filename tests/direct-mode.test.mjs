import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, access, open } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { testDirectory } from './helpers/temp.mjs';

// AGENT-14 (#279): with no server for the workspace, the CLI runs a command against a short-lived in-process server
// that holds the same lock, so a host that cannot keep a process running can still work. Fixtures under .test-output.
const exec = promisify(execFile);
const cli = path.resolve('skills/explore/scripts/cli.mjs');
const run = (workspace, args) => exec(process.execPath, [cli, ...args, '--workspace', workspace], { cwd: workspace })
  .then(({ stdout }) => ({ code: 0, out: JSON.parse(stdout) }), error => ({ code: error.code, err: JSON.parse(error.stderr) }));
const exists = file => access(file).then(() => true, () => false);

async function session(workspace) {
  await writeFile(path.join(workspace, 'idea.json'), JSON.stringify({ title: 'Field notebook', idea: 'Notes that work offline.' }));
  await writeFile(path.join(workspace, 'result.json'), JSON.stringify({ summary: 'Offline first.', body: 'Phones keep notes locally.', questions: ['Which phones do volunteers carry?'] }));
  const created = (await run(workspace, ['create', '--file', 'idea.json'])).out;
  const packet = (await run(workspace, ['next', '--wait', '0', '--worker', 'test'])).out;
  const delivered = (await run(workspace, ['result', '--job', packet.jobId, '--file', 'result.json'])).out;
  const brief = (await run(workspace, ['brief', '--map', created.mapId])).out;
  return { created, packet, delivered, brief };
}
const shape = value => Object.keys(value).filter(key => key !== 'mode').sort();

test('create, next, result and brief work with no server, with the shapes they have over HTTP and mode direct', async () => {
  const direct = await testDirectory('direct-');
  const viaDirect = await session(direct);
  for (const [name, reply] of Object.entries(viaDirect)) assert.equal(reply.mode, 'direct', name);
  assert.equal(viaDirect.delivered.saved, true);
  assert.equal(await exists(path.join(direct, '.explore', 'server.lock')), false, 'the lock goes with the command');
  assert.equal(await exists(path.join(direct, '.explore', 'connection.json')), false);

  const served = await testDirectory('direct-http-'), app = await startServer({ workspace: served, port: 0 });
  try {
    const viaServer = await session(served);
    for (const [name, reply] of Object.entries(viaServer)) {
      assert.equal(reply.mode, undefined, `${name}: no mode over HTTP`);
      assert.deepEqual(shape(viaDirect[name]), shape(reply), `${name}: the same shape`);
    }
  } finally { await app.close(); }
});

test('direct mode cannot wait, and a claim from a stopped server still delivers', async () => {
  const workspace = await testDirectory('direct-claim-');
  const waiting = await run(workspace, ['next', '--wait', '5']);
  assert.equal(waiting.code, 2); assert.match(waiting.err.error, /next cannot wait: use next --wait 0/);
  assert.equal((await run(workspace, ['next', '--until-work', '--wait', '1'])).code, 2);
  const app = await startServer({ workspace, port: 0 });
  await app.store.create({ title: 'Claimed by a server', idea: 'Deliver later.' });
  const packet = (await run(workspace, ['next', '--wait', '0', '--worker', 'test'])).out;
  assert.equal(packet.mode, undefined);
  await app.close();
  await writeFile(path.join(workspace, 'result.json'), JSON.stringify({ summary: 'Done.', body: 'Delivered with no server.' }));
  const delivered = await run(workspace, ['result', '--job', packet.jobId, '--file', 'result.json']);
  assert.equal(delivered.out.mode, 'direct'); assert.equal(delivered.out.saved, true); assert.equal(delivered.out.job, 'completed');
});

test('a direct command and a server never share a workspace', async () => {
  const workspace = await testDirectory('direct-lock-');
  const held = await startServer({ workspace, port: 0, direct: true }); // What a direct command holds while it runs.
  try {
    await assert.rejects(startServer({ workspace, port: 0 }), /A server already owns this workspace/);
  } finally { await held.close(); }
  // A live process owns the lock but has not written its connection yet: the CLI does not go direct beside it, and
  // after waiting a few seconds says the workspace is busy (#457).
  const lock = await open(path.join(workspace, '.explore', 'server.lock'), 'wx');
  await lock.writeFile(JSON.stringify({ pid: process.pid })); await lock.close();
  const refused = await run(workspace, ['maps']);
  assert.equal(refused.code, 1); assert.equal(refused.err.code, 'workspace-busy'); assert.match(refused.err.next, /Run the same command again/);
});

test('direct commands run at the same time each wait their turn instead of failing (#457)', async () => {
  const workspace = await testDirectory('direct-parallel-');
  await writeFile(path.join(workspace, 'idea.json'), JSON.stringify({ title: 'Field notebook', idea: 'Notes that work offline.' }));
  const [created, ...listed] = await Promise.all([run(workspace, ['create', '--file', 'idea.json']), ...Array.from({ length: 3 }, () => run(workspace, ['maps']))]);
  for (const reply of [created, ...listed]) { assert.equal(reply.code, 0, JSON.stringify(reply.err)); assert.equal(reply.out.mode, 'direct'); }
  assert.equal(await exists(path.join(workspace, '.explore', 'server.lock')), false, 'every lock went with its command');
  // Another command's direct server is never borrowed: a command waits for it to close, then runs its own.
  const held = await startServer({ workspace, port: 0, direct: true });
  const waiting = run(workspace, ['maps']);
  await new Promise(resolve => setTimeout(resolve, 700));
  await held.close();
  const after = await waiting;
  assert.equal(after.code, 0, JSON.stringify(after.err)); assert.equal(after.out.mode, 'direct'); assert.equal(after.out.total, 1);
});
