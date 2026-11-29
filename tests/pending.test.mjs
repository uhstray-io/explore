import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store } from '../skills/explore/scripts/store.mjs';
import { testDirectory } from './helpers/temp.mjs';

// `pending` (AGENT-16): what is queued here and waiting for an agent, read without a server and never claimed.
const exec = promisify(execFile);
const cli = path.resolve('skills/explore/scripts/cli.mjs');

test('pending counts work queued here per map, claims nothing, and --quiet prints nothing once none waits', async () => {
  const workspace = await testDirectory('pending-');
  const pending = async (...args) => (await exec(process.execPath, [cli, 'pending', ...args, '--workspace', workspace])).stdout;
  assert.deepEqual(JSON.parse(await pending()), { queued: 0, maps: [] }, 'a workspace without maps or a server');
  assert.equal(await pending('--quiet'), '');
  const store = new Store(path.join(workspace, 'ideas'));
  const first = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const second = await store.create({ title: 'Repair cafe', idea: 'A monthly repair cafe.' });
  const both = JSON.parse(await pending());
  assert.equal(both.queued, 2); assert.deepEqual(both.maps.map(map => [map.id, map.queued]).sort(), [[first.id, 1], [second.id, 1]].sort());
  assert.deepEqual(JSON.parse(await pending('--map', first.id)), { queued: 1, maps: [{ id: first.id, title: 'Field notebook', queued: 1 }] });
  const bytes = await readFile(store.file(first.id), 'utf8');
  const quiet = JSON.parse(await pending('--quiet'));
  assert.equal(quiet.queued, 2);
  assert.ok(quiet.maps.every(map => !('title' in map)), 'a prompt hook adds no map text unasked');
  assert.deepEqual(JSON.parse(await pending('--quiet', '--map', first.id)), { queued: 1, maps: [{ id: first.id, queued: 1 }] });
  assert.equal(await readFile(store.file(first.id), 'utf8'), bytes, 'nothing written');
  assert.equal((await store.get(first.id)).jobs[0].status, 'queued', 'the job stays queued');
  for (const map of [first, second]) await store.claim('agent', map.id);
  assert.equal(await pending('--quiet'), '', 'running work is not waiting');
  assert.deepEqual(JSON.parse(await pending()), { queued: 0, maps: [] });
});

test('work queued in another copy is not pending here until the user chooses Run here', async () => {
  const workspace = await testDirectory('pending-elsewhere-');
  const store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const other = await testDirectory('pending-copy-');
  const { cp } = await import('node:fs/promises');
  await cp(path.join(workspace, 'ideas'), path.join(other, 'ideas'), { recursive: true }); // A clone: maps travel, the ledger does not.
  const { stdout } = await exec(process.execPath, [cli, 'pending', '--workspace', other]);
  assert.deepEqual(JSON.parse(stdout), { queued: 0, maps: [] });
  assert.equal(JSON.parse((await exec(process.execPath, [cli, 'pending', '--workspace', workspace])).stdout).maps[0].id, map.id);
});
