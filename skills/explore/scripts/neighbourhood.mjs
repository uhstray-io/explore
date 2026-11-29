import { hypothesisOf, outcomeNow } from '../assets/hypothesis.js';
import { createHash } from 'node:crypto';
import { effectiveAnswerState, isAssumption } from '../assets/questions.js';

// The ideas an agent reads around one idea: the root, the path up to it, semantic neighbours of those, and
// transitive dependencies, without expanding other branches' children. Shared by every packet that reads
// nearby ideas and by the signature that tells whether work became stale while it ran. `reachedBy` says how each idea
// outside the path came in: the link that touched the neighbourhood (`edge`), or the idea it is a prerequisite of
// (`prerequisiteOf`), so a ranking can say why without walking the map again (C13).
// Ideas are looked up by ID and the dependency links listed once per walk, not once per step (#154).
export function neighbourhoodWalk(map, node) {
  const ids = new Set([node.id, map.rootId]), reachedBy = new Map(), byId = new Map(map.nodes.map(n => [n.id, n]));
  let parent = node.parentId;
  while (parent && !ids.has(parent)) { ids.add(parent); parent = byId.get(parent)?.parentId; }
  for (const e of map.edges) if (e.type !== 'contains' && (ids.has(e.from) || ids.has(e.to))) {
    for (const end of [e.from, e.to]) if (!ids.has(end)) { ids.add(end); reachedBy.set(end, { edge: e }); }
  }
  const dependencies = map.edges.filter(e => e.type === 'depends_on');
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of dependencies) if (ids.has(e.from) && !ids.has(e.to)) { ids.add(e.to); reachedBy.set(e.to, { prerequisiteOf: e.from }); changed = true; }
  }
  return { ids, reachedBy };
}
const neighbourhood = (map, node) => neighbourhoodWalk(map, node).ids;
// The idea and its neighbourhood, in map order.
export function contextNodes(map, node, ids = neighbourhood(map, node)) {
  return map.nodes.filter(n => ids.has(n.id));
}
// The answers a packet sends for a nearby idea: its latest three. Ranking reads the same ones, so no reason rests on
// an answer the agent never sees.
export const sentAnswers = n => n.questions.filter(q => q.answer).slice(-3);
// Changes when any idea in the neighbourhood changes content (premise, findings or an answer), or when a link
// touching the neighbourhood is added or removed: work reading it would then read a different map.
export function signature(map, node) {
  const remembered = signatures?.get(map)?.get(node.id);
  if (remembered) return remembered;
  const nodes = contextNodes(map, node), ids = new Set(nodes.map(n => n.id));
  const links = map.edges.filter(e => e.type !== 'contains' && (ids.has(e.from) || ids.has(e.to))).map(e => `${e.from} ${e.type} ${e.to}`).sort();
  const value = `v2:${createHash('sha256').update(JSON.stringify([nodes.map(n => [n.id, n.contentRevision]), links])).digest('hex')}`;
  if (signatures) { if (!signatures.has(map)) signatures.set(map, new Map()); signatures.get(map).set(node.id, value); }
  return value;
}
// While `run` runs, each idea's signature is worked out once, so showing a map whose ideas hold many finished
// research jobs walks each neighbourhood once rather than once per job (#154). `run` must not change the map: it is
// for reads such as building the app's view of it.
let signatures = null;
export function withSignaturesRemembered(run) {
  const outer = signatures;
  signatures = new WeakMap();
  try { return run(); } finally { signatures = outer; }
}
// The signature before links counted (stored without a prefix by earlier versions of Explore).
const contentSignature = (map, node) => createHash('sha256').update(JSON.stringify(contextNodes(map, node).map(n => [n.id, n.contentRevision]))).digest('hex');
// Whether `stored` still describes the neighbourhood, compared with the formula it was made with, so results
// saved by an earlier version are not all suddenly out of date.
export function signatureMatches(map, node, stored) {
  return typeof stored === 'string' && (stored.startsWith('v2:') ? stored === signature(map, node) : stored === contentSignature(map, node));
}
// The other ideas in the neighbourhood for a packet: the root first, then nearest first by parent links and
// connections, so trimming from the end leaves out the farthest. Each idea's neighbours are gathered once (#154).
export function nearbyIdeas(map, node) {
  const ids = neighbourhood(map, node), distance = new Map([[node.id, 0]]), queue = [node.id];
  const parentOf = new Map(), childrenOf = new Map(), linksOf = new Map();
  const add = (index, key, value) => { const list = index.get(key); if (list) list.push(value); else index.set(key, [value]); };
  for (const n of map.nodes) { if (!parentOf.has(n.id)) parentOf.set(n.id, n.parentId); add(childrenOf, n.parentId, n.id); }
  for (const e of map.edges) if (e.type !== 'contains') { add(linksOf, e.from, e.to); if (e.to !== e.from) add(linksOf, e.to, e.from); }
  const linked = id => [parentOf.get(id), ...(childrenOf.get(id) ?? []), ...(linksOf.get(id) ?? [])];
  while (queue.length) {
    const id = queue.shift();
    for (const next of linked(id)) if (next && ids.has(next) && !distance.has(next)) { distance.set(next, distance.get(id) + 1); queue.push(next); }
  }
  const order = n => n.id === map.rootId ? -1 : distance.get(n.id) ?? Infinity;
  return contextNodes(map, node, ids).filter(n => n.id !== node.id).sort((a, b) => order(a) - order(b));
}

const clip = (s, length) => s.length > length ? s.slice(0, length) + '\n[Shortened; read the linked node for detail.]' : s;
// How sure a saved answer is, as packets state it.
export function certaintyFields(question) {
  const certainty = effectiveAnswerState(question);
  // The user's note on what would disprove an assumption (K6) travels with it.
  return certainty ? { answerState: certainty.state, ...(certainty.recorded ? {} : { certaintyRecorded: false }), ...(isAssumption(question) && question.disproveIf ? { disproveIf: question.disproveIf.length > 300 ? `${question.disproveIf.slice(0, 299)}…` : question.disproveIf } : {}) } : {};
}
// A saved answer as packets show it, keeping how sure it is and whether it came from an earlier premise.
export const answerBrief = (q, { question = 200, answer = 300 } = {}) => ({ question: clip(q.text, question), answer: clip(q.answer, answer), ...certaintyFields(q), ...(q.supersededAt ? { supersededAt: q.supersededAt } : {}) });
// One nearby idea in a packet: enough to keep accepted, provisional and stale material apart.
export const nearbyBrief = n => ({ id: n.id, title: n.title, summary: clip(n.summary, 500), premise: clip(n.prompt || n.body, 600),
  answers: sentAnswers(n).map(q => answerBrief(q)), status: n.status, reviewState: n.reviewState, stale: n.stale,
  ...(hypothesisOf(n) ? { kind: 'hypothesis', outcome: outcomeNow(n) } : {}) });
// An idea's researched findings, or '' while its body is still only the premise.
export const ownFindings = node => node.body === node.prompt ? '' : node.body;
