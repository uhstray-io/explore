// Reading a file in the user's project by a path that may come from someone else (a project brief's files, G2; a
// decision record's file, F6): the one recipe both use. Each caller gives the rule for paths it never reads, its own
// words for each refusal, and how it throws (`fail(message, reason)`, where reason is one of refused, outside, missing,
// not-file, hard-link, too-large or changed).
import { lstat, open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const inside = (root, full) => { const relative = path.relative(root, full); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };

// Finds the file `relative` names as it really is on disk: `problem(path)` (why it is never read, or null) holds before
// the disk and again for the real path after links and short names; it is inside the workspace, a plain file with a
// single name, and no larger than `maxBytes`. With `noLinks`, the file itself may not be a link. Resolves
// { real, path, info }, where `path` is its name on disk with /.
export async function findWorkspaceFile(workspace, relative, { problem, words, fail, maxBytes, noLinks = false }) {
  const why = problem(relative); if (why) fail(words.refused(why), 'refused');
  const root = await realpath(workspace), full = path.resolve(root, ...relative.split(/[\\/]+/).filter(part => part && part !== '.'));
  if (!inside(root, full)) fail(words.outside, 'outside');
  if (noLinks) { const own = await lstat(full).catch(() => null); if (!own?.isFile() || own.isSymbolicLink()) fail(words.missing, 'missing'); }
  let real;
  try { real = await realpath(full); } catch { fail(words.missing, 'missing'); }
  if (!inside(root, real)) fail(words.linkOutside, 'outside');
  const onDisk = path.relative(root, real).split(path.sep).join('/');
  if (problem(onDisk)) fail(words.linkRefused, 'refused');
  const info = await stat(real, { bigint: true });
  if (!info.isFile()) fail(words.notFile, 'not-file');
  if (info.nlink > 1n) fail(words.hardLink, 'hard-link');
  if (info.size > BigInt(maxBytes)) fail(words.tooLarge, 'too-large');
  return { real, path: onDisk, info };
}
// Reads a found file: the very file found, at the same path, not one swapped in since, and never more than `maxBytes`.
export async function readFound({ real, info }, { words, fail, maxBytes }) {
  const handle = await open(real, 'r');
  try {
    const now = await handle.stat({ bigint: true }), still = await realpath(real).catch(() => null);
    if (still !== real || now.ino !== info.ino || now.dev !== info.dev) fail(words.changed, 'changed');
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    for (let read = 1; read && length < buffer.length; length += read) ({ bytesRead: read } = await handle.read(buffer, length, buffer.length - length, length));
    if (length > maxBytes) fail(words.tooLarge, 'too-large');
    return buffer.subarray(0, length);
  } finally { await handle.close(); }
}
