import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { findWorkspaceFile, readFound } from '../skills/explore/scripts/workspace-files.mjs';
import { testDirectory } from './helpers/temp.mjs';

// #147: a file swapped between finding and reading it, for a link or a named pipe, is refused as changed; the read
// never follows the link and never waits on the pipe.
// Each refusal's words are its own name; no path is refused by rule here.
const words = new Proxy({}, { get: (_, name) => String(name) });
const fail = (message, reason) => { throw Object.assign(new Error(message), { reason }); };
const options = { problem: () => null, words, fail, maxBytes: 1000 };

async function found() {
  const workspace = await testDirectory('workspace-files-');
  await writeFile(path.join(workspace, 'notes.md'), 'Plain notes.');
  await writeFile(path.join(workspace, 'other.md'), 'Somewhere else.');
  return { workspace, file: await findWorkspaceFile(workspace, 'notes.md', options) };
}

test('a found file is read as it was found', async () => {
  const { file } = await found();
  assert.equal((await readFound(file, options)).toString(), 'Plain notes.');
});

test('a found file swapped for a link is refused as changed, not read through', async t => {
  const { workspace, file } = await found();
  await rm(file.real);
  try { await symlink(path.join(workspace, 'other.md'), file.real, 'file'); } catch (error) { t.skip(`file links cannot be made here (${error.code})`); return; }
  await assert.rejects(readFound(file, options), error => error.reason === 'changed');
});

test('a found file swapped for a named pipe is refused at once, never waited on', async t => {
  if (process.platform === 'win32') { t.skip('no named pipes in the file system here'); return; }
  const { file } = await found();
  await rm(file.real);
  try { execFileSync('mkfifo', [file.real]); } catch (error) { t.skip(`mkfifo is not available (${error.code})`); return; }
  await assert.rejects(readFound(file, options), error => error.reason === 'changed');
});
