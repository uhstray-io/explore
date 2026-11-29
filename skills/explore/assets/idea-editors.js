// The idea's secondary forms (PRODUCT-3 #352): Start a discussion (which may name who it is for, #365) and Revise this
// premise (Explore a changed premise once the branch is finished) are items in the idea's ⋯ menu, so an inspector shows them only when the user asks.
// Choosing one opens its form in place, focused on its first field; Cancel closes it and keeps what was typed (drafts
// live in state.drafts). A form is on the page only while it is open; saving it closes it. Add a direction stays inline.
import { cssQuote } from './dialog-focus.js';
import { escapeHtml as esc } from './html.js';
import { clickMap } from './clicks.js';

// The forms opened from the menu, by their `data-editor` name.
export const menuEditors = new Set(['discussion', 'revise']);
// What closes once saved: those, and a discussion's Pass on (`pass:<thread>`, #365).
const closesOnSave = name => menuEditors.has(name) || /^pass:/.test(name ?? '');
export const editorShown = (editors, nodeId, name) => editors[`${nodeId}:${name}`] === true;
// A menu item that opens the form named `name`.
const editorMenuItem =(name, label) => `<button type="button" role="menuitem" tabindex="-1" data-open-editor="${name}">${label}</button>`;

// The idea ⋯ menu's items for these forms, live map only.
export function ideaEditorItems(node, { live, completed }) {
  if (!live) return [];
  return [editorMenuItem('discussion', 'Start a discussion…'), editorMenuItem('revise', completed ? 'Explore a changed premise…' : 'Revise this premise…')];
}
// Cancel, inside a form opened from the menu.
export const cancelEditorHtml = name => `<button type="button" class="text-button" data-close-editor="${name}">Cancel</button>`;

// Revise this premise (unfinished branch: the premise changes and dependent findings are flagged) or Explore a changed
// premise (finished: a new branch beside it, started straight away). Only while `shown`.
export function reviseEditorHtml(node, { completed, drafts = {}, shown = false }) {
  if (!shown) return '';
  const id = esc(node.id), key = `${node.id}-revision`;
  return `<details data-editor="revise" open><summary>${completed ? 'Explore a changed premise' : 'Revise this premise'}</summary><form id="revise-form" data-completed="${completed}" data-node-id="${id}">`
    + `<label for="revised-body">What changed?</label><textarea id="revised-body" name="body" rows="5" maxlength="16000" required data-draft="${esc(key)}">${esc(drafts[key] ?? node.prompt ?? node.body)}</textarea>`
    + `<p class="form-note">${completed ? 'Creates a new branch and starts exploring it. Affected findings are flagged for review; the original is preserved.' : "Dependent findings will be marked for review. Research won't restart automatically."}</p>`
    + `<div class="detail-actions"><button type="submit" class="secondary">${completed ? 'Add changed-premise branch' : 'Save revised premise'}</button>${cancelEditorHtml('revise')}</div></form></details>`;
}

// A form opened from the menu closes once it is saved: on the page too, since a redraw copies each editor's open state
// from the page.
export function closeSavedEditor(form, state) {
  const editor = form.closest?.('details[data-editor]'), name = editor?.dataset.editor;
  if (!closesOnSave(name)) return;
  editor.open = false; state.editors[`${form.dataset.nodeId}:${name}`] = false;
}

// A menu item opens its form (`openEditor` focuses its first field); Cancel closes it, keeps the drafts and returns
// focus to the idea's ⋯ button. True when the click was one of these.
export function ideaEditorClick(event, { state, openEditor, renderDetail, closeMenus }) {
  const open = event.target.closest('[data-open-editor]');
  if (open) { closeMenus(); openEditor(open.dataset.openEditor); return true; }
  const close = event.target.closest('[data-close-editor]');
  if (!close) return false;
  const name = close.dataset.closeEditor, editor = close.closest('details[data-editor]');
  if (editor) editor.open = false;
  state.editors[`${state.selected}:${name}`] = false; renderDetail(true);
  document.querySelector(`#detail [data-menu="${cssQuote(state.selected)}"]`)?.focus();
  return true;
}
// The page's click routes for these controls (UICODE-22).
export const ideaEditorClicks = app => clickMap(['data-open-editor', 'data-close-editor'], event => ideaEditorClick(event, app));
