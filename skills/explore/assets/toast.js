// Where a message shows (UICODE-7, #217): a modal dialog sits in the browser's top layer, above everything else on the
// page and behind its own blurred backdrop, so a message shown while one is open goes inside the topmost one. With none
// open it goes back to the page. `modals` are the open modal dialogs, in document order.
export const toastHost = (modals, body) => modals.at(-1) ?? body;

// The page's short messages (#toast, UICODE-9). While the tab is hidden a message waits, and `showHeld()` shows the
// waiting ones together, once each, when the user comes back. `document` and `timers` are the page's, replaceable in tests.
export function createToast({ element, document = globalThis.document, timers = { set: (run, ms) => setTimeout(run, ms), clear: id => clearTimeout(id) } }) {
  let timer, held = [];
  function show(message) {
    if (document.hidden) { held.push(message); return; }
    // Every dialog on the page opens with showModal(), so an open one is modal; `:modal` itself is newer than <dialog>.
    const host = toastHost([...document.querySelectorAll('dialog[open]')], document.body);
    if (element.parentElement !== host) host.append(element);
    element.textContent = message; element.classList.add('visible');
    timers.clear(timer); timer = timers.set(() => element.classList.remove('visible'), 6500);
  }
  function showHeld() {
    const waiting = held; held = [];
    if (waiting.length) show([...new Set(waiting)].join(' '));
  }
  return { show, showHeld };
}
