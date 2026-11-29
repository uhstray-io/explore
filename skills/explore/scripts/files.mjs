import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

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
export async function folderRefusal(folder) {
  let info;
  try { info = await lstat(folder); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (info.isSymbolicLink()) return 'link';
  return info.isDirectory() ? null : 'not-folder';
}
export async function atomicJson(file, value, options) { await atomicWrite(file, JSON.stringify(value, null, 2) + '\n', undefined, options); }
