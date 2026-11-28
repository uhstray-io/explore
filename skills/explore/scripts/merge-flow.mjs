// Preview and apply a map merge (H4). Both work out the same plan: the source (checked again from the name or the index),
// the three versions, the merged map with the user's choices settled into it, its work and review made consistent by
// the Store's own rules, and any rule of a valid map the merge itself would break. Once a first preview has pinned the
// file and the objects read, every later preview and the apply must find exactly those, or they are refused. Preview
// writes nothing; apply also requires a side for every conflict and no broken rule, and saves through the Store, which
// regenerates the Markdown views.
import path from 'node:path';
import { access } from 'node:fs/promises';
import { mergeMaps, sameMap, isRecord, listOf, canonical } from './merge.mjs';
import { branchSource, conflictSource, readVersions, need, takenIn, mergedLimit } from './merge-sources.mjs';
import { validateMap, isOpenJob, openJobKey, mapFolderPattern } from './map-validation.mjs';
import { isInvestigation } from './job-types.mjs';
import { fingerprintOf } from './store.mjs';
import { downstreamOf } from '../assets/graph.js';

const title = (map, id) => map.nodes.find(node => node.id === id)?.title ?? id;

// The merged map's work and review, by the Store's own rules. Work the versions had running is stopped and left to
// retry, as Stop leaves it, giving back what it held (a question being regenerated); where both sides queued the same
// work, the incoming side's copy is cancelled, and gives back nothing, since the copy kept holds the very same thing;
// an idea waits only while work for it is open. Findings that rest on a premise or an answer one side changed, and
// that the other side changed, are flagged for review, naming the merge as the cause.
export function settleMerged(store, map, { base, local, incoming }) {
  const at = new Date().toISOString();
  for (const job of store.deactivateOpenWork(map, { runningOnly: true, at, error: 'Interrupted by a merge. Retry to continue.' })) store.event(map, 'interrupted', job.nodeId ?? null, 'Interrupted by a merge.');
  const mine = new Set(listOf(local.jobs).map(job => job.id)), theirsOnly = job => !mine.has(job.id), open = new Map(), cancelled = [];
  for (const job of [...map.jobs].sort((a, b) => Number(theirsOnly(a)) - Number(theirsOnly(b)))) {
    if (!isOpenJob(job)) continue;
    if (!open.has(openJobKey(job))) { open.set(openJobKey(job), job); continue; }
    Object.assign(job, { status: 'cancelled', finishedAt: at, error: 'Cancelled by a merge: the other side already had this work queued.' });
    cancelled.push(job.id);
  }
  // A cancelled duplicate goes before the work kept, so an idea's latest job is the one still open.
  map.jobs = [...map.jobs.filter(job => cancelled.includes(job.id)), ...map.jobs.filter(job => !cancelled.includes(job.id))];
  for (const node of map.nodes) {
    const waiting = map.jobs.some(job => job.nodeId === node.id && isInvestigation(job) && isOpenJob(job));
    if ((node.status === 'queued' || node.status === 'running') && !waiting) node.status = 'interrupted';
  }
  const baseNodes = new Map(listOf(base.nodes).map(node => [node.id, node]));
  const premise = node => canonical([node.prompt, listOf(node.questions).map(q => [q.id, q.answer, q.answerState])]);
  const changed = (side, test) => new Set(listOf(side.nodes).filter(node => baseNodes.has(node.id) && test(node, baseNodes.get(node.id))).map(node => node.id));
  const flagged = [];
  for (const [one, other] of [[local, incoming], [incoming, local]]) {
    const premises = changed(one, (node, was) => premise(node) !== premise(was)), touched = changed(other, (node, was) => canonical(node) !== canonical(was));
    for (const sourceId of premises) {
      for (const id of downstreamOf(map, [sourceId])) {
        const node = map.nodes.find(n => n.id === id);
        if (!node || premises.has(id) || !touched.has(id) || node.stale || !store.hasConclusions(map, node)) continue;
        store.flagForReview(node, { sourceId, kind: 'merged' }); flagged.push(id);
      }
    }
  }
  return { cancelled, flagged };
}

