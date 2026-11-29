// When an idea is complete, and when its body is findings rather than its premise. Shared by the Store and the modules
// it loads; it imports only the view's job check, so job types can use it with no
// import cycle back to the Store, which re-exports both.
import { isInvestigationJob } from '../assets/workspace-view.js';

// A finished investigation of this idea that still counts. Only branch investigations complete an idea or
// count as its findings; other job types never do, and runs from before a restart are history.
export const currentRun = (node, job) => job.nodeId === node.id && isInvestigationJob(job) && job.status === 'completed' && !job.stale && !job.restartedAt && !!job.result;
export function isCompleted(map, node) {
  return !!node.completedAt || node.status === 'explored' || map.jobs.some(job => currentRun(node, job) && !job.result.questions?.length);
}
export function hasFindings(map, node) {
  return node.status === 'explored' || (map.jobs || []).some(job => currentRun(node, job) && job.result.body === node.body && job.result.summary === node.summary);
}
// Each idea's jobs in map order, gathered in one pass for code that asks about every idea (#154). Both functions
// above read only `jobs`, so passing `ownJobs(node)` gives the same answer without scanning every job per idea.
export function jobsByNode(map) {
  const byNode = new Map();
  for (const job of map.jobs || []) { const list = byNode.get(job.nodeId); if (list) list.push(job); else byNode.set(job.nodeId, [job]); }
  return node => ({ jobs: byNode.get(node.id) ?? [] });
}
