// Merge one map across two Git branches (H4), record by record. Pure: base, local and incoming are three versions of
// one map.json, and the result takes every record whole from one of them. Changes to different records combine on
// their own; a record both sides changed differently is a conflict the user settles by choosing a side, never by
// merged text. Only records are chosen here: the merged map's work and review are made consistent by the Store's own
// rules afterwards (merge-flow.mjs). Explore writes no merged text of its own and never runs a Git write command.
import { removeIdeas } from './restart.mjs';

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const canonical = value => JSON.stringify(value, (key, item) => (isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item));
const same = (a, b) => canonical(a) === canonical(b);
const listOf = value => (Array.isArray(value) ? value.filter(isRecord) : []);
const byKey = (list, key) => new Map(listOf(list).map(item => [key(item), item]));
export const edgeKey = edge => `${edge.from} ${edge.type} ${edge.to}`;
const byId = item => item.id;

// Keyed lists, merged record by record: { name, label, read, write, key, mine }. Ideas, links (a link's note included)
// and the user's other records conflict when both sides changed one differently. A job never does: both sides changed
// one only by running it, and this side's record is kept (`mine`), since work is settled afterwards anyway.
const collections = [
  { name: 'nodes', label: 'idea', read: map => map.nodes, write: (map, list) => { map.nodes = list; } },
  { name: 'edges', label: 'link', read: map => map.edges, write: (map, list) => { map.edges = list; }, key: edgeKey },
  { name: 'jobs', label: 'work', read: map => map.jobs, write: (map, list) => { map.jobs = list; }, mine: true },
  { name: 'proposals', label: 'agent review', read: map => map.proposals, write: (map, list) => { map.proposals = list; }, optional: true },
  { name: 'inbox', label: 'thought', read: map => map.inbox, write: (map, list) => { map.inbox = list; }, optional: true },
  { name: 'glossary', label: 'glossary term', read: map => map.glossary, write: (map, list) => { map.glossary = list; }, optional: true },
  { name: 'assignments', label: 'request to look at a branch', read: map => map.assignments?.items, write: (map, list) => { map.assignments = { version: 1, items: list }; }, optional: true },
  { name: 'discussions', label: 'discussion', read: map => map.discussions?.threads, write: (map, list) => { map.discussions = { version: 1, threads: list }; }, optional: true },
];
// Whole values: competing edits are a conflict; one side's edit is taken.
const wholeFields = ['title', 'originalIdea', 'mode', 'objective', 'successCriteria', 'guidanceUpdatedAt', 'projectBrief', 'library'];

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

// The ids of `id` and every idea below it in `version`.
function branchOf(version, id) {
  const ids = new Set([id]), nodes = listOf(version.nodes);
  for (let grew = true; grew;) { grew = false; for (const node of nodes) if (!ids.has(node.id) && ids.has(node.parentId)) { ids.add(node.id); grew = true; } }
  return ids;
}
// An idea one side deleted, where the other side changed or added anything at or below it: one conflict at the highest
// deleted idea, covering its whole branch. Keeping the deleting side removes that branch; keeping the other restores
// it as that side has it.
function contestedDeletions(base, local, incoming) {
  const contests = [], baseIds = new Set(listOf(base.nodes).map(byId));
  for (const [deleting, keeping] of [['local', 'incoming'], ['incoming', 'local']]) {
    const sides = { local, incoming }, remaining = new Set(listOf(sides[deleting].nodes).map(byId));
    const kept = byKey(sides[keeping].nodes, byId), baseNodes = byKey(base.nodes, byId), tops = new Set();
    for (const node of kept.values()) {
      if (same(node, baseNodes.get(node.id))) continue;
      let top = null;
      for (let at = node, seen = new Set(); at && !seen.has(at.id); seen.add(at.id), at = kept.get(at.parentId)) if (baseIds.has(at.id) && !remaining.has(at.id)) top = at.id;
      if (top) tops.add(top);
    }
    for (const id of tops) contests.push({ id, deleting, keeping, ids: new Set([...branchOf(base, id), ...branchOf(sides[keeping], id)]) });
  }
  return contests;
}

// The merge, and what it asks: { map, conflicts, dropped, counts }. `choices` settles each conflict by key: 'local' or
// 'incoming'. A conflict with no choice keeps this side, so a preview can show a whole map, and stays listed unsettled.
// `dropped` are the links that went because an idea at one end did not survive.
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
  for (const field of wholeFields) settle(`field:${field}`, 'field', field, { base: base[field], local: local[field], incoming: incoming[field] }, value => { if (value === undefined) delete map[field]; else map[field] = structuredClone(value); });

  // Deleted branches the other side worked on: settled whole, before ideas one by one.
  const contested = new Map();
  for (const contest of contestedDeletions(base, local, incoming)) {
    const key = `nodes:${contest.id}`, choice = chosen(key), keep = (choice ?? 'local') === contest.keeping;
    const version = side => listOf({ local, incoming }[side].nodes).find(node => node.id === contest.id) ?? null;
    conflicts.push({ key, kind: 'nodes', label: 'idea', reason: `deleted on ${contest.deleting === 'local' ? 'this side' : 'the incoming side'}, and changed or added to below it on the other`,
      base: listOf(base.nodes).find(node => node.id === contest.id) ?? null, local: version('local'), incoming: version('incoming'), ...(choice ? { choice } : {}) });
    for (const id of contest.ids) if (!contested.has(id)) contested.set(id, keep ? contest.keeping : null);
  }
  for (const { name, label, read, write, key = byId, mine, optional } of collections) {
    const [b, l, i] = [base, local, incoming].map(version => byKey(read(version), key));
    if (optional && ![b, l, i].some(records => records.size)) continue;
    const out = [];
    for (const id of new Set([...l.keys(), ...i.keys(), ...b.keys()])) {
      if (name === 'nodes' && contested.has(id)) { const side = contested.get(id), value = side && { local: l, incoming: i }[side].get(id); if (value) out.push(structuredClone(value)); continue; }
      settle(`${name}:${id}`, name, label, { base: b.get(id), local: l.get(id), incoming: i.get(id) }, value => { if (value !== undefined) out.push(structuredClone(value)); }, { mine, count: name !== 'jobs' });
    }
    write(map, out);
  }

  // Positions: this side wins, the incoming side fills the gaps.
  map.view = { ...(incoming.view ?? {}), ...(local.view ?? {}), positions: { ...(incoming.view?.positions ?? {}), ...(local.view?.positions ?? {}) } };
  // Which ideas survive, once every choice is made: those that reach the first idea through surviving parents. The
  // rest go, with everything that only makes sense with them: links, work, requests, discussions, positions and folds.
  const surviving = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const node of map.nodes) if (!surviving.has(node.id) && (node.id === map.rootId || !node.parentId || surviving.has(node.parentId))) { surviving.add(node.id); grew = true; }
  }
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
