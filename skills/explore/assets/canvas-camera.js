// @ts-check
import { overviewView, focusedView, openingView, detailLevel } from './graph.js';
import { hideClashingCaptions, captionPasses } from './canvas.js';

// Where the canvas looks (UICODE-9): pan and zoom, fitting the whole map, centring the selected idea, and which
// captions fit. `state` is the app's: the view is state.x, state.y and state.scale, and `state.overview` says it shows the
// whole map. `busy()` is true while a drag is in flight; `minimap()` is the minimap panel, which follows the view.
// `frame` schedules work for the next frame, replaceable in tests.
export function canvasCamera({ $, state, busy, minimap, frame = run => requestAnimationFrame(run) }) {
  function transform() {
    const world = $('#world');
    world.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`; world.style.setProperty('--graph-scale', state.scale);
    const detail = detailLevel(state.scale, state.detail); if (detail !== state.detail) world.dataset.detail = state.detail = detail;
    minimap().view();
    $('#zoom-value').textContent = `${state.scale < .1 ? (state.scale * 100).toFixed(1) : Math.round(state.scale * 100)}%`;
    scheduleCaptions();
  }
  // Captions that would overlap another caption or idea are hidden (#233): at once after a render or a new selection,
  // and at most once a frame while zooming. Panning moves captions and ideas together, so it changes nothing.
  let captionFrame = 0;
  const captions = captionPasses(() => hideClashingCaptions($('#nodes').children, { selected: state.selected, positions: state.positions, far: state.detail === 'far' }));
  const captionKey = () => `${state.scale}|${state.selected}|${state.detail}|${$('#world').dataset.labels}`;
  function placeCaptions() {
    if (busy() || !state.map) return;
    captions.run(captionKey(), $('#canvas').clientWidth > 0); // A hidden canvas is not laid out.
  }
  function scheduleCaptions() {
    if (!captionFrame) captionFrame = frame(() => { captionFrame = 0; if (captions.due(captionKey())) placeCaptions(); });
  }
  function viewport() { return { width: $('#canvas').clientWidth, height: $('#canvas').clientHeight }; }
  // The positions of the ideas shown: on this map or growth step, and not folded away.
  function visiblePositions() {
    return Object.fromEntries((state.visibleMap?.nodes || []).filter(node => state.positions[node.id] && (!state.view || state.view.shown.has(node.id))).map(node => [node.id, state.positions[node.id]]));
  }
  // Sets the canvas view. `overview` says it shows the whole map, so a resize fits it again rather than centring.
  function setView(view, { overview = false } = {}) { state.overview = overview; Object.assign(state, view); transform(); }
  function fitMap() {
    if (!state.map || !$('#canvas').clientWidth) return; // Hidden behind the outline: the return to the map fits it.
    setView(overviewView(visiblePositions(), viewport()), { overview: true });
  }
  // How far out the wheel may zoom: the whole map's overview, at most 5%. Working out the overview walks every visible
  // idea, so it is kept until the ideas shown, their positions or the canvas size change, not redone on each wheel tick
  // (#154). A drag moves an idea in place, so it clears this itself (`forgetZoomFloor`).
  let zoomFloor = null;
  function minimumZoom() {
    const { width, height } = viewport(), key = [state.visibleMap, state.view, state.positions, width, height];
    if (!zoomFloor || zoomFloor.key.some((value, i) => value !== key[i])) zoomFloor = { key, scale: Math.min(.05, overviewView(visiblePositions(), { width, height }).scale) };
    return zoomFloor.scale;
  }
  function zoom(factor, cx = $('#canvas').clientWidth / 2, cy = $('#canvas').clientHeight / 2) {
    state.overview = false;
    const minimum = minimumZoom();
    const next = Math.max(minimum, Math.min(3, state.scale * factor)); const ratio = next / state.scale;
    state.x = cx - (cx - state.x) * ratio; state.y = cy - (cy - state.y) * ratio; state.scale = next; transform();
  }
  const panBy = (dx, dy) => { state.overview = false; state.x += dx; state.y += dy; transform(); };
  // A map opens showing all of it when that stays legible, otherwise centred on the selected idea (UX-34).
  function openView() {
    if (!state.map || !$('#canvas').clientWidth) return;
    const { view, overview } = openingView(overviewView(visiblePositions(), viewport()), () => centeredView());
    if (view) setView(view, { overview });
  }
  function centerSelected() { const view = centeredView(); if (view) setView(view); }
  function centeredView() {
    const node = state.visibleMap?.nodes.find(n => n.id === state.selected);
    if (!node || !$('#canvas').clientWidth) return null;
    const neighbors = state.visibleMap.nodes.filter(n => (n.parentId === node.id || n.id === node.parentId) && state.view.shown.has(n.id)).map(n => state.positions[n.id]);
    return focusedView(state.positions[node.id], viewport(), 1, neighbors);
  }
  return { transform, placeCaptions, viewport, visiblePositions, setView, fitMap, zoom, panBy, openView, centerSelected, forgetZoomFloor: () => { zoomFloor = null; } };
}
