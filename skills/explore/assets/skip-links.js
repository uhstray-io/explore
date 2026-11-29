// @ts-check
// Skip links (UX-19), the first two Tab stops on every page. "Skip to the map" focuses the selected idea, on the canvas
// or in the outline (`focusSelected()` resolves false when no map is open); "Skip to the selected idea" focuses the
// inspector's heading. Without an open map both go to the page's main content.
export function skipLinks({ $, focusSelected }) {
  const main = () => $('#main').focus();
  $('#skip-map').addEventListener('click', event => { event.preventDefault(); if (!focusSelected()) main(); });
  $('#skip-detail').addEventListener('click', event => {
    event.preventDefault();
    const heading = $('#workspace:not(.hidden) #detail h2');
    if (!heading) { main(); return; }
    heading.tabIndex = -1; heading.focus();
  });
}
