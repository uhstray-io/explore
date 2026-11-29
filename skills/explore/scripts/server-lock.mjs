import { chmod, mkdir, readFile, stat } from 'node:fs/promises';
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
// references/reading.md). The masks are the permission bits that let anyone else open, or change, a file.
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

// Who holds the server lock: absent, invalid, process-present, process-absent, unknown when the process
// check itself failed (for example, a server started with other permissions), or stale-reused-pid.
// A live PID alone does not prove the lock is held: after a crash and a reboot the system may give that PID
// to another program. So a lock whose process seems present is held only while it is younger than
// startGraceMs or while Explore may still be serving this workspace at the recorded address. Otherwise it is
// stale-reused-pid, and starting a server replaces it.
// startGraceMs assumes a server gets from taking the lock to writing connection.json (through store.recover()
// and listen) within 60 s; until then it has no address to answer at, so its lock must not be taken over.
export const startGraceMs = 60_000;
const probeTimeoutMs = 1000;
export async function inspectLock(workspace) {
  const runtime = runtimePath(workspace), file = path.join(runtime, 'server.lock');
  let lock, written;
  try { lock = JSON.parse(await readFile(file, 'utf8')); written = (await stat(file)).mtimeMs; }
  catch (error) { return { state: error.code === 'ENOENT' ? 'absent' : 'invalid' }; }
  if (!Number.isInteger(lock?.pid) || lock.pid <= 0) return { state: 'invalid' };
  let state = 'process-present';
  try { process.kill(lock.pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return { state: 'process-absent', pid: lock.pid }; state = 'unknown'; }
  if (Date.now() - written < startGraceMs || await mayBeServing(runtime, workspace)) return { state, pid: lock.pid };
  return { state: 'stale-reused-pid', pid: lock.pid };
}
// Only a missing lock, or one whose process is gone or is no longer Explore, means no server can be using the workspace.
export const lockIsFree = lock => ['absent', 'process-absent', 'stale-reused-pid'].includes(lock.state);

// Windows paths compare without case, as the file system does.
export const sameWorkspace = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
// Whether an Explore server may be serving this workspace at the address in connection.json. True when it
// answers for this same workspace, and also when the probe times out: something accepted the connection but
// did not answer in time, which may be a busy server, and a busy server is not a stale one. False for a
// missing or foreign connection.json, a non-loopback address, a refused connection, or any other answer.
// The probe sends the token recorded with that address: if anything else answers there, the server that made
// the token has stopped, so the token no longer opens anything.
async function mayBeServing(runtime, workspace) {
  let address, connection;
  try {
    connection = JSON.parse(await readFile(path.join(runtime, 'connection.json'), 'utf8'));
    address = new URL(connection.address);
    if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1' || !address.port) return false; // Only ever probe this machine.
    if (typeof connection.workspace !== 'string' || !sameWorkspace(connection.workspace, workspace)) return false; // Copied from another workspace.
  } catch { return false; }
  try {
    const response = await fetch(`${address.origin}/api/workspace`, { headers: { Authorization: `Bearer ${connection.token}` }, redirect: 'error', signal: AbortSignal.timeout(probeTimeoutMs) });
    const { workspacePath } = response.ok ? await response.json() : {};
    return typeof workspacePath === 'string' && sameWorkspace(workspacePath, workspace);
  } catch (error) { return error.name === 'TimeoutError'; }
}
