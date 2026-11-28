// Where a merge's three versions come from (H4), read with read-only Git only (scripts/git.mjs): a branch, tag or
// commit, or the stages of a Git conflict in the index, and the version both sides last shared. Each read is pinned by
// object ID, and applying works the source out again and requires the same objects. Never fetches, stages, commits or
// checks out.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { git } from './git.mjs';
import { readMapFile, isObjectId as objectId, isMergedEntry } from './map-validation.mjs';
import { Problem } from './store.mjs';

// The merge's one refusal: a Problem, so its status and code reach the app.
export const need = (condition, message, status = 409, code) => { if (!condition) throw new Problem(message, status, code); };
const gitNeeded = outcome => need(outcome.outcome !== 'missing', 'Merging needs Git, and Git is not installed here.', 409, 'no-git');
export const mergedLimit = 20;
// The commits a version's map took in with earlier merges from a branch (`map.merged`), newest last, as validation
// accepts them; a malformed entry is ignored, and validation reports it. Only this side's own record picks the base.
export const takenIn = map => (Array.isArray(map?.merged) ? map.merged.filter(isMergedEntry) : []);

// One version of map.json from Git, by a revision expression or an object ID; parsed and checked like any map file.
async function versionAt(folder, mapId, spec, what) {
  const shown = await git(['show', spec], { cwd: folder, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 20000 });
  gitNeeded(shown);
  need(shown.outcome === 'ok', `${what} has no copy of this map.`, 409, 'no-map');
  const { map, problem } = readMapFile(shown.stdout, mapId);
  need(!problem, `${what}'s copy of this map cannot be read, so it cannot be merged.`, 409, 'unreadable-version');
  return map;
}
// One commit, by a name or a revision that must name one, or null.
async function commitOf(folder, name) {
  const resolved = await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], { cwd: folder });
  gitNeeded(resolved);
  return resolved.outcome === 'ok' && objectId(resolved.stdout.trim()) ? resolved.stdout.trim() : null;
}
// The one merge base of two commits, or why there is none.
async function mergeBase(folder, one, other) {
  const bases = await git(['merge-base', '--all', '--end-of-options', one, other], { cwd: folder });
  const found = bases.outcome === 'ok' ? bases.stdout.trim().split(/\s+/).filter(objectId) : [];
  need(found.length === 1, found.length ? 'These histories meet at more than one point, so there is no single version to merge from.' : 'These histories share no commit, so there is nothing to merge from.', 409, 'no-base');
  return found[0];
}
// Whether `older` is `newer` or one of its ancestors. Only object IDs are ever passed to Git here.
export async function isAncestor(folder, older, newer) {
  if (!objectId(older) || !objectId(newer)) return false;
  return (await git(['merge-base', '--is-ancestor', '--end-of-options', older, newer], { cwd: folder })).outcome === 'ok';
}
// The version both sides last shared: the newest commit this side recorded taking in that is in the incoming commit's
// history and is the merge base or later; otherwise the merge base. { base, baseFrom: 'taken-in' | 'split' }.
async function sharedBase(folder, local, incomingCommit, splitAt) {
  for (const entry of [...takenIn(local)].reverse()) {
    if (await isAncestor(folder, entry.commit, incomingCommit) && await isAncestor(folder, splitAt, entry.commit)) return { base: entry.commit, baseFrom: 'taken-in' };
  }
  return { base: splitAt, baseFrom: 'split' };
}

// Whether the other side has also taken in this side's work with Explore's merge: its own record lists a commit in this
// side's history that the base does not have, so a record this side removed since may come back. The incoming record is
// read only for this warning; it never chooses the base. `head` is this side's commit, as the source resolved it, or
// null; `baseCommit` is null when the base is Git's stage 1.
async function sharedBothWays(folder, incoming, head, baseCommit) {
  for (const entry of head ? takenIn(incoming) : []) {
    if (await isAncestor(folder, entry.commit, head) && !(baseCommit && await isAncestor(folder, entry.commit, baseCommit))) return true;
  }
  return false;
}

