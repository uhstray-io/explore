// Merge one map across two Git branches (H4), record by record. Pure: base, local and incoming are three versions of
// one map.json, and the result takes every record whole from one of them. Changes to different records combine on
// their own; a record both sides changed differently is a conflict the user settles by choosing a side, never by
// merged text. Only records are chosen here: the merged map's work and review are made consistent by the Store's own
// rules afterwards (merge-flow.mjs). Explore writes no merged text of its own and never runs a Git write command.
import { branchIds } from '../assets/graph.js';
import { removeIdeas } from './people.mjs';

export const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const canonical = value => JSON.stringify(value, (key, item) => (isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item));
export const listOf = value => (Array.isArray(value) ? value.filter(isRecord) : []);
const same = (a, b) => canonical(a) === canonical(b);
const byKey = (list, key) => new Map(listOf(list).map(item => [key(item), item]));
export const edgeKey = edge => `${edge.from} ${edge.type} ${edge.to}`;
const byId = item => item.id;
const requestsOf = map => listOf(map.assignments?.items), threadsOf = map => listOf(map.discussions?.threads);

// Keyed lists, merged record by record: { name, label, read, write, key, mine, optional }. Ideas, links (a link's
// note included) and the user's other records conflict when both sides changed one differently. A job never does:
// both sides changed one only by running it, and this side's record is kept (`mine`), since work is settled afterwards.
const collections = [
  { name: 'nodes', label: 'idea', read: map => map.nodes, write: (map, list) => { map.nodes = list; } },
  { name: 'edges', label: 'link', read: map => map.edges, write: (map, list) => { map.edges = list; }, key: edgeKey },
  { name: 'jobs', label: 'work', read: map => map.jobs, write: (map, list) => { map.jobs = list; }, mine: true },
  { name: 'proposals', label: 'agent review', read: map => map.proposals, write: (map, list) => { map.proposals = list; }, optional: true },
  { name: 'inbox', label: 'thought', read: map => map.inbox, write: (map, list) => { map.inbox = list; }, optional: true },
  { name: 'glossary', label: 'glossary term', read: map => map.glossary, write: (map, list) => { map.glossary = list; }, optional: true },
  { name: 'assignments', label: 'request to look at a branch', read: requestsOf, write: (map, list) => { map.assignments = { version: 1, items: list }; }, optional: true },
  { name: 'discussions', label: 'discussion', read: threadsOf, write: (map, list) => { map.discussions = { version: 1, threads: list }; }, optional: true },
  { name: 'adrs', label: 'decision record', read: map => map.adrs, write: (map, list) => { map.adrs = list; }, optional: true },
];
// Whole values: competing edits are a conflict; one side's edit is taken. `guidanceUpdatedAt` is not among them: every
// goal edit stamps it, so two sides that changed different goal fields would always conflict on it (#163). It is the
// later of the two sides' times instead, once the goal fields themselves are merged.
const wholeFields = ['title', 'originalIdea', 'mode', 'objective', 'successCriteria', 'projectBrief', 'library', 'adr'];
// Every other top-level field this version knows: merged below, or kept from this side (what makes it this map, its
// timestamps, and the `merged` record nothing reads any more). A field outside these came from a newer Explore, which
// this one cannot combine: when the two sides hold it differently the user chooses, never this side silently (#201).
const knownFields = new Set([...wholeFields, 'guidanceUpdatedAt', ...collections.map(({ name }) => name),
  'schemaVersion', 'minReader', 'id', 'rootId', 'revision', 'createdAt', 'updatedAt', 'demo', 'importedFrom', 'recoveredFrom', 'view', 'history', 'growth', 'merged']);

// The three-way choice for one record or value. `undefined` means absent (or deleted).
function pick(base, local, incoming) {
  if (same(local, incoming)) return { value: local };
  if (same(local, base)) return { value: incoming };
  if (same(incoming, base)) return { value: local };
  return { conflict: true };
}
// Which side a change merged by itself came from, for the counts.
function sideOf(value, { base, local, incoming }) {
  if (same(value, base)) return null;
  if (same(local, incoming)) return 'both';
  return same(value, local) ? 'local' : 'incoming';
}

