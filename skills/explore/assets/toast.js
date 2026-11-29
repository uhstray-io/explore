// The page's short messages (#toast, UICODE-9). While the tab is hidden a message waits, and `showHeld()` shows the
// waiting ones together, once each, when the user comes back. `document` and `timers` are the page's, replaceable in tests.
export function createToast({ element, document = globalThis.document, timers = { set: (run, ms) => setTimeout(run, ms), clear: id => clearTimeout(id) } }) {
  let timer, held = [];
  function show(message) {
    if (document.hidden) { held.push(message); return; }
    element.textContent = message; element.classList.add('visible');
    timers.clear(timer); timer = timers.set(() => element.classList.remove('visible'), 6500);
  }
  function showHeld() {
    const waiting = held; held = [];
    if (waiting.length) show([...new Set(waiting)].join(' '));
  }
  return { show, showHeld };
}
