import { mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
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
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, 'wx', mode);
  try { await handle.writeFile(contents); await handle.sync(); }
  finally { await handle.close(); }
  try { if (beforeRename) await beforeRename(); await renameWithRetry(temp, file); }
  catch (error) { await unlink(temp).catch(() => {}); throw error; }
}
export async function atomicJson(file, value, options) { await atomicWrite(file, JSON.stringify(value, null, 2) + '\n', undefined, options); }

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
