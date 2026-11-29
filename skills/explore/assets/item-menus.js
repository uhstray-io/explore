// @ts-nocheck
import { cssQuote } from './dialog-focus.js';
import { menuFocusIndex } from './workspace-view.js';

// The ⋯ menus (UICODE-9). A menu opens on its button, moves with the arrow keys, and closes with Escape back to its
// button. `menuClosed()` runs after an inspector menu closes, once the click or key that closed it has been handled.
// `document` is the page's.
export function itemMenus({ menuClosed, document = globalThis.document }) {
  function open(toggle) {
    const menu = document.getElementById(toggle.getAttribute('aria-controls')); if (!menu) return;
    menu.hidden = false; toggle.setAttribute('aria-expanded', 'true');
    menu.querySelector('[role="menuitem"]:not([hidden])')?.focus();
  }
  function close(returnFocus = false) {
    let inInspector = false;
    for (const menu of document.querySelectorAll('.item-menu:not([hidden])')) {
      menu.hidden = true; inInspector ||= !!menu.closest('#detail');
      const toggle = document.querySelector(`[aria-controls="${cssQuote(menu.id)}"]`);
      toggle?.setAttribute('aria-expanded', 'false');
      if (returnFocus) toggle?.focus();
    }
    // What arrived while an inspector menu was open shows now, once this click or key has been handled: a redraw
    // during it would detach the control it is acting on (#153).
    if (inInspector) setTimeout(menuClosed);
  }
  document.addEventListener('keydown', event => {
    const menu = event.target.closest?.('.item-menu');
    if (menu) {
      const items = [...menu.querySelectorAll('[role="menuitem"]:not([hidden])')], index = items.indexOf(event.target);
      if (event.key === 'Escape') { event.preventDefault(); close(true); }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); items[menuFocusIndex(Math.max(0, index), event.key, items.length)]?.focus(); }
      else if (event.key === 'Tab') close();
      return;
    }
    const row = event.target.closest?.('[data-reason-for]');
    if (row && event.key === 'Escape') { row.hidden = true; document.querySelector(`[data-menu="${cssQuote(row.dataset.reasonFor)}"]`)?.focus(); }
    if (row && event.key === 'Enter') { event.preventDefault(); row.querySelector('[data-send-reason]')?.click(); }
  });
  return { open, close };
}
