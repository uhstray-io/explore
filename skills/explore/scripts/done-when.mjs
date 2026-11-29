// @ts-check
import { canSetDoneWhen, normalizeDoneWhen, doneWhenMax } from '../assets/done-when.js';
import { need } from './problem.mjs';
import { isCompleted } from './completion.mjs';
import { event } from './map-rules.mjs';

// A branch's stopping point (K4): what the user says would be enough. Only the user's actions set it; it never
// flags findings or queues work, and an agent's result cannot carry it.
// The one place it changes, from `activate` or `set-done-when`. A complete or running branch is refused before the
// text is looked at; the text becomes one line of at most 400 characters, and empty clears it. Returns whether it
// changed; a change records done-when-set.
export function applyDoneWhen(map, node, value) {
  const completed = isCompleted(map, node);
  if (!canSetDoneWhen(node, completed)) need(false, completed ? 'This branch is complete, so its stopping point stays as it was.' : 'This branch is running and already has its instructions. Stop it first to change when it is done.', 409);
  need(typeof value === 'string', 'Say when the branch is done as text, or leave it empty.');
  const next = normalizeDoneWhen(value);
  need(next.length <= doneWhenMax, `When the branch is done must be at most ${doneWhenMax} characters.`);
  if ((node.doneWhen ?? '') === next) return false;
  if (next) node.doneWhen = next; else delete node.doneWhen;
  event(map, 'done-when-set', node.id, next ? 'Stopping point set.' : 'Stopping point cleared.');
  return true;
}

export const doneWhenActions = {
  // User-only. `doneWhen`.
  'set-done-when': { target: 'node', apply: ({ map, node, input }) => { need(applyDoneWhen(map, node, input.doneWhen), 'Nothing changed.', 409); } },
};
