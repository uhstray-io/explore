// Decision record files (F5, F6): the only ways Explore reads, creates and rewrites them. A folder or path can come from
// map.json, which a collaborator may have written, so each is checked where it is used, by the rules in adr-names.js
// that map validation uses too. Explore writes into the user's project nowhere else, and never runs Git.
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './files.mjs';
import { findWorkspaceFile, readFound } from './workspace-files.mjs';
import { adrName, adrFileMax, adrFolderProblem, recordPathParts } from '../assets/adr-names.js';

class AdrFileProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new AdrFileProblem(message, status); };
export const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
export { adrFolderProblem };

// The ADR folder: one an ADR may live in, plain folders all the way, never through a link. Resolves its full path.
const plainKinds = (workspace, directory) => { const parts = directory.split('/'); return Promise.all(parts.map((part, i) => lstat(path.join(workspace, ...parts.slice(0, i + 1))).then(info => (info.isDirectory() && !info.isSymbolicLink() ? 'plain' : 'other'), () => 'missing'))); };
export async function adrFolder(workspace, directory) {
  const problem = adrFolderProblem(directory); need(!problem, problem);
  need((await plainKinds(workspace, directory)).every(kind => kind !== 'other'), `${directory}/ must be a plain folder in this workspace, not a link or a file.`);
  return path.join(workspace, ...directory.split('/'));
}
// A new file's place: only its name comes from the request, and it lands directly in the folder.
export function adrTarget(folder, relative, directory) {
  const name = adrName(relative, directory);
  need(name, `Save under ${directory}/ as NNNN-name.md: four digits, then lowercase letters, digits and hyphens, at most 60.`);
  const target = path.join(folder, name);
  need(path.dirname(target) === folder, `Save under ${directory}/ only.`);
  return target;
}
export async function nextNumber(folder) {
  const names = await readdir(folder).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  return Math.min(9999, Math.max(0, ...names.map(name => /^(\d{4})-/.exec(name)?.[1]).filter(Boolean).map(Number)) + 1);
}
export const exists = file => lstat(file).then(() => true, () => false);

// Creates a new record's file with exactly these bytes, never over an existing one; the folder only now. Resolves a
// take-back that removes the very file it made, for when the map cannot be saved after all.
export async function createRecordFile(workspace, directory, relative, bytes) {
  const folder = await adrFolder(workspace, directory), target = adrTarget(folder, relative, directory);
  await mkdir(folder, { recursive: true });
  let handle;
  try { handle = await open(target, 'wx'); }
  catch (error) { need(error.code !== 'EEXIST', `A file is already at ${relative}; nothing was written. Choose another number.`, 409); need(false, `The file could not be written (${error.code ?? 'error'}). Nothing was saved.`); }
  let made = null;
  const takeBack = async () => { const now = await lstat(target, { bigint: true }).catch(() => null); if (made && now?.isFile() && now.ino === made.ino && now.dev === made.dev) await unlink(target).catch(() => {}); };
  try {
    made = await handle.stat({ bigint: true });
    await handle.writeFile(bytes, 'utf8'); await handle.close();
    need((await plainKinds(workspace, directory)).every(kind => kind === 'plain'), `${directory}/ changed while saving; nothing was saved.`);
  } catch (error) { await handle.close().catch(() => {}); await takeBack(); throw error; }
  return takeBack;
}

// A recorded file as it is now, found and read by the shared recipe (workspace-files.mjs): at a path a save could have
// used, through plain folders, the file itself no link, inside the workspace after resolving links, one name only, the
// very file found, and no larger than a record.
export async function readRecord(workspace, record) {
  const named = String(record.path).slice(0, 120), elsewhere = `${named} is not where Explore saves decision records, so it is never read or changed.`;
  const parts = recordPathParts(record.path); need(parts, elsewhere, 409);
  await adrFolder(workspace, parts.directory);
  const away = `${named} leads outside the decision record folders, so it is never read or changed.`, gone = `${named} is not there any more; nothing was written.`;
  const options = { problem: relative => (recordPathParts(relative) ? null : elsewhere), maxBytes: adrFileMax, noLinks: true, fail: message => need(false, message, 409),
    words: { refused: why => why, outside: elsewhere, missing: gone, linkOutside: away, linkRefused: away, notFile: gone, hardLink: `${named} has more than one name on disk (a hard link), so Explore never changes it.`,
      tooLarge: `${named} is larger than a decision record can be.`, changed: `${named} changed while Explore read it. Try again.` } };
  const found = await findWorkspaceFile(workspace, record.path, options);
  return { full: found.real, text: (await readFound(found, options)).toString('utf8') };
}

// What rewriting recorded files would do (a status change, or an update applied in place): each file now and after,
// whether it was edited outside Explore (it no longer hashes to its record), and one hash over every file after, which
// the commit must match. `changes` are [{ record, after(text) }]. Reads only.
export async function planRewrites(workspace, changes) {
  const files = [];
  for (const { record, after } of changes) { const { full, text } = await readRecord(workspace, record); files.push({ record, full, path: record.path, before: text, after: after(text), edited: sha256(text) !== record.sha256 }); }
  return { files, sha256: sha256(JSON.stringify(files.map(file => [file.path, file.after]))) };
}
// The plan as the app previews it.
export const rewritePreview = plan => ({ rewrite: true, files: plan.files.map(({ path: relative, before, after, edited }) => ({ path: relative, before, after, edited })), sha256: plan.sha256 });
const checkByHand = left => `${left.join(' and ')} could not be put back: check ${left.length === 1 ? 'it' : 'them'} by hand.`;
// Rewrites the planned files: only the plan previewed, only when no file was edited outside Explore, each atomically
// with its bytes checked again just before it is replaced. If one cannot be written, those already written are put back
// and the refusal says so, naming any that could not be. Resolves an undo that puts every file back, for when the map
// cannot be saved after the files were written.
export async function commitRewrites(workspace, plan, previewed) {
  need(typeof previewed === 'string' && previewed === plan.sha256, 'The file changed since you previewed it. Preview it again.', 409);
  const edited = plan.files.find(file => file.edited);
  need(!edited, `${edited?.path} was edited outside Explore; nothing was written. Both versions are shown: decide what to keep there yourself.`, 409);
  const written = [];
  // Puts back every written file that still holds the new bytes; resolves the paths it could not.
  const putBack = async () => {
    const left = [];
    for (const file of [...written].reverse()) {
      try { await atomicWrite(file.full, file.before, async () => need((await readRecord(workspace, file.record).catch(() => null))?.text === file.after, 'changed since')); }
      catch { left.push(file.path); }
    }
    return left;
  };
  for (const file of plan.files) {
    try { await atomicWrite(file.full, file.after, async () => need((await readRecord(workspace, file.record)).text === file.before, `${file.path} changed while Explore wrote it; nothing was written.`, 409)); }
    catch (error) {
      const left = await putBack();
      need(left.length, error instanceof AdrFileProblem ? error.message : `${file.path} could not be written (${error.code ?? 'error'}); nothing was changed.`, error.status ?? 409);
      need(false, `${file.path} was not written, and ${checkByHand(left)}`, 500);
    }
    written.push(file);
  }
  return async () => { const left = await putBack(); need(!left.length, `The map could not be saved, and ${checkByHand(left)}`, 500); };
}