// What pins a source: its mode and every object it read.
const pinOf = source => (source?.mode === 'branch' ? ['branch', source.commit, source.split, source.base] : ['conflict', source?.stages?.base, source?.stages?.local, source?.stages?.incoming, source?.base]);
// The merge as preview and apply both see it. `request.pinned` ({ source, fingerprint }) is what the first preview read.
async function plan(store, mapId, request) {
  need(isRecord(request), 'Say what to merge.', 400, 'bad-request');
  need(typeof mapId === 'string' && mapFolderPattern.test(mapId), 'Map not found.', 404, 'no-map');
  const folder = path.dirname(store.file(mapId));
  need(await access(path.join(folder, 'map.json')).then(() => true, () => false), 'Map not found.', 404, 'no-map');
  const asked = request.conflict === true ? await conflictSource(folder) : await branchSource(folder, request.ref);
  const { base, local, incoming, bytes, source, bothWays } = await readVersions(folder, mapId, asked);
  const fingerprint = fingerprintOf(bytes);
  if (request.pinned !== undefined) {
    need(isRecord(request.pinned) && request.pinned.fingerprint === fingerprint, 'This map changed since the merge preview. Preview the merge again.', 409, 'changed');
    need(canonical(pinOf(request.pinned.source)) === canonical(pinOf(source)), 'What you are merging from changed since the preview. Preview the merge again.', 409, 'changed');
  }
  need(sameMap(base, local, incoming), 'These are not versions of one map: their ID, first idea or creation time differ.', 409, 'different-maps');
  // Like restoring a version, a merge from a branch waits for this side's running work: it is the user's own agent.
  need(source.mode === 'conflict' || !listOf(local.jobs).some(job => job.status === 'running'), 'Your agent is working on this map. Wait for it to finish, or stop it, before merging from a branch.', 409, 'running');
  const result = mergeMaps(base, local, incoming, { choices: isRecord(request.choices) ? request.choices : {} });
  const { cancelled, flagged } = settleMerged(store, result.map, { base, local, incoming });
  // Only what the merge itself breaks stops it: a problem either side already had, on the same record, is not new.
  const known = new Set([local, incoming].flatMap(version => validateMap(version, { folderId: mapId }).errors.map(problem => problem.key)));
  const problems = validateMap(result.map, { folderId: mapId }).errors.filter(problem => !known.has(problem.key));
  return { source, fingerprint, local, result, cancelled, flagged, problems, bothWays };
}
// What the merge would do with the choices made so far, exactly as apply would: what it compares with, whether the
// other side has also taken in this side's work (`bothWays`), changes from each side, conflicts (each with both whole versions and any choice), ideas flagged for review, links dropped, work
// cancelled, and any rule it would break. Writes nothing.
export async function previewMerge(store, mapId, request = {}) {
  const { source, fingerprint, result, cancelled, flagged, problems, bothWays } = await plan(store, mapId, request);
  return { mapId, source, fingerprint, bothWays, counts: result.counts,
    conflicts: result.conflicts.map(({ key, kind, label, local, incoming, reason, choice }) => ({ key, kind, label, local, incoming, ...(reason ? { reason } : {}), ...(choice ? { choice } : {}) })),
    flagged: flagged.map(id => ({ id, title: title(result.map, id) })), dropped: result.dropped, cancelled, problems: problems.map(({ code, at, message }) => ({ code, at, message })) };
}
// Applies a previewed merge with the user's choices. Refused with 409 when the map, the branch or the conflict changed
// since the first preview, when a conflict has no side chosen, or when the merge would break a rule of a valid map.
export function applyMerge(store, mapId, input, { actor = null } = {}) {
  return store.serial(async () => {
    need(isRecord(input) && isRecord(input.source) && typeof input.expectedFingerprint === 'string' && isRecord(input.choices ?? {}), 'Send the previewed merge and your choices.', 400, 'bad-request');
    const asked = input.source.mode === 'conflict' ? { conflict: true } : { ref: input.source.ref };
    const { source, fingerprint, local, result, flagged, cancelled, problems } = await plan(store, mapId, { ...asked, choices: input.choices, pinned: { source: input.source, fingerprint: input.expectedFingerprint } });
    const open = result.conflicts.filter(conflict => !conflict.choice);
    need(!open.length, `Choose a side for every conflict: ${open.length} left.`, 409, 'unchosen');
    need(!problems.length, `The merged map would not be valid, so nothing was saved: ${problems[0]?.message} (${problems[0]?.at}).`, 409, 'invalid');
    const { map } = result;
    // This side's own record of the commits it took in, so a later merge measures changes from the newest it can.
    if (source.mode === 'branch') map.merged = [...takenIn(local).filter(entry => entry.commit !== source.commit), { commit: source.commit, at: new Date().toISOString() }].slice(-mergedLimit);
    store.event(map, 'map-merged', map.rootId, source.mode === 'branch' ? `Merged ${source.ref} (${source.commit.slice(0, 12)}).` : 'Resolved a Git conflict.');
    store.track(map, fingerprint); // Saved only over the very file the preview read.
    await store.save(map, { actor, labels: ['map-merged'] });
    return { map: store.view(map), flagged, dropped: result.dropped, cancelled, conflictMode: source.mode === 'conflict' };
  });
}
