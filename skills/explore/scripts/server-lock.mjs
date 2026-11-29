import { chmod, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './files.mjs';

// The workspace's runtime folder, .explore/: the connection, the server lock and the CLI's claim copies.
// None of it belongs in a repository, so the folder ignores itself in Git. Its `.gitignore` is the only
// protection in a project whose own `.gitignore` does not list `.explore/` (Explore never edits that one), so
// a missing file, or one with any other content (say a collaborator committed one), is rewritten to `*`. A
// folder named `.gitignore` there ignores nothing and is not Explore's to delete, so starting stops with an
// error that says to remove it.
import { runtimeFolder, legacyRuntimeFolder, runtimeFolders } from '../assets/runtime-folders.js';

export { runtimeFolder, legacyRuntimeFolder, runtimeFolders }; // Its name before the rename held the same credentials too.
export const runtimePath = workspace => path.join(path.resolve(workspace), runtimeFolder);
// SEC-10: on POSIX only the owner may reach the folder, and the token, lock and claim files in it are created
// owner-only. Windows ignores these modes: there the folder inherits the workspace's access list (see
// references/bridge.md). The masks are the permission bits that let anyone else open, or change, a file.
export const posix = process.platform !== 'win32';
export const privateFolderMode = 0o700, privateFileMode = 0o600;
export const openToOthers = 0o077, writableByOthers = 0o022;
const ignoresAll = text => text?.replace(/\r\n?/g, '\n').replace(/\n$/, '') === '*';
export async function ensureRuntime(workspace) {
  const runtime = runtimePath(workspace);
  // mkdir's mode covers only a folder it creates, which is then never briefly open; chmod also tightens a
  // folder that already exists, such as one an older version made with the umask's mode.
  await mkdir(runtime, { recursive: true, mode: privateFolderMode });
  if (posix) await chmod(runtime, privateFolderMode);
  const ignore = path.join(runtime, '.gitignore');
  const current = await readFile(ignore, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    if (error.code === 'EISDIR') throw new Error(`${runtimeFolder}/.gitignore is a folder, so Git would not ignore the server token. Remove that folder, then start Explore again.`);
    throw error;
  });
  if (!ignoresAll(current)) await atomicWrite(ignore, '*\n');
  return runtime;
}

// Who holds the server lock: absent, invalid, process-present, process-absent, or unknown when the
// process check itself failed (for example, a server started with other permissions).
export async function inspectLock(workspace) {
  try {
    const lock = JSON.parse(await readFile(path.join(runtimePath(workspace), 'server.lock'), 'utf8'));
    if (!Number.isInteger(lock.pid) || lock.pid <= 0) return { state: 'invalid' };
    try { process.kill(lock.pid, 0); return { state: 'process-present', pid: lock.pid }; }
    catch (error) { return { state: error.code === 'ESRCH' ? 'process-absent' : 'unknown', pid: lock.pid }; }
  } catch (error) { return { state: error.code === 'ENOENT' ? 'absent' : 'invalid' }; }
}
// Only a missing lock, or one whose process is gone, means no server can be using the workspace.
export const lockIsFree = lock => lock.state === 'absent' || lock.state === 'process-absent';
