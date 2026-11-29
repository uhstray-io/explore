// @ts-check
// On a phone (700 px wide or less) the inspector is stacked below the canvas, out of sight (UX-20, #247). Choosing
// an idea by tapping it or from a list brings the inspector's top into view and focuses its heading; Back to map, or
// Escape inside the inspector, returns to that idea on the canvas. Wider screens show both, so nothing happens there,
// and nothing here runs on a render or a selection the user did not make.
export function phoneInspector({ $, narrow, focusIdea }) {
  const back = $('#back-to-map'), detail = $('#detail');
  function reveal() {
    if (!narrow()) return;
    back.scrollIntoView({ block: 'start' });
    const heading = detail.querySelector('h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }
  function returnToMap() {
    $('#canvas').scrollIntoView({ block: 'center' });
    focusIdea();
  }
  back.addEventListener('click', returnToMap);
  detail.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !narrow()) return;
    // Escape in a field, a ⋯ menu or a reason row is theirs.
    if (event.target.closest('input, textarea, select, .item-menu, [data-reason-for]')) return;
    event.preventDefault(); returnToMap();
  });
  return { reveal };
}