// A branch, tag or commit to merge from: its commit, and the merge base it shares with HEAD. The name is one short
// line, never read as an option.
export async function branchSource(folder, ref) {
  need(typeof ref === 'string' && ref.trim() && ref.length <= 200 && !/[\0-\x1f\x7f]/.test(ref), 'Name a local branch, tag or commit.', 400, 'bad-ref');
  const commit = await commitOf(folder, ref.trim());
  need(commit, `No branch, tag or commit named “${ref.trim().slice(0, 80)}” here.`, 409, 'unknown-ref');
  const head = await commitOf(folder, 'HEAD');
  need(head, 'This folder has no commit yet, so there is nothing to merge into.', 409, 'no-base');
  return { mode: 'branch', ref: ref.trim(), commit, head, split: await mergeBase(folder, head, commit) };
}
// A Git conflict on this map.json: the index holds its base, ours and theirs as stages 1, 2 and 3. When Git is merging
// a commit (MERGE_HEAD), that commit too, so a commit this side took in earlier can serve as the base.
export async function conflictSource(folder) {
  const listed = await git(['ls-files', '-u', '-z', '--', 'map.json'], { cwd: folder });
  gitNeeded(listed);
  const stages = {};
  for (const entry of (listed.outcome === 'ok' ? listed.stdout : '').split('\0').filter(Boolean)) {
    const [, oid, stage] = /^\d+ ([0-9a-f]+) ([123])\t/.exec(entry) ?? [];
    if (oid) stages[{ 1: 'base', 2: 'local', 3: 'incoming' }[stage]] = oid;
  }
  need(stages.base && stages.local && stages.incoming, 'Git lists no conflict for this map with all three versions, so there is nothing to resolve here.', 409, 'no-conflict');
  const [head, merging] = await Promise.all([commitOf(folder, 'HEAD'), commitOf(folder, 'MERGE_HEAD')]);
  return { mode: 'conflict', stages, head, ...(head && merging ? { commit: merging, split: await mergeBase(folder, head, merging).catch(() => null) } : {}) };
}
// The three versions a source names, read the same way in both modes, and the working file's bytes. The base is
// settled once this side is read; the source returned names it (`base`, a commit or the conflict's stage 1) and says
// where it comes from (`baseFrom`).
export async function readVersions(folder, mapId, source) {
  const bytes = await readFile(path.join(folder, 'map.json'));
  const branch = source.mode === 'branch';
  need(branch ? objectId(source.commit) && objectId(source.split) : ['base', 'local', 'incoming'].every(stage => objectId(source.stages?.[stage])), 'This merge preview is not one Explore made. Preview it again.', 400, 'not-pinned');
  const words = { base: 'The common ancestor', local: 'Your side', incoming: branch ? 'That commit' : 'The incoming side' };
  const [local, incoming] = await Promise.all([branch ? null : versionAt(folder, mapId, source.stages.local, words.local), versionAt(folder, mapId, branch ? `${source.commit}:./map.json` : source.stages.incoming, words.incoming)]);
  const parsed = local ? { map: local } : readMapFile(bytes, mapId);
  need(!parsed.problem, 'This map cannot be read right now. If Git left conflict markers in it, resolve the conflict instead.', 409, 'unreadable-local');
  const shared = source.commit && source.split ? await sharedBase(folder, parsed.map, source.commit, source.split) : { base: source.stages.base, baseFrom: 'git' };
  const pinned = { ...source, ...shared };
  const base = await versionAt(folder, mapId, pinned.baseFrom === 'git' ? pinned.base : `${pinned.base}:./map.json`, words.base);
  const bothWays = await sharedBothWays(folder, incoming, objectId(source.head) ? source.head : null, pinned.baseFrom === 'git' ? source.split ?? null : pinned.base);
  return { base, local: parsed.map, incoming, bytes, source: pinned, bothWays };
}
