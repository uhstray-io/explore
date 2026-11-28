// What people keep beside the ideas: requests to look at a branch (H7) and discussions (H6). Neither is part of an
// idea's work, so work packets and briefs never carry them; an idea's Markdown view shows both; and both go with an idea
// a restart or a branch restore removes, as its jobs do, while the version saved before keeps them.
import { dropRequestsOn } from './assignments.mjs';
import { dropThreadsOn } from './discussions.mjs';
import { requestsOn, isOpenAssignment } from '../assets/assignments.js';
import { threadsOn, isOpenThread } from '../assets/discussions.js';
export { assignmentLines } from './assignments.mjs';
export { discussionLines } from './discussions.mjs';

// What removing `ids` takes with it, all of it and what is still open, for a preview to name (`peopleRemovedWords`).
export function peopleRemoved(map, ids) {
  const requests = requestsOn(map, ids), threads = threadsOn(map, ids);
  return { requests: requests.length, openRequests: requests.filter(isOpenAssignment).length, discussions: threads.length, openDiscussions: threads.filter(isOpenThread).length };
}
// What a preview's hash covers: every such record whole, so anything asked or said on those ideas after it makes the
// preview out of date.
export const peopleOnIdeas = (map, ids) => [...requestsOn(map, ids), ...threadsOn(map, ids)].map(record => JSON.stringify(record)).sort();
export function dropOnIdeas(map, ids) { dropRequestsOn(map, ids); dropThreadsOn(map, ids); }
