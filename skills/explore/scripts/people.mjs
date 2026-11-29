// What people keep beside the ideas: discussions (H6), including threads for someone (#365), and requests to look at a
// branch saved before #365 folded them in (read-only). Neither is part of an idea's work, so work packets and briefs
// never carry them; an idea's Markdown view shows both; and both go with an idea a restart or a branch restore removes,
// as its jobs do, while the version saved before keeps them.
import { dropThreadsOn } from './discussions.mjs';
import { tidyFolds } from './folds.mjs';
import { requestsOn, isOpenRequest } from '../assets/former-requests.js';
import { threadsOn, isOpenThread } from '../assets/discussions.js';
export { discussionLines } from './discussions.mjs';

// What removing `ids` takes with it, all of it and what is still open, for a preview to name (`peopleRemovedWords`).
// A former request counts as a discussion, open until it was marked done.
export function peopleRemoved(map, ids) {
  const requests = requestsOn(map, ids), threads = threadsOn(map, ids);
  return { discussions: threads.length + requests.length, openDiscussions: threads.filter(isOpenThread).length + requests.filter(isOpenRequest).length };
}
// What a preview's hash covers: every such record whole, so anything asked or said on those ideas after it makes the
// preview out of date.
export const peopleOnIdeas = (map, ids) => [...requestsOn(map, ids), ...threadsOn(map, ids)].map(record => JSON.stringify(record)).sort();
export function dropOnIdeas(map, ids) {
  if (requestsOn(map, ids).length) map.assignments.items = map.assignments.items.filter(item => !ids.has(item.nodeId));
  dropThreadsOn(map, ids);
}
// Removes these ideas and everything that only makes sense with them: links at either end, their work, requests and
// discussions on them, their positions and folds. Resolves the links removed. A restart and a merge (H4) both do this.
export function removeIdeas(map, ids) {
  const links = map.edges.filter(edge => ids.has(edge.from) || ids.has(edge.to));
  map.nodes = map.nodes.filter(node => !ids.has(node.id));
  map.edges = map.edges.filter(edge => !ids.has(edge.from) && !ids.has(edge.to));
  map.jobs = map.jobs.filter(job => !ids.has(job.nodeId));
  dropOnIdeas(map, ids);
  for (const id of ids) delete map.view?.positions?.[id];
  tidyFolds(map);
  return links;
}
