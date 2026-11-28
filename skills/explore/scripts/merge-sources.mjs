// Where a merge's three versions come from (H4), read with read-only Git only (scripts/git.mjs): a branch, tag or
// commit and the version both sides last shared, or the stages of a Git conflict in the index. Each read is pinned by
// object ID, and applying works the source out again and requires the same objects. Never fetches, stages, commits or
// checks out.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { git } from './git.mjs';
import { readMapFile } from './map-validation.mjs';
import { Problem } from './store.mjs';

// The merge's one refusal: a Problem, so its status and code reach the app.
export const need = (condition, message, status = 409, code) => { if (!condition) throw new Problem(message, status, code); };
export const objectId = value => typeof value === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value);
const gitNeeded = outcome => need(outcome.outcome !== 'missing', 'Merging needs Git, and Git is not installed here.', 409, 'no-git');

// One version of map.json from Git, by a revision expression or an object ID; parsed and checked like any map file.
async function versionAt(folder, mapId, spec, what) {
  const shown = await git(['show', spec], { cwd: folder, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 20000 });
  gitNeeded(shown);
  need(shown.outcome === 'ok', `${what} has no copy of this map.`, 409, 'no-map');
  const { map, problem } = readMapFile(shown.stdout, mapId);
  need(!problem, `${what}'s copy of this map cannot be read, so it cannot be merged.`, 409, 'unreadable-version');
  return map;
}
// A branch, tag or commit to merge from: its commit, and the one merge base it shares with HEAD. The name is one short
// line, never read as an option.
export async function branchSource(folder, ref) {
  need(typeof ref === 'string' && ref.trim() && ref.length <= 200 && !/[\0-\x1f\x7f]/.test(ref), 'Name a local branch, tag or commit.', 400, 'bad-ref');
  const resolved = await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref.trim()}^{commit}`], { cwd: folder });
  gitNeeded(resolved);
  need(resolved.outcome === 'ok', `No branch, tag or commit named “${ref.trim().slice(0, 80)}” here.`, 409, 'unknown-ref');
  const commit = resolved.stdout.trim();
  const bases = await git(['merge-base', '--all', 'HEAD', commit], { cwd: folder });
  const found = bases.outcome === 'ok' ? bases.stdout.trim().split(/\s+/).filter(objectId) : [];
  need(found.length === 1, found.length ? 'These histories meet at more than one point, so there is no single version to merge from.' : 'These histories share no commit, so there is nothing to merge from.', 409, 'no-base');
  return { mode: 'branch', ref: ref.trim(), commit, base: found[0] };
}
const isAncestor = async (folder, older, newer) => (await git(['merge-base', '--is-ancestor', older, newer], { cwd: folder })).outcome === 'ok';
// The version both sides last shared. Git's merge base, unless an earlier merge from a branch recorded the commit it
// took in (`lastMerge`, kept in the map by either side): when that is later than the merge base and in the other
// side's history, both sides already share it, so changes since are measured from there.
async function sharedBase(folder, { commit, base }, local, incoming) {
  let best = base;
  for (const [since, reachedFrom] of [[local.lastMerge?.commit, commit], [incoming.lastMerge?.commit, 'HEAD']]) {
    if (objectId(since) && since !== best && await isAncestor(folder, since, reachedFrom) && await isAncestor(folder, best, since)) best = since;
  }
  return best;
}
// A Git conflict on this map.json: the index holds its base, ours and theirs as stages 1, 2 and 3.
export async function conflictSource(folder) {
  const listed = await git(['ls-files', '-u', '-z', '--', 'map.json'], { cwd: folder });
  gitNeeded(listed);
  const stages = {};
  for (const entry of (listed.outcome === 'ok' ? listed.stdout : '').split('\0').filter(Boolean)) {
    const [, oid, stage] = /^\d+ ([0-9a-f]+) ([123])\t/.exec(entry) ?? [];
    if (oid) stages[{ 1: 'base', 2: 'local', 3: 'incoming' }[stage]] = oid;
  }
  need(stages.base && stages.local && stages.incoming, 'Git lists no conflict for this map with all three versions, so there is nothing to resolve here.', 409, 'no-conflict');
  return { mode: 'conflict', stages };
}
// The three versions a source names, read in one way for both modes, and the working file's bytes. In branch mode this
// side is the working file, and the base is settled once both sides are read; the source returned says which it was.
export async function readVersions(folder, mapId, source) {
  const bytes = await readFile(path.join(folder, 'map.json'));
  const branch = source.mode === 'branch';
  need(branch ? objectId(source.commit) && objectId(source.base) : ['base', 'local', 'incoming'].every(stage => objectId(source.stages?.[stage])), 'This merge preview is not one Explore made. Preview it again.', 400, 'not-pinned');
  const specs = branch ? { incoming: `${source.commit}:./map.json` } : source.stages, words = { base: 'The common ancestor', local: 'Your side', incoming: branch ? 'That commit' : 'The incoming side' };
  const read = stage => (specs[stage] ? versionAt(folder, mapId, specs[stage], words[stage]) : null);
  const [local, incoming] = await Promise.all([read('local'), read('incoming')]);
  const parsed = local ? { map: local } : readMapFile(bytes, mapId);
  need(!parsed.problem, 'This map cannot be read right now. If Git left conflict markers in it, resolve the conflict instead.', 409, 'unreadable-local');
  const pinned = branch ? { ...source, base: await sharedBase(folder, source, parsed.map, incoming) } : source;
  const base = await versionAt(folder, mapId, branch ? `${pinned.base}:./map.json` : pinned.stages.base, words.base);
  return { base, local: parsed.map, incoming, bytes, source: pinned };
}
