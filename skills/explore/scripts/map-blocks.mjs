// @ts-nocheck
// Every top-level field of map.json, classified once (CORE-5, #196). Restore (versions.mjs), its preview
// (compareVersion), the Git-conflict merge (merge.mjs) and removing ideas (people.mjs: restart, branch restore, merge)
// read this table instead of keeping their own lists, so a new block cannot reach one of them and miss another. A test
// fails when a map that uses every feature has a top-level key that is neither a core key nor listed here.
//
// Each block: { key,
//   restore   true when restoring a version replaces it; `list: true` restores an absent one as [] (older maps).
//   preview   { count, differs(current, snapshot) } names the count the restore preview reports (restoreSummary words it).
//   merge     'whole' (one side's value), 'kept' (this side's, or merged by its own rule in merge.mjs), or a keyed list
//             { label, read, write, key, mine, optional }: merged record by record.
//   onIdeas   { drop(map, ids), records(map, ids), open(record) } for blocks whose records belong to ideas: dropped with
//             them, and (with `records`) counted in a preview of removing them. }
import { edgeKey, isRecord, listOf } from './fields.mjs';
import { dropThreadsOn } from './discussions.mjs';
import { tidyFolds } from './folds.mjs';
import { requestsOn } from '../assets/former-requests.js';
import { threadsOn, isOpenThread } from '../assets/discussions.js';

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// How many entries differ between two lists, added or removed (an edit counts both ways).
function entryDifference(a, b) {
  const entries = list => new Set((Array.isArray(list) ? list : []).map(entry => JSON.stringify(entry)));
  const left = entries(a), right = entries(b);
  return [...right].filter(entry => !left.has(entry)).length + [...left].filter(entry => !right.has(entry)).length;
}
const changed = (current, snapshot, key) => !same(current[key], snapshot[key]);
const goalFields = ['mode', 'objective', 'successCriteria'];

// What makes a map this map, and the counters every save changes: never restored, merged as this side has them.
export const coreKeys = new Set(['schemaVersion', 'minReader', 'id', 'revision', 'createdAt', 'updatedAt', 'demo', 'importedFrom', 'recoveredFrom']);

