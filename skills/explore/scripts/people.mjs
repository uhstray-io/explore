// @ts-check
// What people keep beside the ideas: discussions (H6), including threads for someone (#365), and requests to look at a
// branch saved before #365 folded them in (read-only). Neither is part of an idea's work, so work packets and briefs
// never carry them; an idea's Markdown view shows both; and both go with an idea a restart or a branch restore removes,
// as its jobs do, while the version saved before keeps them. Which blocks hold such records is map-blocks.mjs's
// `onIdeas` (CORE-5).
import { recordsOnIdeas, dropPeopleOnIdeas, dropAllOnIdeas } from './map-blocks.mjs';
export { discussionLines } from './discussions.mjs';

// What removing `ids` takes with it, all of it and what is still open, for a preview to name (`peopleRemovedWords`).
// A former request counts as a discussion, a closed one: nothing can act on it now.
export function peopleRemoved(map, ids) {
  const records = recordsOnIdeas(map, ids);
  return { discussions: records.length, openDiscussions: records.filter(({ open }) => open).length };
}
// What a preview's hash covers: every such record whole, so anything asked or said on those ideas after it makes the
// preview out of date.
export const peopleOnIdeas = (map, ids) => recordsOnIdeas(map, ids).map(({ record }) => JSON.stringify(record)).sort();
export const dropOnIdeas = dropPeopleOnIdeas;
// Removes these ideas and everything that only makes sense with them (every block's `onIdeas`: links at either end,
// their work, requests and discussions on them, their positions and folds). Returns the links removed. A restart and a
// merge (H4) both do this.
export function removeIdeas(map, ids) {
  const links = map.edges.filter(edge => ids.has(edge.from) || ids.has(edge.to));
  map.nodes = map.nodes.filter(node => !ids.has(node.id));
  dropAllOnIdeas(map, ids);
  return links;
}