// The ids of `id` and every idea below it in `version`, whatever order the ideas are listed in. The id counts even
// when `version` lacks it (this side's history may be what knew it).
function branchOf(version, id) {
  const ids = branchIds({ nodes: listOf(version.nodes) }, id);
  return ids.size ? ids : new Set([id]);
}
// Every idea a version knows it once had: in its growth history or named by its events.
const knownIds = version => new Set([...listOf(version.growth?.batches).flatMap(batch => (Array.isArray(batch.nodeIds) ? batch.nodeIds : [])), ...listOf(version.history).map(event => event.nodeId)].filter(id => typeof id === 'string'));
// Ideas one side deleted, where the other side worked: changed or added an idea at or below one, or added or changed a
// request to look at it or a discussion on it. An idea counts as deleted when the base had it, or when this side's own
// history shows it once had it (taken in by an earlier merge, then removed). One conflict at the highest deleted idea
// covers its whole branch: keeping the deleting side removes it; keeping the other restores it as that side has it.
function contestedDeletions(base, local, incoming) {
  const contests = [], baseNodes = byKey(base.nodes, byId), sides = { local, incoming };
  for (const [deleting, keeping] of [['local', 'incoming'], ['incoming', 'local']]) {
    const remaining = new Set(listOf(sides[deleting].nodes).map(byId)), known = knownIds(sides[deleting]), kept = byKey(sides[keeping].nodes, byId);
    const deleted = id => !remaining.has(id) && (baseNodes.has(id) || known.has(id));
    const changed = (list, item) => !same(item, list.find(other => other.id === item.id));
    const worked = [...[...kept.values()].filter(node => !same(node, baseNodes.get(node.id))).map(byId),
      ...[[requestsOf, requestsOf(base)], [threadsOf, threadsOf(base)]].flatMap(([read, before]) => read(sides[keeping]).filter(item => changed(before, item)).map(item => item.nodeId))];
    const tops = new Set();
    for (const id of worked) {
      let top = null;
      for (let at = kept.get(id), seen = new Set(); at && !seen.has(at.id); seen.add(at.id), at = kept.get(at.parentId)) if (deleted(at.id)) top = at.id;
      if (top) tops.add(top);
    }
    // The branch as the base had it; new ideas below it follow their parents through the usual rule and the survival pass.
    for (const id of tops) contests.push({ id, deleting, keeping, ids: branchOf(base, id) });
  }
  return contests;
}

