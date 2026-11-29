// @ts-nocheck
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

// A file's identity by content: the SHA-256 of its bytes, so a save can tell whether the file it read is still there.
export const fingerprintOf = bytes => createHash('sha256').update(bytes).digest('hex');

// Flags for reading a file that may have been swapped since it was checked (#147): on POSIX the open neither follows
// a link nor waits on a named pipe, so the check after it sees what was really opened. Windows has neither flag.
export const plainReadFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
// A plain file's bytes, or only its first `head` bytes, or null when it is missing, a link, a folder or anything else
// that is not a plain file. It is checked before opening and again on what was opened.
export async function readPlainFile(file, { head } = {}) {
  const before = await lstat(file).catch(() => null);
  if (!before?.isFile()) return null;
  const handle = await open(file, plainReadFlags).catch(() => null);
  if (!handle) return null;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.ino !== before.ino || info.dev !== before.dev) return null;
    if (head === undefined) return await handle.readFile();
    const buffer = Buffer.alloc(head), { bytesRead } = await handle.read(buffer, 0, head, 0);
    return buffer.subarray(0, bytesRead);
  } catch { return null; } finally { await handle.close(); }
}

// Windows briefly refuses to rename a file that another process, such as an antivirus scan or the search
// indexer, has just opened. A few short retries ride that out; a refusal that persists is a real error.
const transient = new Set(process.platform === 'win32' ? ['EPERM', 'EACCES', 'EBUSY'] : ['EBUSY']);
export async function renameWithRetry(from, to, { attempts = 6, move = rename } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await move(from, to); }
    catch (error) {
      if (!transient.has(error.code) || attempt >= attempts) throw error;
      await new Promise(resolve => setTimeout(resolve, 15 * 2 ** attempt));
    }
  }
}

// Write to a synced temporary file, then rename it into place: readers see the old or the new file,
// never half of one. `beforeRename` runs once the new contents are synced; if it throws, the old file
// stays untouched. `mode` sets the new file's POSIX permissions (the umask still applies); without it, map
// files get the usual default.
export async function atomicWrite(file, contents, beforeRename, { mode } = {}) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeAndRename(file, contents, { sync: true, beforeRename, mode });
}
// Replace `file` by renaming a new file over it. A link at that name is replaced, never written through, so
// whatever it points to is left alone (SEC-2). Unlike atomicWrite it neither syncs nor creates the folder: it
// is for generated files, rewritten from the authoritative copy at every change, in a folder already checked
// with `folderRefusal`.
export async function replaceFile(file, contents) { await writeAndRename(file, contents, { sync: false }); }
async function writeAndRename(file, contents, { sync, beforeRename, mode }) {
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, 'wx', mode);
  try { await handle.writeFile(contents); if (sync) await handle.sync(); }
  finally { await handle.close(); }
  try { if (beforeRename) await beforeRename(); await renameWithRetry(temp, file); }
  catch (error) { await unlink(temp).catch(() => {}); throw error; }
}
// Why Explore must not write into `folder`, or null when it may: it is a real folder, or nothing is there yet.
// 'link' when it is a symbolic link or a Windows junction, which a collaborator can commit and Git checks out
// as a real link: writing into it would put Explore's files wherever it points (SEC-2). 'not-folder' when
// something else, such as a file, has its name.
// How a refusal reads in a message, without naming any path.
export const refusalText = refused => refused === 'link' ? 'a link to somewhere else' : 'not a folder';
export async function folderRefusal(folder) {
  let info;
  try { info = await lstat(folder); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (info.isSymbolicLink()) return 'link';
  return info.isDirectory() ? null : 'not-folder';
}
// Pretty-printed for readable diffs, unless `compact` (version files, which nobody reads by hand: CORE-9, #200).
export async function atomicJson(file, value, { compact = false, ...options } = {}) {
  await atomicWrite(file, (compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)) + '\n', undefined, options);
}

// atomicWrite's temporary file is `<target>.<uuid>.tmp`. A process stopped between writing it and the rename
// (killed, or the machine losing power) leaves it behind, as large as the file it was replacing.
const temporarySuffix = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;
// Remove the temporary files that interrupted writes left in `folder` for targets whose names pass `isTarget`.
// Call it only when no write can be in flight (at startup, under the server lock). Nothing else goes: not a
// file for another target, not a link, nothing in a subfolder. Cleanup is a courtesy, so a folder that cannot
// be read or a file that cannot be removed is left as it is.
export async function removeInterruptedWrites(folder, isTarget) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const suffix = entry.isFile() && temporarySuffix.exec(entry.name);
    if (suffix && isTarget(entry.name.slice(0, suffix.index))) await unlink(path.join(folder, entry.name)).catch(() => {});
  }
}
