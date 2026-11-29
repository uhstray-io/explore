// @ts-nocheck
// The rules every change to a map follows (CORE-7, #198): pure functions of a map, with no file I/O and no
// registry import. A rule that needs a job type's hooks takes the registry, and one that queues work takes this copy's
// queued-work ledger (SEC-5), so feature modules can import these without importing the Store.
import { downstreamOf } from '../assets/graph.js';
import { newHypothesis } from '../assets/hypothesis.js';
import { isCompleted, hasFindings } from './completion.mjs';
import { shortId as id, edgeKey, textField, now } from './fields.mjs';
import { validId as isExploreId, isOpenJob, openJobKey } from './map-validation.mjs';
import { need } from './problem.mjs';

export const INVESTIGATE = 'investigate';
export function jobTypeOf(job) { return job.type || INVESTIGATE; }
export function isInvestigation(job) { return jobTypeOf(job) === INVESTIGATE; }
// A registered job type's definition, or null for one this version does not know.
export function jobTypeIn(registry, type) { return Object.hasOwn(registry.jobTypes, type) ? registry.jobTypes[type] : null; }

export function object(value, field) {
  need(value && typeof value === 'object' && !Array.isArray(value), `${field} must be an object.`);
  return value;
}
// The Store's text check: fields.mjs's textField, refusing with a Problem. An optional field left out is '', which
// callers store as an empty summary or body; null and '' are still refused, as before.
export const text = (value, field, max = 12000, optional = false) => (optional && value === undefined ? '' : textField(value, field, max, message => need(false, message)));
export function validId(value) { need(isExploreId(value), 'Invalid identifier.'); return value; }

// What an investigation result sets on its idea beside the findings: options (C1), limitations (C3), claims (C2) and
// the agent's interpretations (K6).
export const resultOwnedFields = ['options', 'optionsLimit', 'recommendation', 'limitations', 'claims', 'assumptions'];

