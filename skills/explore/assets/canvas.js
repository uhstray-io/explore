// Drag helpers for the constellation canvas's connections: which connections an idea has and moving their ends in
// place. No DOM lookups of its own: callers pass the elements, so tests can use plain objects.
import { connectionPath } from './graph.js';

// The connections drawn to or from an idea, among the canvas's paths (#231). Read once when a drag starts.
export const connectionsOf = (paths, nodeId) => [...paths].filter(path => path.dataset.from === nodeId || path.dataset.to === nodeId);
// Moves those connections' ends to the ideas' current positions, and nothing else: during a drag only the dragged
// idea's connections change, so redrawing every connection on each pointer move was wasted work.
export function redrawConnections(paths, positions) {
  for (const path of paths) {
    const from = positions[path.dataset.from], to = positions[path.dataset.to];
    if (from && to) path.setAttribute('d', connectionPath(from, to));
  }
}
