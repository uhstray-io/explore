// @ts-nocheck
import { cssQuote } from './dialog-focus.js';

// What the dialogs opened from Map tools share (#351, #223). Each Map tools row opens its own dialog in place of Map
// tools, and that dialog's "← Map tools" button goes back to the list with focus on the row that opened it.
const tools = () => document.querySelector('#tools-dialog');

// Opens `dialog` from a Map tools row, or from the command palette while Map tools is closed.
export function openFromTools(dialog) {
  if (tools()?.open) tools().close();
  if (!dialog.open) dialog.showModal();
}

// "← Map tools" in any dialog: one listener for the page, so a dialog needs only the button
// (`<button type="button" class="text-button back-to-tools" data-back-to-tools>`). `showTools()` opens Map tools
// the way its own button does (the launcher's `show()`), so the list is drawn for the map as it is now.
export function backToTools(event, showTools) {
  const button = event.target.closest?.('[data-back-to-tools]'); if (!button) return false;
  const dialog = button.closest('dialog'), list = tools();
  dialog?.close(); showTools();
  list.querySelector(`[data-opens="${cssQuote(dialog?.id ?? '')}"]`)?.focus();
  return true;
}

// The HTML last written to each element. A redraw compares with this, never with innerHTML read back, which the
// browser normalizes (a bare `hidden` reads back as `hidden=""`), so an unchanged redraw would always rewrite.
const written = new WeakMap();
// Writes `html` into `element` unless it is what was last written there; says whether it wrote.
export function writeHtml(element, html) {
  if (written.get(element) === html) return false;
  element.innerHTML = html; written.set(element, html);
  return true;
}
// The next writeHtml into `element` writes, whatever it holds: for a dialog drawn afresh each time it opens.
export const forgetHtml = element => { written.delete(element); };

// A dialog opened from Map tools. Opening it (its `opener` button's click, or `open()`) runs `onOpen()` to reset its own
// state, draws it with `render()` (false: nothing to show, so it stays shut), opens it in place of Map tools, then runs
// `onShown()` (focus). `mapChanged()` redraws it only while it is open and not `busy()` (an edit in progress).
export function mapToolDialog({ id, opener = null, render, busy = () => false, onOpen = () => {}, onShown = () => {} }) {
  const dialog = document.querySelector(`#${id}`);
  const open = () => { onOpen(); if (render() === false) return; openFromTools(dialog); onShown(); };
  if (opener) document.querySelector(opener).addEventListener('click', open);
  return { dialog, open, mapChanged() { if (dialog.open && !busy()) render(); } };
}

// A dialog whose module loads on first use (#229), so the page starts without it and a module that fails to load
// breaks only its own tool. `load()` imports and builds it once; a part with `mapChanged()` is then registered, so a
// dialog never loaded is never told about map changes. With an `opener`, the first click loads it and calls its
// `open()`; from then on the module's own listener on that button opens it. A failed load says so in a toast and the
// next click tries again. Once loaded, an error from `open()` is the tool's own: it is reported as such, and the next
// click is left to the module's listener alone. Returns `get()`, which resolves to the built part.
export function onFirstUse({ opener = null, load, register = part => part, toast }) {
  let part = null, loading = null;
  const get = () => (part ? Promise.resolve(part) : (loading ??= load().then(built => { part = built; if (built?.mapChanged) register(built); return built; }).finally(() => { loading = null; })));
  const button = opener ? document.querySelector(opener) : null;
  const first = async () => {
    let built;
    try { built = await get(); }
    catch (error) { toast(`This tool could not be loaded: ${error.message}`); button.addEventListener('click', first, { once: true }); return; }
    try { await built?.open?.(); }
    catch (error) { toast(`This tool could not be opened: ${error.message}`); }
  };
  button?.addEventListener('click', first, { once: true });
  return get;
}

// The parts of the page that follow the open map: `register(part)` adds one with a `mapChanged()`, and the app calls
// `mapChanged()` once per render instead of naming each.
export function dialogRegistry() {
  const parts = [];
  return { register(part) { parts.push(part); return part; }, mapChanged() { for (const part of parts) part.mapChanged(); } };
}
