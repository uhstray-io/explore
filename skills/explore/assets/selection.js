// @ts-check
import { canvasTabStop } from './canvas.js';
import { visibleSelection } from './workspace-view.js';

// Choosing an idea (UICODE-9). `select(id)` marks it on the canvas, in the address, the inspector and the outline;
// `focusNode(id)` also reveals it, folded or not, and brings it into view. `state` is the app's. The rest are the
// page's: `reveal(id)` unfolds the branch that hides an idea (folds.js) and chooses it once shown; `outline()` is the
// outline panel; `afterSelect()` redraws what follows the selection; `closeOverview()`, `hideFinder()`,
// `centerSelected()`, `nodeCard(id)`, `showAddress()`, `openEditor(name)` and `toast`. `markCanvas(selected, tabStop)`
// is the canvas renderer's `select`, the one owner of the chosen idea's mark (canvas-view.js).
export function selection({ $, state, reveal, outline, afterSelect, closeOverview, hideFinder, centerSelected, nodeCard, showAddress, openEditor, toast, markCanvas }) {
  function select(nodeId) {
    state.selected = visibleSelection(state.visibleMap, nodeId);
    showAddress();
    markCanvas(state.selected, state.view && canvasTabStop(state.visibleMap, state.view.shown, state.selected));
    $('#focus-selected').disabled = !state.selected; afterSelect();
  }
  function focusNode(nodeId) {
    if (!state.positions[nodeId] || !state.visibleMap.nodes.some(node => node.id === nodeId)) return;
    if (!state.view.shown.has(nodeId)) return reveal(nodeId); // It chooses the idea once shown.
    select(nodeId);
    hideFinder();
    closeOverview();
    if (outline().active()) { outline().focusRow(nodeId); return; }
    centerSelected();
    nodeCard(nodeId)?.focus({ preventScroll: true });
  }
  // Explore this as a direction (F2): Add a direction on that idea, opened once it is shown and chosen. It is prefilled
  // unless the user has a draft of their own there; an earlier hypothesis's prefill they left as it was is replaced.
  async function exploreAsDirection({ nodeId, title, body }) {
    const [titleKey, bodyKey] = [`${nodeId}-title`, `${nodeId}-branch`], last = state.prefilled[nodeId];
    if ((!state.drafts[titleKey] && !state.drafts[bodyKey]) || (state.drafts[titleKey] === last?.title && state.drafts[bodyKey] === last?.body)) {
      Object.assign(state.drafts, { [titleKey]: title, [bodyKey]: body }); state.prefilled[nodeId] = { title, body };
    } else toast('Your own draft there is kept. Clear it to use this hypothesis instead.');
    await focusNode(nodeId); if (state.selected === nodeId) openEditor('suggest');
  }
  return { select, focusNode, exploreAsDirection };
}
