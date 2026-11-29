// @ts-check
// When an idea is complete, and when its body is findings rather than its premise. Shared by the Store and the modules
// it loads; it imports only the view's job check, so job types can use it with no
// import cycle back to the Store, which re-exports both.
import { isInvestigationJob } from '../assets/jobs.js';

// A finished investigation of this idea that still counts. Only branch investigations complete an idea or
// count as its findings; other job types never do, and runs from before a restart are history.
export const currentRun = (node, job) => job.nodeId === node.id && isInvestigationJob(job) && job.status === 'completed' && !job.stale && !job.restartedAt && !!job.result;
// The `…In` forms take a job list, either the whole map's or just this idea's from `jobsByNode` (#154).
export function isCompletedIn(jobs, node) {
  return !!node.completedAt || node.status === 'explored' || jobs.some(job => currentRun(node, job) && !job.result.questions?.length);
}
export function hasFindingsIn(jobs, node) {
  return node.status === 'explored' || jobs.some(job => currentRun(node, job) && job.result.body === node.body && job.result.summary === node.summary);
}
export const isCompleted = (map, node) => isCompletedIn(map.jobs || [], node);
export const hasFindings = (map, node) => hasFindingsIn(map.jobs || [], node);
// Each idea's jobs in map order, gathered in one pass for code that asks about every idea (#154), so `isCompletedIn`
// and `hasFindingsIn` need not scan every job per idea.
export function jobsByNode(map) {
  const byNode = new Map();
  for (const job of map.jobs || []) { const list = byNode.get(job.nodeId); if (list) list.push(job); else byNode.set(job.nodeId, [job]); }
  return node => byNode.get(node.id) ?? [];
}
