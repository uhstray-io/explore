// Where a merge's three versions come from (H4), read with read-only Git only (scripts/git.mjs): a branch, tag or
// commit and its merge base with HEAD, or the stages of a Git conflict in the index. Each read is pinned by object ID,
// so applying recomputes the merge from exactly what was previewed. Never fetches, stages, commits or checks out.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { git } from './git.mjs';
import { readMapFile } from './map-validation.mjs';

class MergeProblem extends Error { constructor(message, status = 409, code) { super(message); this.status = status; if (code) this.code = code; } }
const need = (condition, message, status = 409, code) => { if (!condition) throw new MergeProblem(message, status, code); };
const objectId = value => typeof value === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value);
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
// A branch, tag or commit to merge from: its commit, and the one merge base it shares with HEAD.
export async function branchSource(folder, ref) {
  need(typeof ref === 'string' && ref.trim() && ref.length <= 200 && !/[\0\r\n]/.test(ref), 'Name a local branch, tag or commit.', 400);
  const resolved = await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref.trim()}^{commit}`], { cwd: folder });
  gitNeeded(resolved);
  need(resolved.outcome === 'ok', `No branch, tag or commit named “${ref.trim().slice(0, 80)}” here.`, 409, 'unknown-ref');
  const commit = resolved.stdout.trim();
  const bases = await git(['merge-base', '--all', 'HEAD', commit], { cwd: folder });
  const found = bases.outcome === 'ok' ? bases.stdout.trim().split(/\s+/).filter(objectId) : [];
  need(found.length === 1, found.length ? 'These histories meet at more than one point, so there is no single version to merge from.' : 'These histories share no commit, so there is nothing to merge from.', 409, 'no-base');
  return { mode: 'branch', ref: ref.trim(), commit, base: found[0] };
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
// The three versions a pinned source names, and the working file's bytes (the local version in branch mode).
export async function readVersions(folder, mapId, source) {
  const bytes = await readFile(path.join(folder, 'map.json'));
  if (source.mode === 'branch') {
    need(objectId(source.commit) && objectId(source.base), 'This merge preview is not one Explore made. Preview it again.', 400);
    const base = await versionAt(folder, mapId, `${source.base}:./map.json`, 'The common ancestor');
    const incoming = await versionAt(folder, mapId, `${source.commit}:./map.json`, 'That commit');
    const { map: local, problem } = readMapFile(bytes, mapId);
    need(!problem, 'This map cannot be read right now. If Git left conflict markers in it, resolve the conflict instead.', 409, 'unreadable-local');
    return { base, local, incoming, bytes };
  }
  need(['base', 'local', 'incoming'].every(stage => objectId(source.stages?.[stage])), 'This merge preview is not one Explore made. Preview it again.', 400);
  const [base, local, incoming] = await Promise.all(['base', 'local', 'incoming'].map((stage, i) => versionAt(folder, mapId, source.stages[stage], ['The common ancestor', 'Your side', 'The incoming side'][i])));
  return { base, local, incoming, bytes };
}
