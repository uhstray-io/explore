// Preview and apply a map merge (H4). Preview writes nothing and pins exactly what it read; apply recomputes the merge
// from those same objects, requires a side for every conflict, validates, and saves through the Store, which regenerates
// the Markdown views. A local change since the preview refuses it.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mergeMaps, sameMap } from './merge.mjs';
import { branchSource, conflictSource, readVersions } from './merge-sources.mjs';
import { validateMap } from './map-validation.mjs';

class MergeProblem extends Error { constructor(message, status = 409, code) { super(message); this.status = status; if (code) this.code = code; } }
const need = (condition, message, status = 409, code) => { if (!condition) throw new MergeProblem(message, status, code); };
const fingerprintOf = bytes => createHash('sha256').update(bytes).digest('hex');
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const title = (map, id) => map.nodes.find(node => node.id === id)?.title ?? id;

async function versions(store, mapId, source) {
  need(typeof mapId === 'string' && /^map-[a-z0-9-]+$/.test(mapId), 'Map not found.', 404);
  const found = await readVersions(path.dirname(store.file(mapId)), mapId, source);
  need(sameMap(found.base, found.local, found.incoming), 'These are not versions of one map: their ID, first idea or creation time differ.', 409, 'different-maps');
  return found;
}
// What the merge would do: changes taken from each side, conflicts to settle (each with both whole versions), ideas
// flagged for review, links dropped and work cancelled. Writes nothing.
export async function previewMerge(store, mapId, request = {}) {
  need(isRecord(request), 'Say what to merge.', 400);
  const folder = path.dirname(store.file(mapId));
  const source = request.conflict === true ? await conflictSource(folder) : await branchSource(folder, request.ref);
  const { base, local, incoming, bytes } = await versions(store, mapId, source);
  const result = mergeMaps(base, local, incoming);
  return { mapId, source, fingerprint: fingerprintOf(bytes), revision: source.mode === 'branch' ? local.revision : null, counts: result.counts,
    conflicts: result.conflicts.map(({ key, kind, label, local: mine, incoming: theirs, reason }) => ({ key, kind, label, local: mine, incoming: theirs, ...(reason ? { reason } : {}) })),
    flagged: result.flagged.map(id => ({ id, title: title(result.map, id) })), dropped: result.dropped, cancelled: result.cancelled };
}
// Applies a previewed merge with the user's choices. Refused with 409 when the map changed since the preview, when a
// conflict has no side chosen, or when the result would not be a valid map.
export function applyMerge(store, mapId, input, { actor = null } = {}) {
  return store.serial(async () => {
    need(isRecord(input) && isRecord(input.source) && isRecord(input.choices ?? {}), 'Send the previewed merge and your choices.', 400);
    const { base, local, incoming, bytes } = await versions(store, mapId, input.source);
    need(fingerprintOf(bytes) === input.expectedFingerprint, 'This map changed since the merge preview. Preview the merge again.', 409, 'changed');
    if (input.source.mode === 'branch') need(local.revision === input.expectedRevision, 'This map changed since the merge preview. Preview the merge again.', 409, 'changed');
    const choices = Object.fromEntries(Object.entries(input.choices ?? {}).filter(([, side]) => side === 'local' || side === 'incoming'));
    const result = mergeMaps(base, local, incoming, { choices });
    const open = result.conflicts.filter(conflict => !conflict.choice);
    need(!open.length, `Choose a side for every conflict: ${open.length} left.`, 409, 'unchosen');
    const errors = validateMap(result.map, { folderId: mapId }).errors;
    need(!errors.length, `The merged map would not be valid, so nothing was saved: ${errors[0]?.message} (${errors[0]?.at}).`, 409, 'invalid');
    store.event(result.map, 'map-merged', result.map.rootId, input.source.mode === 'branch' ? `Merged ${input.source.ref} (${input.source.commit.slice(0, 12)}).` : 'Resolved a Git conflict.');
    store.track(result.map, fingerprintOf(bytes)); // Saved only over the very file the preview read.
    await store.save(result.map, { actor, labels: ['map-merged'] });
    return { map: store.view(result.map), flagged: result.flagged, dropped: result.dropped, cancelled: result.cancelled, conflictMode: input.source.mode === 'conflict' };
  });
}
