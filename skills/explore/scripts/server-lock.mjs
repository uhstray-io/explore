import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// The workspace's runtime folder, .explore/: the connection, the server lock and the CLI's claim copies.
// None of it belongs in a repository, so the folder ignores itself in Git.
import { runtimeFolder, legacyRuntimeFolder, runtimeFolders } from '../assets/runtime-folders.js';

export { runtimeFolder, legacyRuntimeFolder, runtimeFolders }; // Its name before the rename held the same credentials too.
export const runtimePath = workspace => path.join(path.resolve(workspace), runtimeFolder);
// On POSIX only the owner may list, read or change the folder (SEC-10), and the token, lock and claim files in
// it are created 0o600. A folder made by an older version keeps its mode until this tightens it. Windows ignores
// these modes: there the folder inherits the workspace's access list (see references/bridge.md).
export const privateFolderMode = 0o700, privateFileMode = 0o600;
export async function ensureRuntime(workspace) {
  const runtime = runtimePath(workspace);
  await mkdir(runtime, { recursive: true, mode: privateFolderMode });
  if (process.platform !== 'win32') await chmod(runtime, privateFolderMode);
  await writeFile(path.join(runtime, '.gitignore'), '*\n', { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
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