// The merge, and what it asks: { map, conflicts, dropped, counts }. `choices` settles each conflict by key: 'local' or
// 'incoming'; anything else is no choice. A conflict with no choice keeps this side, so a preview can show a whole map,
// and stays listed unsettled. `dropped` are the links that went because an idea at one end did not survive.
export function mergeMaps(base, local, incoming, { choices = {} } = {}) {
  const map = structuredClone(local), conflicts = [], counts = { local: 0, incoming: 0, both: 0 };
  const chosen = key => (choices[key] === 'incoming' ? 'incoming' : choices[key] === 'local' ? 'local' : null);
  const settle = (key, kind, label, values, apply, { mine = false, count = true } = {}) => {
    const outcome = pick(values.base, values.local, values.incoming);
    if (!outcome.conflict || mine) {
      const value = outcome.conflict ? values.local : outcome.value, side = count && sideOf(value, values);
      if (side) counts[side]++;
      apply(value); return;
    }
    const choice = chosen(key);
    conflicts.push({ key, kind, label, base: values.base ?? null, local: values.local ?? null, incoming: values.incoming ?? null, ...(choice ? { choice } : {}) });
    apply(choice === 'incoming' ? values.incoming : values.local);
  };
  const setField = field => value => { if (value === undefined) delete map[field]; else map[field] = structuredClone(value); };
  for (const field of wholeFields) settle(`field:${field}`, 'field', field, { base: base[field], local: local[field], incoming: incoming[field] }, setField(field));
  const unknown = new Set([local, incoming].flatMap(version => Object.keys(version)).filter(field => !knownFields.has(field)));
  for (const field of unknown) {
    if (same(local[field], incoming[field])) continue;
    const key = `field:${field}`, choice = chosen(key);
    conflicts.push({ key, kind: 'field', label: field, reason: 'a field this version of Explore does not know, so it cannot combine the two',
      base: base[field] ?? null, local: local[field] ?? null, incoming: incoming[field] ?? null, ...(choice ? { choice } : {}) });
    setField(field)(choice === 'incoming' ? incoming[field] : local[field]);
  }
  const stamp = pick(base.guidanceUpdatedAt, local.guidanceUpdatedAt, incoming.guidanceUpdatedAt);
  const stamped = stamp.conflict ? [local.guidanceUpdatedAt, incoming.guidanceUpdatedAt].filter(time => typeof time === 'string').sort().at(-1) : stamp.value;
  setField('guidanceUpdatedAt')(stamped);

  // Deleted branches the other side worked in are settled whole: their ideas are fixed before ideas are merged one by one.
  // An idea inside two contested branches (one deleted on each side, one nested in the other) is settled by the smaller,
  // nearer branch, whichever side deleted first: the choice made at that idea itself always counts (#163).
  const fixed = { nodes: new Map() }, contests = contestedDeletions(base, local, incoming);
  for (const contest of contests) {
    const key = `nodes:${contest.id}`, choice = chosen(key);
    const version = side => listOf({ local, incoming }[side].nodes).find(node => node.id === contest.id) ?? null;
    conflicts.push({ key, kind: 'nodes', label: 'idea', reason: `deleted on ${contest.deleting === 'local' ? 'this side' : 'the incoming side'}, and worked on below it on the other`,
      base: listOf(base.nodes).find(node => node.id === contest.id) ?? null, local: version('local'), incoming: version('incoming'), ...(choice ? { choice } : {}) });
  }
  for (const contest of [...contests].sort((a, b) => a.ids.size - b.ids.size)) {
    const keep = (chosen(`nodes:${contest.id}`) ?? 'local') === contest.keeping, from = byKey({ local, incoming }[contest.keeping].nodes, byId);
    for (const id of contest.ids) if (!fixed.nodes.has(id)) fixed.nodes.set(id, keep ? from.get(id) ?? null : null);
  }
  for (const { name, label, read, write, key = byId, mine, optional } of collections) {
    const [b, l, i] = [base, local, incoming].map(version => byKey(read(version), key));
    if (optional && ![b, l, i].some(records => records.size)) continue;
    const out = [], settled = fixed[name] ?? new Map(), add = value => { if (value) out.push(structuredClone(value)); };
    for (const id of new Set([...l.keys(), ...i.keys(), ...b.keys()])) {
      if (settled.has(id)) add(settled.get(id));
      else settle(`${name}:${id}`, name, label, { base: b.get(id), local: l.get(id), incoming: i.get(id) }, add, { mine, count: name !== 'jobs' });
    }
    write(map, out);
  }

  // Positions: this side wins, the incoming side fills the gaps.
  map.view = { ...(incoming.view ?? {}), ...(local.view ?? {}), positions: { ...(incoming.view?.positions ?? {}), ...(local.view?.positions ?? {}) } };
  // Which ideas survive, once every choice is made: those that reach the first idea through surviving parents. The
  // rest go, with everything that only makes sense with them: links, work, requests, discussions, positions and folds.
  const surviving = branchIds(map, map.nodes.filter(node => node.id === map.rootId || !node.parentId).map(byId));
  const everyId = new Set([base, local, incoming, map].flatMap(version => listOf(version.nodes).map(byId)));
  const dropped = removeIdeas(map, new Set([...everyId].filter(id => !surviving.has(id))));

  // History: every event from both sides once, in time order.
  const events = new Map([base, local, incoming].flatMap(version => listOf(version.history)).map(event => [canonical(event), event]));
  map.history = [...events.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  // Growth: the base's batches, then the others' new ones by time, numbered on. A batch is the same batch whatever
  // number it was given, so one already merged before is never added twice.
  const batches = version => listOf(version.growth?.batches), unnumbered = batch => { const { sequence, ...rest } = batch; return canonical(rest); };
  const known = new Set(batches(base).map(unnumbered)), newer = [];
  for (const batch of [...batches(local), ...batches(incoming)]) if (!known.has(unnumbered(batch))) { known.add(unnumbered(batch)); newer.push(batch); }
  newer.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const last = Math.max(0, ...batches(base).map(batch => Number(batch.sequence) || 0));
  if (local.growth || incoming.growth) map.growth = { version: 1, batches: [...batches(base), ...newer.map((batch, i) => ({ ...batch, sequence: last + i + 1 }))] };
  map.revision = Math.max(local.revision ?? 0, incoming.revision ?? 0);
  return { map, conflicts, dropped, counts };
}
// The versions differ in what makes them one map: the merge is refused.
export function sameMap(...versions) {
  const [first, ...rest] = versions;
  return rest.every(version => version.id === first.id && version.rootId === first.rootId && version.createdAt === first.createdAt);
}
