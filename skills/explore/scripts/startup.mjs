// @ts-check
// What the server does to the saved maps when it starts (CORE-7, #198): sweep interrupted writes, turn copies kept
// before version history into versions, and settle work a stopped server left running. Called only at startup, under
// the server lock, through the Store's queue, so no save can be in flight.
import { mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { folderRefusal, removeInterruptedWrites } from './files.mjs';
import { now } from './fields.mjs';
import { viewName, systemCode } from './view-files.mjs';
import { isCompleted } from './completion.mjs';
import { retiredJobTypes } from './job-types.mjs';
import { isInvestigation, event, stopCompletedRepeat } from './map-rules.mjs';
import { mapFolderPattern, isOpenJob, parseMap } from './map-validation.mjs';
import { Problem } from './problem.mjs';

export function recover(store) {
  return store.serial(async () => {
    // `ideas/.gitignore` keeps any later temporary files out of commits. It is created once and never changed,
    // and a failure to write it never stops startup.
    await mkdir(store.directory, { recursive: true });
    await writeFile(path.join(store.directory, '.gitignore'), '*.tmp\n', { flag: 'wx' }).catch(() => {});
    await removeInterruptedSaves(store);
    // An unreadable map is listed as such and left untouched. A map whose views cannot be written, or that
    // cannot be checked at all, is listed with viewsFailed. Neither stops the others or startup.
    for (const item of (await store.list()).filter(item => !item.unreadable)) {
      try { await recoverMap(store, item.id); }
      catch (error) {
        // 'saved': the map was saved, and writeViews has recorded any view problem.
        if (!(error instanceof Problem && error.code === 'saved'))
          store.viewProblems.set(item.id, `start-up could not check it, so its views and any running work were left as they were${systemCode(error)}`);
      }
    }
  });
}
// A save stopped between writing its temporary file and renaming it into place (a killed process, a power
// loss) leaves `<file>.<uuid>.tmp` beside the file. Views are written the same way (replaceFile), so README.md and
// each node view in a nodes/ that is a real folder are swept too; a nodes/ that is a link is never read (SEC-2).
async function removeInterruptedSaves(store) {
  await removeInterruptedWrites(store.directory, name => name === 'settings.json');
  for (const entry of await readdir(store.directory, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory() && mapFolderPattern.test(entry.name)) {
    const folder = path.join(store.directory, entry.name), nodes = path.join(folder, 'nodes');
    await removeInterruptedWrites(folder, name => name === 'map.json' || name === 'README.md');
    if (await folderRefusal(nodes).catch(() => 'unreadable') === null) await removeInterruptedWrites(nodes, name => viewName.test(name));
    await store.versions.removeInterruptedSaves(entry.name);
  }
}
async function recoverMap(store, mapId) {
  await importPreserved(store, mapId);
  // Retired work the read just cancelled or emptied is saved now, so no private draft lingers in map.json.
  const map = await store.get(mapId); let changed = store.retired.has(map);
  for (const n of map.nodes) if (isCompleted(map, n) && n.status !== 'explored') {
    stopCompletedRepeat(map, n); changed = true;
  }
  // Work of a kind Explore no longer offers is cancelled, so nothing waits on it; its history stays.
  for (const j of map.jobs.filter(j => retiredJobTypes.has(j.type) && isOpenJob(j))) {
    Object.assign(j, { status: 'cancelled', finishedAt: now(), error: 'Explore no longer offers this kind of work.' });
    event(map, 'job-cancelled', j.nodeId, j.type); changed = true;
  }
  for (const j of store.deactivateOpenWork(map, { at: now(), runningOnly: true })) {
    changed = true;
    // An investigation keeps its claim and what it read, so the agent can still deliver it (AGENT-8).
    if (isInvestigation(j)) j.interruptedBy = 'restart';
    event(map, 'interrupted', j.nodeId, isInvestigation(j)
      ? 'Server restarted. The agent can still deliver this work if nothing it read changes; otherwise Retry to continue.'
      : 'Server restarted. Request this work again to continue.');
  }
  if (changed) await store.save(map); else await store.writeViews(map);
}
// Copies kept by H3 before version history existed become versions labelled `preserved`.
async function importPreserved(store, mapId) {
  const dir = path.join(store.directory, mapId, 'preserved');
  let names;
  try { names = (await readdir(dir)).filter(name => name.endsWith('.json')); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const name of names) {
    try {
      const kept = parseMap(mapId, await readFile(path.join(dir, name)));
      const stamp = name.match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/);
      const at = stamp ? `${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}.${stamp[5]}Z` : undefined;
      if (!await store.versions.findContent(mapId, kept)) await store.versions.record(kept, { labels: ['preserved'], at, kept: true });
      if (!await store.versions.findContent(mapId, kept)) return; // Only delete what version history now holds.
    } catch { return; } // Leave the folder for the user if a copy cannot be imported.
  }
  await rm(dir, { recursive: true, force: true });
}
