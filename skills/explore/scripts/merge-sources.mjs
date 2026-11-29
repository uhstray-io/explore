// Where a merge's three versions come from (H4): the stages of a Git conflict on map.json in the index, read with
// read-only Git only (scripts/git.mjs). The base is Git's stage 1, the version Git chose where the branches split. Each
// read is pinned by object ID, and applying reads the index again and requires the same objects. Never fetches, stages,
// commits or checks out. A map's old `merged` record, from the removed Merge from a branch (#356), is never read.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { git } from './git.mjs';
import { readMapFile, isObjectId as objectId } from './map-validation.mjs';
import { Problem } from './store.mjs';

// The merge's one refusal: a Problem, so its status and code reach the app.
export const need = (condition, message, status = 409, code) => { if (!condition) throw new Problem(message, status, code); };
const gitNeeded = outcome => need(outcome.outcome !== 'missing', 'Merging needs Git, and Git is not installed here.', 409, 'no-git');

// One version of map.json from Git, by object ID; parsed and checked like any map file.
async function versionAt(folder, mapId, oid, what) {
  const shown = await git(['show', oid], { cwd: folder, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 20000 });
  gitNeeded(shown);
  need(shown.outcome === 'ok', `${what} has no copy of this map.`, 409, 'no-map');
  const { map, problem } = readMapFile(shown.stdout, mapId);
  need(!problem, `${what}'s copy of this map cannot be read, so it cannot be merged.`, 409, 'unreadable-version');
  return map;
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
// The three versions a conflict's stages name, and the working file's bytes.
export async function readVersions(folder, mapId, source) {
  const bytes = await readFile(path.join(folder, 'map.json'));
  need(['base', 'local', 'incoming'].every(stage => objectId(source.stages?.[stage])), 'This merge preview is not one Explore made. Preview it again.', 400, 'not-pinned');
  const [base, local, incoming] = await Promise.all([
    versionAt(folder, mapId, source.stages.base, 'The common ancestor'), versionAt(folder, mapId, source.stages.local, 'Your side'), versionAt(folder, mapId, source.stages.incoming, 'The incoming side')]);
  return { base, local, incoming, bytes, source };
}