// Stops open work without running anything. An investigation leaves its idea interrupted; other kinds
// release what they held, so a pending regeneration gives its question back. Returns the stopped jobs.
// `within`, a Set of idea IDs, limits this to the work and ideas of one branch (E2).
export function deactivateOpenWork(registry, map, { error, at, runningOnly = false, within = null } = {}) {
  const inScope = id => !within || within.has(id);
  const stopped = map.jobs.filter(job => (runningOnly ? job.status === 'running' : isOpenJob(job)) && inScope(job.nodeId));
  for (const job of stopped) {
    Object.assign(job, { status: 'interrupted' }, at ? { finishedAt: at } : {}, error ? { error } : {});
    if (!isInvestigation(job)) { jobTypeIn(registry, jobTypeOf(job))?.release?.({ map, job }); continue; }
    const node = map.nodes.find(n => n.id === job.nodeId);
    if (node) node.status = 'interrupted';
  }
  // Once all open work has stopped, no idea can still be waiting or running.
  if (!runningOnly) for (const node of map.nodes) if (inScope(node.id) && ['queued', 'running'].includes(node.status)) node.status = 'interrupted';
  return stopped;
}
export function event(map, type, nodeId, detail = '', extra = {}) { map.history.push({ at: now(), type, nodeId, detail, ...extra }); }
export function affectedBy(map, nodeIds) { return downstreamOf(map, nodeIds); }
export function flagForReview(node, { sourceId, kind }) {
  node.stale = true;
  const causes = [...(node.reviewCauses || []), { sourceId, kind, at: now() }];
  if (causes.length > 20) node.earlierCauses = true;
  node.reviewCauses = causes.slice(-20);
}
// Findings or a completed run that other work may rely on, and so must be flagged when what it built on changes.
export function hasConclusions(map, node) { return hasFindings(map, node) || isCompleted(map, node); }
// An idea's findings start again from `premise`; its answers and history stay.
export function resetFindings(node, premise) {
  Object.assign(node, { prompt: premise, body: premise, summary: premise.slice(0, 600), sources: [], reviewState: 'unreviewed', stale: false });
  if (node.hypothesis?.proposed) node.hypothesis.proposed = null;
  for (const key of ['completedAt', ...resultOwnedFields, 'reviewCauses', 'earlierCauses', 'reaffirmedAt', 'clearedAt', 'replacedBy', 'resolvedBy', 'acceptedAt', 'acceptedBy']) delete node[key];
}
export function invalidatePremises(map, nodeId, kind = 'premise-revised') { invalidate(map, affectedBy(map, nodeId), { sourceId: nodeId, kind }); }
// Ideas whose basis changed: findings are flagged, questions asked on the old basis are set aside, and waiting
// for an answer ends.
export function invalidate(map, ids, { sourceId, kind }) {
  const at = now();
  for (const node of map.nodes) if (ids.has(node.id)) {
    if (hasConclusions(map, node)) flagForReview(node, { sourceId, kind });
    node.contentRevision++;
    for (const question of node.questions) if (!question.supersededAt) question.supersededAt = at;
    if (node.status === 'awaiting-answer') node.status = 'interrupted';
  }
}
export function recordGrowth(map, nodes = [], edges = []) {
  if (!nodes.length && !edges.length) return;
  need(!map.growth || (map.growth.version === 1 && Array.isArray(map.growth.batches)), 'This map uses an unsupported growth history format.', 409);
  const growth = map.growth || { version: 1, batches: [] };
  const knownNodes = new Set(growth.batches.flatMap(batch => batch.nodeIds || []));
  const knownEdges = new Set(growth.batches.flatMap(batch => batch.edges || []).map(edgeKey));
  const addedNodes = nodes.filter(node => { if (knownNodes.has(node.id)) return false; knownNodes.add(node.id); return true; });
  const addedEdges = edges.filter(edge => { const key = edgeKey(edge); if (knownEdges.has(key)) return false; knownEdges.add(key); return true; });
  if (!addedNodes.length && !addedEdges.length) return;
  const at = now();
  const sequence = growth.batches.reduce((last, batch) => Number.isSafeInteger(batch.sequence) ? Math.max(last, batch.sequence) : last, 0) + 1;
  for (const node of addedNodes) node.createdAt = at;
  for (const edge of addedEdges) edge.createdAt = at;
  growth.batches.push({ sequence, at, nodeIds: addedNodes.map(node => node.id), edges: addedEdges.map(({ from, to, type }) => ({ from, to, type })) });
  map.growth = growth;
}
export function enqueue(queued, map, node, reason) {
  need(!isCompleted(map, node), 'This branch is complete. Add a new direction instead.', 409);
  const existing = unlessElsewhere(queued, map, map.jobs.find(j => j.nodeId === node.id && isInvestigation(j) && isOpenJob(j)));
  if (existing) return existing;
  const job = { id: id('job'), nodeId: node.id, status: 'queued', reason, createdAt: now() };
  // New work for the branch, such as the user's Retry, ends an interrupted run's chance to deliver (AGENT-8).
  for (const old of map.jobs) if (old.nodeId === node.id && old.interruptedBy === 'restart') { delete old.interruptedBy; delete old.claimHash; }
  map.jobs.push(job); node.status = 'queued'; queued.add(map.id, job);
  event(map, 'activated', node.id, reason);
  return job;
}
// Queues work of a registered type other than investigate. It never changes the idea's status.
// At most one open job per type, idea (or the whole map) and optional subject such as a question.
export function enqueueJob({ registry, queued }, map, { type, nodeId = null, subjectId = null, reason, input }) {
  const definition = jobTypeIn(registry, type);
  need(definition && type !== INVESTIGATE, 'Unknown kind of work.');
  need((definition.target === 'map') === (nodeId === null), definition.target === 'map' ? 'This work covers the whole map.' : 'Choose an idea for this work.');
  if (nodeId !== null) need(map.nodes.some(n => n.id === nodeId), 'Node not found.', 404);
  if (subjectId !== null) validId(subjectId);
  const existing = unlessElsewhere(queued, map, map.jobs.find(j => isOpenJob(j) && openJobKey(j) === openJobKey({ type, nodeId, subjectId })));
  if (existing) return existing;
  const job = {
    id: id('job'), type, nodeId, ...(subjectId !== null ? { subjectId } : {}), status: 'queued',
    reason: text(reason || definition.reason || definition.label, 'Reason', 2000), ...(input !== undefined ? { input } : {}), createdAt: now()
  };
  map.jobs.push(job); queued.add(map.id, job);
  event(map, 'job-queued', nodeId, `${definition.label}. ${job.reason}`);
  return job;
}
// The open job a request here would repeat, or null. The same work queued in another copy (SEC-5) never stands in
// for it: that copy's job is cancelled, and the request queues its own. Nothing is released, since the new job holds
// what the old one did.
export function unlessElsewhere(queued, map, existing) {
  if (existing?.status !== 'queued' || queued.has(map.id, existing)) return existing ?? null;
  Object.assign(existing, { status: 'cancelled', finishedAt: now(), error: 'Replaced by the same work asked for in this copy.' });
  event(map, 'job-cancelled', existing.nodeId ?? null, `${existing.type ?? 'investigate'}; queued in another copy, replaced by the same work asked for here`);
  return null;
}
// A new idea, suggested. A hypothesis (K13) gets its record, with how to test it.
export function node(title, body, kind = 'research', parentId = null, { test = '' } = {}) {
  return { id: id('node'), title, prompt: body, body, summary: body.slice(0, 600), kind, parentId, status: 'suggested',
    reviewState: 'unreviewed', contentRevision: 1, questions: [], sources: [], stale: false, createdAt: now(), ...(kind === 'hypothesis' ? { hypothesis: newHypothesis(test) } : {}) };
}
// A user statement changed what these ideas rest on: the findings of every idea below or depending on `sourceId`
// need another look; their questions stay. Changing an answer and recording a hypothesis's outcome both do this.
export function flagAffected(map, sourceId, kind) {
  for (const id of affectedBy(map, sourceId)) {
    const other = map.nodes.find(node => node.id === id);
    if (id !== sourceId && other && hasConclusions(map, other)) flagForReview(other, { sourceId, kind });
  }
}
export function stopCompletedRepeat(map, node) {
  for (const job of map.jobs.filter(j => j.nodeId === node.id && isInvestigation(j) && isOpenJob(j))) {
    job.status = 'cancelled'; job.finishedAt = now(); job.error = 'Completed branches stay complete. Add a new direction.';
  }
  node.status = 'explored';
  event(map, 'repeat-stopped', node.id, 'Legacy repeat investigation stopped; saved content and job history preserved.');
}
