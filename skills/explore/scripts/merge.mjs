// Merge one map across two Git branches (H4), record by record. Pure: base, local and incoming are three versions of
// one map.json, and the result takes every record whole from one of them. Changes to different records combine on
// their own; a record both sides changed differently is a conflict the user settles by choosing a side, never by
// merged text. Explore writes no merged text of its own and never runs a Git write command.
import { isOpenJob, openJobKey } from './map-validation.mjs';
import { downstreamOf } from '../assets/graph.js';
import { hasFindings } from './completion.mjs';

// Records keyed by what makes them the same record across versions.
const canonical = value => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item));
const same = (a, b) => canonical(a) === canonical(b);
const byKey = (list, key) => new Map((Array.isArray(list) ? list : []).map(item => [key(item), item]));
const edgeKey = edge => `${edge.from} ${edge.type} ${edge.to}`;
// Collections merged by id, record by record: [where they live, label, read, write].
const collections = [
  ['nodes', 'idea', map => map.nodes, (map, list) => { map.nodes = list; }],
  ['proposals', 'agent review', map => map.proposals, (map, list) => { map.proposals = list; }],
  ['inbox', 'thought', map => map.inbox, (map, list) => { map.inbox = list; }],
  ['glossary', 'glossary term', map => map.glossary, (map, list) => { map.glossary = list; }],
  ['assignments', 'request to look at a branch', map => map.assignments?.items, (map, list) => { map.assignments = { version: 1, items: list }; }],
  ['discussions', 'discussion', map => map.discussions?.threads, (map, list) => { map.discussions = { version: 1, threads: list }; }],
  ['adrs', 'decision record', map => map.adrs, (map, list) => { if (list.length || map.adrs) map.adrs = list; }],
];
// Whole values: competing edits are a conflict; one side's edit is taken.
const wholeFields = ['title', 'originalIdea', 'mode', 'objective', 'successCriteria', 'guidanceUpdatedAt', 'projectBrief', 'library', 'adr'];

// Three-way choice for one record or value. `undefined` means absent (or deleted).
function pick(base, local, incoming) {
  if (same(local, incoming)) return { value: local };
  if (same(local, base)) return { value: incoming };
  if (same(incoming, base)) return { value: local };
  return { conflict: true };
}

