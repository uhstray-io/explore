// A new direction under an idea, made one way for Add a direction and Jot a direction (`suggest`) and for an old
// map's thought added as a direction (#371): a suggested child, never activated, in one growth batch. A hypothesis (K13) carries how to test it. `unique`
// refuses a title the idea already has a direction for, as agent suggestions are refused.
import { hypothesisTest } from './hypotheses.mjs';
import { existingChild } from './result-checks.mjs';

export const directionKinds = new Set(['research', 'hypothesis']);
class DirectionProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new DirectionProblem(message, status); };

export function addDirection(store, map, parent, { title, body, kind = 'research', test }, { detail, unique = false } = {}) {
  need(directionKinds.has(kind), 'Choose a direction or a hypothesis.');
  need(!unique || !existingChild(map, parent, title), `“${title}” is already a direction under this idea.`, 409);
  return placeDirection(store, map, parent, store.node(title, body, kind, parent.id, kind === 'hypothesis' ? { test: hypothesisTest(test, message => need(false, message)) } : {}), { detail });
}
// The steps every new inactive direction shares (a suggestion, a changed premise, a "what if"): it joins the map under
// `parent`, linked and recorded as one growth batch, with its event. Returns the child.
export function placeDirection(store, map, parent, child, { event = 'suggested', detail } = {}) {
  const edge = { from: parent.id, to: child.id, type: 'contains' };
  map.nodes.push(child); map.edges.push(edge);
  store.recordGrowth(map, [child], [edge]);
  store.event(map, event, child.id, detail);
  return child;
}
