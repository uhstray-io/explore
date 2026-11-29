// @ts-check
import { createHash } from 'node:crypto';
import { isInvestigation } from './map-rules.mjs';
import { isCompleted } from './completion.mjs';
import { signatureMatches } from './neighbourhood.mjs';
import { isOpenJob } from './map-validation.mjs';

// Claim policy: whether a claim may still deliver or fail its job, and what a delivery or action created. Pure
// functions over a map and its jobs; the Store turns a refusal into its own error and saves.

// A claim key works only with this server's token, so shared map files keep just its one-way hash.
// Maps saved before that keep `claimKey` until their next save converts it.
export const claimHashOf = key => createHash('sha256').update(key).digest('hex');
export const holdsClaim = (job, key) => typeof key === 'string' && key !== '' && (job.claimHash ? job.claimHash === claimHashOf(key) : job.claimKey === key);

// AGENT-8 (#273): an investigation interrupted only by a server restart still delivers, as if it had kept running,
// while nothing it read has changed, its branch is not completed and no newer work for it is queued or running.
// Nothing is re-queued: this only keeps research the agent already finished.
export function deliverableAfterRestart(map, job) {
  if (job.status !== 'interrupted' || job.interruptedBy !== 'restart' || !isInvestigation(job) || !job.inputSignature) return false;
  const node = map.nodes.find(n => n.id === job.nodeId);
  return !!node && !isCompleted(map, node) && signatureMatches(map, node, job.inputSignature)
    && !map.jobs.some(other => other !== job && other.nodeId === job.nodeId && isInvestigation(other) && isOpenJob(other));
}

// Why a claim cannot deliver or fail its job (AGENT-7): one message and code per cause, the same for `result`,
// `result --check` and `fail`, as { message, status, code }, or null when it may. The key is checked before the
// status, so a wrong key never reveals the job's state. `completed` is left to the caller: a result repeats, a fail
// is refused.
const stoppedJob = {
  cancelled: ['This work was stopped, by the user in the browser or because it was no longer needed. Discard the result.', 'job-cancelled'],
  interrupted: ['This work was interrupted (by a server restart or an earlier version being restored) and can no longer deliver: something it read changed, the branch was completed or newer work for it was queued. Tell the user it needs Retry in the browser.', 'job-interrupted'],
  failed: ['This job has already failed and is no longer running. Discard the result.', 'job-failed'],
};
export function claimRefusal(map, job, claimKey) {
  if (!job) return { message: 'No job with this ID is on this map.', status: 404, code: 'job-unknown' };
  if (!holdsClaim(job, claimKey)) return { message: 'This claim does not match the job: it was claimed again or the claim is from another copy. Discard the result.', status: 409, code: 'claim-mismatch' };
  if (job.status === 'running' || job.status === 'completed' || deliverableAfterRestart(map, job)) return null;
  const [message, code] = stoppedJob[job.status] ?? ['This work is no longer running.', 'job-not-running'];
  return { message, status: 409, code };
}

// What a delivered result added (AGENT-26), so the agent need not page through the map to find it: the directions
// an investigation suggested, kept on its job, and the questions it asked, which carry its job ID.
export function createdByJob(map, job) {
  const nodes = (job.createdNodeIds ?? []).map(nodeId => map.nodes.find(n => n.id === nodeId)).filter(Boolean).map(({ id, title }) => ({ id, title }));
  const questions = map.nodes.flatMap(n => (n.questions ?? []).filter(q => q.jobId === job.id).map(q => ({ id: q.id, nodeId: n.id })));
  return { nodes, questions };
}
// What an action added: the IDs a map holds before it, then what is new after it.
export const idsIn = map => ({ nodes: new Set(map.nodes.map(n => n.id)), questions: new Set(map.nodes.flatMap(n => (n.questions ?? []).map(q => q.id))) });
export const addedSince = (map, before) => !before ? { nodes: [], questions: [] } : {
  nodes: map.nodes.filter(n => !before.nodes.has(n.id)).map(({ id, title }) => ({ id, title })),
  questions: map.nodes.flatMap(n => (n.questions ?? []).filter(q => !before.questions.has(q.id)).map(q => ({ id: q.id, nodeId: n.id }))),
};