// The merge, and what it would ask: { map, conflicts, flagged, dropped, cancelled, counts }. `choices` settles each
// conflict by key: 'local' or 'incoming'. Without a choice, a conflict keeps the local side so the preview can show a
// whole map, and `conflicts` lists it unsettled.
export function mergeMaps(base, local, incoming, { choices = {} } = {}) {
  const map = structuredClone(local), conflicts = [], counts = { local: 0, incoming: 0, both: 0 };
  const settle = (key, kind, label, values, apply) => {
    const outcome = pick(values.base, values.local, values.incoming);
    if (!outcome.conflict) { if (!same(outcome.value, values.base)) counts[same(outcome.value, values.local) && !same(values.local, values.incoming) ? 'local' : same(values.local, values.incoming) ? 'both' : 'incoming']++; apply(outcome.value); return; }
    const choice = choices[key];
    conflicts.push({ key, kind, label, local: values.local ?? null, incoming: values.incoming ?? null, base: values.base ?? null, ...(choice ? { choice } : {}) });
    apply(choice === 'incoming' ? values.incoming : values.local);
  };
  for (const field of wholeFields) settle(`field:${field}`, 'field', field, { base: base[field], local: local[field], incoming: incoming[field] }, value => { if (value === undefined) delete map[field]; else map[field] = structuredClone(value); });
  for (const [name, label, read, write] of collections) {
    const [b, l, i] = [base, local, incoming].map(version => byKey(read(version), item => item?.id));
    if (![b, l, i].some(records => records.size)) continue;
    const ids = [...new Set([...l.keys(), ...i.keys(), ...b.keys()])], out = [];
    for (const id of ids) settle(`${name}:${id}`, name, label, { base: b.get(id), local: l.get(id), incoming: i.get(id) }, value => { if (value !== undefined) out.push(structuredClone(value)); });
    write(map, out);
  }
  // An idea one side deleted while the other added a direction under it: the deletion is a conflict too.
  const kept = new Set(map.nodes.map(node => node.id));
  for (const [side, other] of [[local, incoming], [incoming, local]]) {
    for (const node of other.nodes) {
      if (!node.parentId || kept.has(node.parentId) || !base.nodes.every(b => b.id !== node.id)) continue;
      const key = `nodes:${node.parentId}`; if (conflicts.some(conflict => conflict.key === key)) continue;
      const parent = { base: base.nodes.find(n => n.id === node.parentId), local: local.nodes.find(n => n.id === node.parentId), incoming: incoming.nodes.find(n => n.id === node.parentId) };
      conflicts.push({ key, kind: 'nodes', label: 'idea', ...Object.fromEntries(Object.entries(parent).map(([k, v]) => [k, v ?? null])), reason: 'deleted on one side, with a new direction under it on the other', ...(choices[key] ? { choice: choices[key] } : {}) });
      const chosen = choices[key] === 'incoming' ? parent.incoming : choices[key] === 'local' ? parent.local : (side === local ? parent.local : parent.incoming) ?? parent.base;
      if (chosen) { map.nodes.push(structuredClone(chosen)); kept.add(chosen.id); }
    }
  }
  // Links by (from, to, type), added or removed on either side; a link whose idea did not survive is dropped and listed.
  const [be, le, ie] = [base, local, incoming].map(version => byKey(version.edges, edgeKey));
  const edges = [], dropped = [];
  for (const key of new Set([...le.keys(), ...ie.keys()])) {
    const inBase = be.has(key), inLocal = le.has(key), inIncoming = ie.has(key);
    if (inBase && (!inLocal || !inIncoming)) continue; // Removed on one side.
    const edge = structuredClone(le.get(key) ?? ie.get(key));
    if (kept.has(edge.from) && kept.has(edge.to)) edges.push(edge); else dropped.push(edge);
  }
  map.edges = edges;
  // A direction whose parent did not survive goes with it, as a restart would remove it.
  map.nodes = map.nodes.filter(node => !node.parentId || kept.has(node.parentId) || node.id === map.rootId);
  // Jobs by id: added or removed on either side; a job both sides changed keeps the local record (work state is
  // normalised below anyway). Jobs on ideas that did not survive go with them.
  const [bj, lj, ij] = [base, local, incoming].map(version => byKey(version.jobs, job => job.id));
  map.jobs = [...new Set([...lj.keys(), ...ij.keys()])].filter(id => !(bj.has(id) && (!lj.has(id) || !ij.has(id)))).map(id => structuredClone(same(lj.get(id), bj.get(id)) && ij.has(id) ? ij.get(id) : lj.get(id) ?? ij.get(id)))
    .filter(job => !job.nodeId || kept.has(job.nodeId));
  // History: every event from both sides once, in time order.
  const events = new Map([...base.history, ...local.history, ...incoming.history].map(event => [canonical(event), event]));
  map.history = [...events.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  // Growth: the base's batches, then the others by time, numbered on.
  const baseBatches = base.growth?.batches ?? [], seen = new Set(baseBatches.map(canonical));
  const newer = [...(local.growth?.batches ?? []), ...(incoming.growth?.batches ?? [])].filter(batch => !seen.has(canonical(batch)) && (seen.add(canonical(batch)), true)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (local.growth || incoming.growth) map.growth = { version: 1, batches: [...baseBatches, ...newer.map((batch, i) => ({ ...batch, sequence: (baseBatches.at(-1)?.sequence ?? 0) + i + 1 }))] };
  // Positions: local wins, incoming fills the gaps.
  map.view = { ...(incoming.view ?? {}), ...(local.view ?? {}), positions: { ...(incoming.view?.positions ?? {}), ...(local.view?.positions ?? {}) } };
  for (const id of Object.keys(map.view.positions)) if (!kept.has(id)) delete map.view.positions[id];
  // Work: nothing is left running, as after a restart, and no idea keeps two open jobs of one kind.
  const at = new Date().toISOString(), cancelled = [];
  for (const job of map.jobs) if (job.status === 'running') {
    Object.assign(job, { status: 'interrupted', finishedAt: at, error: 'Interrupted by a merge. Retry to continue.' });
    const node = map.nodes.find(n => n.id === job.nodeId); if (node && node.status === 'running') node.status = 'interrupted';
  }
  const open = new Map();
  for (const job of [...map.jobs].sort((a, b) => Number(ij.has(a.id) && !lj.has(a.id)) - Number(ij.has(b.id) && !lj.has(b.id)))) {
    if (!isOpenJob(job)) continue;
    const key = openJobKey(job);
    if (open.has(key)) { Object.assign(job, { status: 'cancelled', finishedAt: at, error: 'Cancelled by a merge: the other side already had this work queued.' }); cancelled.push(job.id); } else open.set(key, job);
  }
  // A cancelled duplicate goes before the work kept, so an idea's latest job is the one still queued.
  map.jobs = [...map.jobs.filter(job => cancelled.includes(job.id)), ...map.jobs.filter(job => !cancelled.includes(job.id))];
  // Review: an idea whose premise or answers one side changed, below or depended on by an idea with findings the other
  // side changed, is flagged so its findings get another look. Answers are never touched.
  const flagged = [];
  const premise = node => node && canonical([node.prompt, node.body && node.status !== 'explored' ? node.body : null, node.questions?.map(q => [q.id, q.answer, q.answerState])]);
  const changedPremise = side => new Set(side.nodes.filter(node => { const b = base.nodes.find(n => n.id === node.id); return b && premise(b) !== premise(node); }).map(node => node.id));
  const changedAny = side => new Set(side.nodes.filter(node => !same(node, base.nodes.find(n => n.id === node.id))).map(node => node.id));
  for (const [one, other] of [[local, incoming], [incoming, local]]) {
    const premises = changedPremise(one), touched = changedAny(other);
    if (!premises.size) continue;
    for (const id of downstreamOf(map, [...premises])) {
      const node = map.nodes.find(n => n.id === id);
      if (node && touched.has(id) && !premises.has(id) && hasFindings(map, node) && !node.stale && !flagged.includes(id)) { node.stale = true; flagged.push(id); }
    }
  }
  map.revision = Math.max(local.revision ?? 0, incoming.revision ?? 0);
  return { map, conflicts, flagged, dropped, cancelled, counts };
}
// The versions differ in what makes them one map: the merge is refused.
export function sameMap(...versions) {
  const [first, ...rest] = versions;
  return rest.every(version => version.id === first.id && version.rootId === first.rootId && version.createdAt === first.createdAt);
}
