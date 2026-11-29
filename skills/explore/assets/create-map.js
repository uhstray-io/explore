// @ts-nocheck
import { goalInput } from './guidance.js';

// Start a new map (UICODE-9): the create dialog and its save. The new map opens only when the dialog still shows what
// was sent and the user has not opened another map meanwhile (`state.openVersion`); otherwise it is saved and named in a
// toast. `refresh()` and `openMap(id)` are the page's. `FormData` is the browser's, replaceable in tests.
export function createMapDialog({ $, state, api, refresh, openMap, toast, FormData = globalThis.FormData }) {
  // Counts openings of the dialog, so a save that finishes after it was reopened leaves the newer draft alone. Only
  // this dialog reads it.
  let createVersion = 0;
  function show() {
    createVersion++;
    $('#create-error').textContent = '';
    $('#create-form').querySelector('button[type="submit"]').disabled = false;
    $('#create-dialog').showModal(); $('#idea').focus();
  }
  async function submit(event) {
    event.preventDefault();
    const form = event.target, button = event.submitter || form.querySelector('button[type="submit"]');
    button.disabled = true; $('#create-error').textContent = '';
    const version = createVersion, navigationVersion = state.openVersion, dialog = $('#create-dialog');
    const data = new FormData(form), submittedIdea = data.get('idea'), submittedTitle = data.get('title');
    const idea = submittedIdea.trim(), title = submittedTitle.trim() || idea.split(/\s+/).slice(0, 7).join(' ').slice(0, 100);
    const currentDraft = () => version === createVersion && navigationVersion === state.openVersion && dialog.open && $('#idea').value === submittedIdea && $('#title').value === submittedTitle;
    try {
      const map = await api('/maps', { title, idea, ...goalInput(data) });
      await refresh();
      const follow = currentDraft();
      if (follow) { dialog.close(); form.reset(); await openMap(map.id); }
      toast(follow ? 'Your idea is saved. Its first exploration is queued.' : `“${map.title}” is saved in Maps. Its first exploration is queued.`);
    } catch (error) {
      if (currentDraft()) $('#create-error').textContent = error.message;
      else toast(`Could not save “${title}”: ${error.message}`);
    } finally {
      if (version === createVersion) button.disabled = false;
    }
  }
  $('#create-form').addEventListener('submit', submit);
  return { show, submit };
}
