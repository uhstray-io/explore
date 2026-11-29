// @ts-check
// How the canvas reads a wheel and two fingers (#158). Pure: the app applies what these return.

// Lines and pages, which some mice report, in pixels.
const pixels = event => (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
// A wheel or a trackpad. With Ctrl or ⌘ it zooms at the pointer: a trackpad pinch arrives in Chrome, Edge and Firefox as
// a wheel with ctrlKey set, in small steps, so the zoom follows the distance rather than counting ticks. Otherwise it
// pans the view by the scroll, both ways, as in most canvas tools; the zoom buttons and keys stay.
// Returns { zoom: factor } or { pan: { dx, dy } }.
export function wheelGesture(event) {
  const unit = pixels(event), dy = event.deltaY * unit;
  if (event.ctrlKey || event.metaKey) return { zoom: Math.exp(-Math.max(-250, Math.min(250, dy)) * 0.002) };
  return { pan: { dx: -event.deltaX * unit, dy: -dy } };
}

// Two fingers on a touch screen: how far apart they are and where between them, each move. `down`, `move` and `up` take
// pointer events; `move` returns null until two pointers are down, then { factor, x, y, dx, dy }: the zoom since the
// last move about the midpoint (x, y), and how far that midpoint moved.
export function pinchTracker() {
  const pointers = new Map();
  let last = null;
  const measure = () => {
    const [a, b] = [...pointers.values()];
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  return {
    down(event) { pointers.set(event.pointerId, { x: event.clientX, y: event.clientY }); last = pointers.size === 2 ? measure() : null; },
    move(event) {
      if (!pointers.has(event.pointerId)) return null;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size !== 2 || !last) return null;
      const now = measure(), step = { factor: now.distance / last.distance, x: now.x, y: now.y, dx: now.x - last.x, dy: now.y - last.y };
      last = now; return step;
    },
    up(event) { pointers.delete(event.pointerId); last = pointers.size === 2 ? measure() : null; },
    // Two fingers are down: a pinch, not a drag.
    pinching: () => pointers.size >= 2,
    // Any finger still down from a pinch, so the one left does not start a drag.
    touching: () => pointers.size > 0,
  };
}
