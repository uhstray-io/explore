import { cssQuote } from './dialog-focus.js';

// What the dialogs opened from Map tools share (#351). Each Map tools row opens its own dialog in place of Map tools,
// and that dialog's "← Map tools" button goes back to the list with focus on the row that opened it.
const tools = () => document.querySelector('#tools-dialog');

// Opens `dialog` from a Map tools row, or from the command palette while Map tools is closed.
export function openFromTools(dialog) {
  if (tools()?.open) tools().close();
  if (!dialog.open) dialog.showModal();
}

// "← Map tools" in any dialog: one listener for the page, so a dialog needs only the button
// (`<button type="button" class="text-button back-to-tools" data-back-to-tools>`).
export function backToTools(event) {
  const button = event.target.closest?.('[data-back-to-tools]'); if (!button) return false;
  const dialog = button.closest('dialog'), list = tools();
  dialog?.close(); if (!list.open) list.showModal();
  list.querySelector(`[data-opens="${cssQuote(dialog?.id ?? '')}"]`)?.focus();
  return true;
}
