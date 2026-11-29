// @ts-check
import { connectionsOf, redrawConnections, canvasKeyTarget } from './canvas.js';
import { wheelGesture, pinchTracker } from './canvas-gestures.js';

// The canvas's pointer and keys (UICODE-9): scroll pans; Ctrl or ⌘ with the wheel, a trackpad pinch and two fingers zoom
// at the pointer (#158); dragging the background pans and dragging an idea moves it; Alt + arrows move the focused idea.
// `state` is the app's; `camera` is canvas-camera.js. `nodeCard(id)` finds an idea's button. The drag in flight is this
// module's own (`busy()`), as is the flag that swallows the click ending a drag (`consumeClick()`).
export function canvasPointer({ $, state, camera, act, renderMap, renderEdges, selectNode, focusNode, revealInspector, nodeCard }) {
  const canvas = $('#canvas');
  let gesture = null, suppressClick = false;
  const suppressNextClick = () => { suppressClick = true; setTimeout(() => { suppressClick = false; }, 100); };
  const atCanvas = (x, y) => { const rect = canvas.getBoundingClientRect(); return [x - rect.left, y - rect.top]; };
  canvas.addEventListener('wheel', event => {
    event.preventDefault(); if (gesture || !state.map) return;
    const step = wheelGesture(event); if (step.zoom) camera.zoom(step.zoom, ...atCanvas(event.clientX, event.clientY)); else camera.panBy(step.pan.dx, step.pan.dy);
  }, { passive: false });
  const pinch = pinchTracker();
  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') {
      pinch.down(event);
      // A second finger turns a drag into a pinch: an idea being moved goes back, and nothing is saved.
      if (pinch.pinching() && gesture) {
        const ended = gesture; gesture = null; canvas.classList.remove('dragging'); suppressNextClick();
        if (canvas.hasPointerCapture(ended.pointer)) canvas.releasePointerCapture(ended.pointer);
        if (ended.nodeId) renderMap(false, true);
      }
    }
    if (event.button !== 0 || !event.isPrimary || gesture || pinch.pinching() || state.mutating || !state.map) return;
    const node = event.target.closest('.node');
    if (node && state.historyStep !== null) return;
    gesture = { pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: state.x, y: state.y, scale: state.scale, nodeId: node?.dataset.node,
      position: node ? { ...state.positions[node.dataset.node] } : null, paths: node ? connectionsOf($('#edges').children, node.dataset.node) : [], moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    const step = event.pointerType === 'touch' ? pinch.move(event) : null;
    if (step) { camera.zoom(step.factor, ...atCanvas(step.x, step.y)); camera.panBy(step.dx, step.dy); return; }
    if (!gesture || event.pointerId !== gesture.pointer) return;
    const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true; canvas.classList.add('dragging');
    if (gesture.nodeId) {
      const pos = { x: gesture.position.x + dx / gesture.scale, y: gesture.position.y + dy / gesture.scale }; state.positions[gesture.nodeId] = pos; camera.forgetZoomFloor();
      const el = nodeCard(gesture.nodeId); el.style.left = `${pos.x}px`; el.style.top = `${pos.y}px`; redrawConnections(gesture.paths, state.positions);
    } else { state.overview = false; state.x = gesture.x + dx; state.y = gesture.y + dy; camera.transform(); }
  });
  async function finishGesture(event) {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    const finished = gesture; gesture = null; canvas.classList.remove('dragging');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (finished.moved) suppressNextClick();
    if (event.type !== 'pointerup') { renderMap(); return; }
    if (finished.moved && finished.nodeId) renderEdges(); // Only the dragged idea's connections followed it (#231).
    if (finished.nodeId) {
      if (finished.moved) {
        selectNode(finished.nodeId);
        $('#saved-state').textContent = 'Saving position…';
        await act(finished.nodeId, 'position', { ...state.positions[finished.nodeId] });
      } else {
        suppressNextClick();
        focusNode(finished.nodeId); revealInspector();
      }
    }
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, finishGesture);
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, event => { if (event.pointerType === 'touch') pinch.up(event); });
  $('#nodes').addEventListener('keydown', async event => {
    const target = canvasKeyTarget(event, state.visibleMap, state.view.shown); // Arrows, Home, Enter and Space (#246).
    if (target !== undefined) { event.preventDefault(); if (target && !gesture) focusNode(target); return; }
    const node = event.target.closest('.node');
    if (!node || !event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault(); if (state.mutating || gesture || state.historyStep !== null) return;
    const id = node.dataset.node, pos = state.positions[id];
    const x = pos.x + (event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0);
    const y = pos.y + (event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0);
    selectNode(id); await act(id, 'position', { x, y }); nodeCard(id)?.focus();
  });
  return {
    busy: () => Boolean(gesture),
    // The click that ends a drag is not a click: true once, for that click.
    consumeClick() { if (!suppressClick) return false; suppressClick = false; return true; },
  };
}
