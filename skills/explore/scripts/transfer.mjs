// @ts-nocheck
import { access } from 'node:fs/promises';
import path from 'node:path';
import { snapshotOf, contentHash } from './versions.mjs';
import { deactivateOpenWork } from './map-rules.mjs';
import { shortId as id, now } from './fields.mjs';
import { mapFolderPattern, readProblem, validateMap, unreadableReasons, isUnreadable } from './map-validation.mjs';
import { Problem, need } from './problem.mjs';

// Export and import a complete map (I2), and copy a saved version out as a new map (J2). An export is the saved map
// without claim data. Importing never overwrites anything already here. Each function that saves takes the Store.
export const maxImportIdeas = 5000;

export async function exportMap(store, mapId) {
  return { format: 'explore-map', version: 1, exportedAt: new Date().toISOString(), map: snapshotOf(await store.get(mapId)) };
}

// The map inside an export, or a bare map.json. `fail(message)` must throw.
export function unwrapExport(data, fail) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('This file is not an Explore map.');
  if (data.format === 'explore-map') {
    if (data.version !== 1) fail('This export was made by a newer version of Explore. Update Explore to import it.');
    return { map: data.map, exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : null };
  }
  if (data.schemaVersion === undefined) fail('This file is not an Explore map.');
  return { map: data, exportedAt: null };
}

export const mapSummary = map => ({ title: map.title, revision: map.revision, updatedAt: map.updatedAt, ideas: map.nodes.length });

// Import a map (I2). The data is untrusted and never overwrites anything here: an identical map opens the
// one already here, and a taken ID (even a folder that cannot be opened) is a conflict the user settles by
// importing a copy. Imported work never runs until the user acts.
export function importMap(store, data, { asCopy = false } = {}) {
  return store.serial(async () => {
    const { map: incoming, exportedAt } = unwrapExport(data, message => { throw new Problem(message); });
    need(!Array.isArray(incoming?.nodes) || incoming.nodes.length <= maxImportIdeas, `This map has more than ${maxImportIdeas} ideas, more than Explore imports.`, 413);
    const problems = validateMap(incoming).errors;
    need(!problems.length,
      `This map cannot be imported: ${problems.slice(0, 5).map(problem => `${problem.message.replace(/[.]$/, '')} (${problem.code} at ${problem.at})`).join('; ')}${problems.length > 5 ? '; and more' : ''}.`);
    const map = asImported(store.registry, incoming);
    const used = mapFolderPattern.test(map.id) && await taken(store, map.id);
    if (used && !asCopy) {
      if (used.map && contentHash(asImported(store.registry, used.map)) === contentHash(map)) return { existing: map.id };
      return { conflict: { mapId: map.id, existing: used.map ? mapSummary(used.map) : { unreadable: true }, incoming: mapSummary(map) } };
    }
    const saved = asCopy || !mapFolderPattern.test(map.id) ? copyOf(map, { suffix: ' (copy)', provenance: { importedFrom: { mapId: incoming.id, revision: incoming.revision, exportedAt } } }) : map;
    return { imported: await saveNew(store, saved, { label: 'map-imported', refusal: 'This map has parts Explore cannot show, so it was not imported.' }) };
  });
}
// Copy a saved version out as a new, separate map (J2), even when the map itself cannot be opened. The original
// folder, its map.json, Markdown and history are never touched; the copy opens only when the user chooses it.
export function recoverCopy(store, mapId, versionId) {
  return store.serial(async () => {
    need(typeof mapId === 'string' && mapFolderPattern.test(mapId), 'Map not found.', 404);
    const { version, map: saved } = await store.versions.get(mapId, versionId);
    // The rule that opens a map, as the list uses: what the list offers can be copied.
    const problem = readProblem(saved, mapId);
    need(!problem, `This version’s map ${unreadableReasons[problem]}, so it cannot be copied.`, 409);
    const map = copyOf(asImported(store.registry, saved, { error: 'Recovered while queued or running. Retry to continue.' }),
      { suffix: ' (recovered)', provenance: { recoveredFrom: { mapId, version: version.id, revision: saved.revision } } });
    return { recovered: await saveNew(store, map, { label: 'map-recovered', refusal: 'This version has parts Explore cannot show, so it was not copied.' }) };
  });
}
// A map as an import would store it: without claim data, and with open work stopped but no timestamps added,
// so the same map compares equal whether it was imported once, twice, or is the one it was exported from.
function asImported(registry, map, { error = 'Imported while queued or running. Retry to continue.' } = {}) {
  const copy = snapshotOf(map);
  deactivateOpenWork(registry, copy, { error });
  return copy;
}
// A separate copy of a map (I2 import as a copy, J2 recovery): a new ID, a title that says it is a copy within the
// 100-character limit, and where it came from. Pin and archive state stay with the original.
function copyOf(map, { suffix, provenance }) {
  const { library, ...rest } = map;
  return { ...rest, id: id('map'), title: `${map.title.slice(0, 100 - suffix.length)}${suffix}`, createdAt: now(), ...provenance };
}
// Saves a map that is new here, refusing first if its views cannot be generated.
async function saveNew(store, map, { label, refusal }) {
  try { store.renderViews(map); } catch { throw new Problem(refusal); }
  await store.save(store.isNew(map), { labels: [label] });
  return map.id;
}
// Whether a map ID is in use here: { map } when it opens, { map: null } for a folder that exists but cannot
// be opened, false when it is free.
export async function taken(store, mapId) {
  try { return { map: await store.get(mapId) }; }
  catch (error) {
    if (!(error instanceof Problem)) throw error;
    if (isUnreadable(error)) return { map: null };
    if (error.code !== 'not-found') return false;
    return access(path.dirname(store.file(mapId))).then(() => ({ map: null }), () => false);
  }
}
