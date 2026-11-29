import { chmod, link, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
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
// A lock says when its server started (`startedAt`); an older one has only its file's time. A time more than a few
// seconds ahead of the clock came from a clock that has since gone back, so it is not taken as a fresh start.
const clockSkewMs = 5000;
const lockPath = workspace => path.join(runtimePath(workspace), 'server.lock');
export async function inspectLock(workspace) { return (await inspectLockText(workspace)).lock; }
// The inspection and the exact text it judged, so a stale lock is replaced only while it is still that text.
async function inspectLockText(workspace) {
  const runtime = runtimePath(workspace), file = lockPath(workspace);
  let lock, text, written;
  try { text = await readFile(file, 'utf8'); lock = JSON.parse(text); written = (await stat(file)).mtimeMs; }
  catch (error) { return { lock: { state: error.code === 'ENOENT' ? 'absent' : 'invalid' }, text }; }
  const judged = state => ({ lock: state, text });
  if (!Number.isInteger(lock?.pid) || lock.pid <= 0) return judged({ state: 'invalid' });
  let state = 'process-present';
  try { process.kill(lock.pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return judged({ state: 'process-absent', pid: lock.pid }); state = 'unknown'; }
  const started = typeof lock.startedAt === 'string' && Number.isFinite(Date.parse(lock.startedAt)) ? Date.parse(lock.startedAt) : written;
  const age = Date.now() - started;
  if ((age < startGraceMs && age > -clockSkewMs) || await mayBeServing(runtime, workspace)) return judged({ state, pid: lock.pid });
  return judged({ state: 'stale-reused-pid', pid: lock.pid });
}
// Only a missing lock, or one whose process is gone or is no longer Explore, means no server can be using the workspace.
export const lockIsFree = lock => ['absent', 'process-absent', 'stale-reused-pid'].includes(lock.state);

// Takes the workspace's server lock for this process, or throws why not. Resolves this lock's nonce, which
// releaseLock needs. The lock is { pid, startedAt, nonce }, written whole before it appears (a hard link to a
// finished file), so no one ever reads an empty lock. A stale lock is replaced only under a short takeover file and
// only while it is still the very lock judged stale: of two servers starting over one stale lock, one replaces
// it and the other then finds the new lock held (#152).
export async function acquireLock(workspace, { attempts = 5 } = {}) {
  const file = lockPath(workspace), nonce = randomBytes(16).toString('hex');
  const text = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), nonce });
  for (let attempt = 1; ; attempt++) {
    if (await createLock(file, text)) return nonce;
    const { lock, text: seen } = await inspectLockText(workspace);
    if (lock.state === 'invalid') throw new Error('Invalid server lock. Inspect .explore/server.lock before starting another server.');
    if (!lockIsFree(lock)) throw new Error('A server already owns this workspace. Use the existing URL shown by the CLI status command.');
    // The recorded process is gone, or its PID now belongs to another program.
    if (await replaceStale(file, seen, text)) return nonce;
    if (attempt >= attempts) throw new Error('Another Explore server is starting in this workspace. Use the URL it shows, or try again.');
    await new Promise(resolve => setTimeout(resolve, 25 * attempt));
  }
}
// Removes this process's lock, and only that: a lock another server has taken since is left alone. Gone already is fine.
export async function releaseLock(workspace, nonce) {
  const file = lockPath(workspace);
  let held;
  try { held = JSON.parse(await readFile(file, 'utf8')); } catch { return; }
  if (held?.nonce === nonce) await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
// Creates the lock with its whole text, or false when a lock is already there. The text goes into a private temporary
// file first, which is then linked in under the lock's name: linking fails if the name exists, like an exclusive open.
// A file system without hard links gets the exclusive open, written at once.
async function createLock(file, text) {
  const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temporary, text, { flag: 'wx', mode: privateFileMode });
  try { await link(temporary, file); return true; }
  catch (error) {
    if (error.code === 'EEXIST') return false;
    if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(error.code)) throw error;
    try { await writeFile(file, text, { flag: 'wx', mode: privateFileMode }); return true; }
    catch (fallback) { if (fallback.code === 'EEXIST') return false; throw fallback; }
  } finally { await unlink(temporary).catch(() => {}); }
}
// A takeover file older than this was left by a start that stopped midway; a takeover takes milliseconds.
const takeoverStaleMs = 10_000;
async function replaceStale(file, seen, text) {
  const guard = `${file}.takeover`;
  const take = () => writeFile(guard, '', { flag: 'wx', mode: privateFileMode }).then(() => true, error => { if (error.code === 'EEXIST') return false; throw error; });
  if (!await take()) {
    const since = await stat(guard).then(info => Date.now() - info.mtimeMs, () => Infinity);
    if (since < takeoverStaleMs) return false; // Another server is taking over right now.
    await unlink(guard).catch(() => {});
    if (!await take()) return false;
  }
  try {
    const current = await readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (current !== null && current !== seen) return false; // Not the lock judged stale: look again.
    if (current !== null) await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    return await createLock(file, text);
  } finally { await unlink(guard).catch(() => {}); }
}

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