export const mapBlocks = [
  { key: 'title', restore: true, merge: 'whole', preview: { count: 'titleChanged', differs: (a, b) => changed(a, b, 'title') } },
  { key: 'originalIdea', restore: true, merge: 'whole', preview: { count: 'originalIdeaChanged', differs: (a, b) => changed(a, b, 'originalIdea') } },
  // The goal (A1): three fields, previewed as one change.
  ...goalFields.map(key => ({ key, restore: true, merge: 'whole', preview: { count: 'guidanceChanged', differs: (a, b) => goalFields.some(field => changed(a, b, field)) } })),
  // Every goal edit stamps it, so as a whole value two sides that changed different goal fields would always conflict
  // on it (#163): the merge takes the later of the two sides' times instead.
  { key: 'guidanceUpdatedAt', restore: false, merge: 'kept' },
  { key: 'rootId', restore: true, merge: 'kept' },
  // Ideas and links: the preview counts them itself (nodesAdded, linksRemoved, ...).
  { key: 'nodes', restore: true, merge: { label: 'idea', read: map => map.nodes, write: (map, list) => { map.nodes = list; } } },
  { key: 'edges', restore: true, merge: { label: 'link', read: map => map.edges, write: (map, list) => { map.edges = list; }, key: edgeKey },
    onIdeas: { drop: (map, ids) => { map.edges = map.edges.filter(edge => !ids.has(edge.from) && !ids.has(edge.to)); } } },
  // A job never conflicts: both sides changed one only by running it, and this side's record is kept, since work is
  // settled afterwards.
  { key: 'jobs', restore: true, merge: { label: 'work', read: map => map.jobs, write: (map, list) => { map.jobs = list; }, mine: true },
    onIdeas: { drop: (map, ids) => { map.jobs = map.jobs.filter(job => !ids.has(job.nodeId)); } } },
  { key: 'glossary', restore: true, list: true, preview: { count: 'termsChanged', differs: (a, b) => entryDifference(a.glossary, b.glossary) },
    merge: { label: 'glossary term', read: map => map.glossary, write: (map, list) => { map.glossary = list; }, optional: true } },
  // The thought inbox (K8), read-only since #371: old maps still carry it.
  { key: 'inbox', restore: true, list: true, preview: { count: 'thoughtsChanged', differs: (a, b) => entryDifference(a.inbox, b.inbox) },
    merge: { label: 'thought', read: map => map.inbox, write: (map, list) => { map.inbox = list; }, optional: true } },
  { key: 'proposals', restore: true, list: true, preview: { count: 'reviewsChanged', differs: (a, b) => entryDifference(a.proposals, b.proposals) },
    merge: { label: 'agent review', read: map => map.proposals, write: (map, list) => { map.proposals = list; }, optional: true } },
  // Requests to look at a branch, saved before #365 folded them into discussions (H7).
  { key: 'assignments', restore: true, preview: { count: 'assignmentsChanged', differs: (a, b) => entryDifference(a.assignments?.items, b.assignments?.items) },
    merge: { label: 'request to look at a branch', read: map => listOf(map.assignments?.items), write: (map, list) => { map.assignments = { version: 1, items: list }; }, optional: true },
    onIdeas: { records: requestsOn, open: () => false,
      drop: (map, ids) => { if (requestsOn(map, ids).length) map.assignments.items = map.assignments.items.filter(item => !ids.has(item.nodeId)); } } },
  // Comment threads (H6), including threads for someone (#365).
  { key: 'discussions', restore: true, preview: { count: 'discussionsChanged', differs: (a, b) => entryDifference(a.discussions?.threads, b.discussions?.threads) },
    merge: { label: 'discussion', read: map => listOf(map.discussions?.threads), write: (map, list) => { map.discussions = { version: 1, threads: list }; }, optional: true },
    onIdeas: { records: threadsOn, open: isOpenThread, drop: dropThreadsOn } },
  { key: 'projectBrief', restore: true, merge: 'whole', preview: { count: 'briefChanged', differs: (a, b) => changed(a, b, 'projectBrief') } },
  // Kept out of restore on purpose (references/format.md): pin and archive state, an older Explore's decision record
  // settings and records, and the record of merges from a branch.
  { key: 'library', restore: false, merge: 'whole' },
  { key: 'adr', restore: false, merge: 'whole' },
  { key: 'adrs', restore: false, merge: { label: 'decision record', read: map => map.adrs, write: (map, list) => { map.adrs = list; }, optional: true } },
  { key: 'merged', restore: false, merge: 'kept' },
  // Layout, the event log and growth history: restore keeps today's; the merge combines them by its own rules.
  { key: 'view', restore: false, merge: 'kept',
    onIdeas: { drop: (map, ids) => { for (const id of ids) delete map.view?.positions?.[id]; tidyFolds(map); } } },
  { key: 'history', restore: false, merge: 'kept' },
  { key: 'growth', restore: false, merge: 'kept' },
];

export const blockKeys = new Set(mapBlocks.map(block => block.key));
// Restore: the fields it replaces, and those restored as [] when an older map lacks them.
export const restorableFields = mapBlocks.filter(block => block.restore).map(block => block.key);
export const listFields = new Set(mapBlocks.filter(block => block.list).map(block => block.key));
// Merge: whole values, and keyed lists in the order they are merged.
export const wholeFields = mapBlocks.filter(block => block.merge === 'whole').map(block => block.key);
export const collections = mapBlocks.filter(block => isRecord(block.merge)).map(({ key, merge }) => ({ name: key, ...merge }));
export const knownFields = new Set([...coreKeys, ...blockKeys]);

// The preview's counts beyond ideas and links: a number for list blocks, true or false for whole values.
export function previewCounts(current, snapshot) {
  const counts = {};
  for (const { preview } of mapBlocks) {
    if (!preview) continue;
    const value = preview.differs(current, snapshot);
    counts[preview.count] = typeof value === 'number' ? (counts[preview.count] ?? 0) + value : !!(counts[preview.count] || value);
  }
  return counts;
}
const peopleBlocks = mapBlocks.filter(block => block.onIdeas?.records);
// The records people keep on `ids` (discussions, and requests saved before #365, which count as closed discussions).
export const recordsOnIdeas = (map, ids) => peopleBlocks.flatMap(({ onIdeas }) => onIdeas.records(map, ids).map(record => ({ record, open: onIdeas.open(record) })));
// Drops what people keep on `ids`: a branch restore handles links, work and layout itself.
export function dropPeopleOnIdeas(map, ids) { for (const { onIdeas } of peopleBlocks) onIdeas.drop(map, ids); }
// Drops from every block what belongs to `ids` (not the ideas themselves): links, work, people's records, layout.
export function dropAllOnIdeas(map, ids) { for (const { onIdeas } of mapBlocks) onIdeas?.drop(map, ids); }
