// @ts-nocheck
import { detailHtml, emptyDetailHtml } from './detail-view.js';
import { discussionRequest, discussionFocus } from './discussions.js';
import { whatIfRequest } from './alternatives.js';
import { closeSavedEditor } from './idea-editors.js';
import { suggestPayload } from './hypothesis.js';
import { goalEdits } from './guidance.js';
import { answerSavedText } from './listening.js';
import { canContinue } from './questions.js';
import { readPreference, writePreference } from './preferences.js';

// Which control had focus, so the same one can take it back after the inspector is redrawn.
export function detailFocusKey(element) {
  const form = element.closest('form'), editor = element.closest('details[data-editor]'), fold = element.closest('details[data-context-fold]');
  return JSON.stringify([element.tagName, element.getAttribute('href'),
    ...['explore', 'cancel', 'accept', 'branchBrief', 'select', 'copyLink', 'menu', 'pinGo', 'pinUnpin', 'fold', 'unfold', 'branchFocus', 'questionId', 'origin', 'compare', 'with']
      .map(key => element.dataset[key] ?? null),
    form?.dataset.question || form?.id || null, editor?.dataset.editor || null, fold?.dataset.contextFold || null]);
}

// The inspector's folded Context sections (#237), open or closed as this browser last left them, for every idea.
const foldKey = name => `explore-fold-${name}`;
export const openFolds = (read = readPreference) => Object.fromEntries(['nearby', 'impact'].map(name => [name, read(foldKey(name)) === 'open']));
// A `toggle` listener (capturing: toggle does not bubble) that remembers a fold's choice.
export function rememberFold(event, write = writePreference) {
  const fold = event.target;
  if (fold?.dataset?.contextFold) write(foldKey(fold.dataset.contextFold), fold.open ? 'open' : 'closed');
}

// The inspector (#detail, UICODE-9): it draws the selected idea with detail-view.js, keeps the user's place while it
// does, and saves its forms. `state` is the app's; the inspector reads the map and selection and keeps drafts, editors
// and the answers being saved there. `listening(mapId)` says whether an agent listens for a map; `briefStatus()` is the
// project brief's state; `branchRestoreHtml(id)` is Restore this branch; `rememberHelp(id)` marks agent help as seen.
// `document`, `FormData` and `read` (this browser's preferences) are the page's, replaceable in tests.
export function detailPanel({ $, state, act, toast, listening, briefStatus, branchRestoreHtml, rememberHelp, document = globalThis.document, FormData = globalThis.FormData, read = readPreference }) {
  function render(force = false) {
    const detail = $('#detail'), previousNode = detail.dataset.nodeId;
    const historic = state.historyStep !== null;
    const active = detail.contains(document.activeElement) ? document.activeElement : null;
    // Keep the DOM control itself: copying its value/caret loses native undo and IME composition.
    // A poll waits while the user types in a draft or has a ⋯ menu open (#153), as the rail does.
    if (!force && previousNode === state.selected && detail.dataset.history === String(historic) && (active?.dataset.draft || detail.querySelector?.('.item-menu:not([hidden])'))) {
      state.detailDeferred = true;
      return;
    }
    state.detailDeferred = false;
    detail.dataset.history = String(historic);
    for (const editor of detail.querySelectorAll('details[data-editor]')) state.editors[`${previousNode}:${editor.dataset.editor}`] = editor.open;
    const focus = active ? active.dataset.draft ? { key: active.dataset.draft, start: active.selectionStart, end: active.selectionEnd } : { control: detailFocusKey(active) } : null;
    const scroll = previousNode === state.selected ? detail.scrollTop : 0;
    if (previousNode !== state.selected) { state.doneWhenEditing = null; state.whatIf = null; } // Editing ends when another idea is shown.
    detail.dataset.nodeId = state.selected || '';
    const n = state.visibleMap.nodes.find(node => node.id === state.selected);
    if (!n) { detail.innerHTML = emptyDetailHtml(historic); return; }
    detail.innerHTML = detailHtml(n, {
      map: state.map, visibleMap: state.visibleMap, historyStep: state.historyStep, example: state.example, versionPreview: state.versionPreview,
      shown: state.view, drafts: state.drafts, editors: state.editors, pendingAnswers: state.pendingAnswers, restartPreview: state.restartPreview,
      reviewing: state.reviewing, whatIf: state.whatIf, doneWhenEditing: state.doneWhenEditing, showAllQuestions: state.showAllQuestions,
      linkFallbackFor: state.linkFallbackFor, contributor: state.contributor, helpSeen: state.helpSeen,
      listening: listening(), briefStatus: briefStatus(), branchRestoreHtml, openFolds: openFolds(read),
    });
    // The user's open or closed choice wins; otherwise a disclosure stays as rendered (closed, or new help open).
    for (const editor of detail.querySelectorAll('details[data-editor]')) editor.open = state.editors[`${n.id}:${editor.dataset.editor}`] ?? editor.open;
    // Only help the user can actually see counts as seen, not help inside a collapsed section.
    for (const help of detail.querySelectorAll('details.question-help[open]')) if (!help.parentElement?.closest('details:not([open])')) rememberHelp(help.dataset.help);
    if (focus && previousNode === n.id) {
      const control = focus.key ? [...detail.querySelectorAll('[data-draft]')].find(item => item.dataset.draft === focus.key && (item.type !== 'radio' || item.checked))
        : [...detail.querySelectorAll('button, a[href], summary')].find(item => !item.disabled && detailFocusKey(item) === focus.control);
      if (control) {
        control.focus({ preventScroll: true });
        if (typeof focus.start === 'number' && typeof control.setSelectionRange === 'function') control.setSelectionRange(focus.start, focus.end); // A select has no caret (#153).
      } else { detail.tabIndex = -1; detail.focus({ preventScroll: true }); }
    }
    detail.scrollTop = scroll;
  }

  // Opens one of the idea's editors, such as Add a connection, and focuses its first field. The editor is opened on the
  // page first, because a re-render copies each editor's open state from the page.
  function openEditor(name) {
    const editor = $('#detail').querySelector?.(`details[data-editor="${name}"]`); if (editor) editor.open = true;
    state.editors[`${state.selected}:${name}`] = true; render(true);
    $('#detail').querySelector?.(`details[data-editor="${name}"] :is(input, select, textarea)`)?.focus();
  }

  // After Save, focus goes to the next open question or, when none is left, to the saved answer, so what is read next is
  // the outcome rather than the whole inspector (UX-30).
  function focusAfterAnswer(questionId) {
    const next = document.querySelector?.('#detail form.question-box textarea');
    if (next) next.focus(); else [...$('#detail').querySelectorAll('[data-answer-for]')].find(item => item.dataset.answerFor === questionId)?.focus();
  }

  // Every form in the inspector: answers, Add a direction, discussions, what if, guidance, links, rename and revise.
  async function submit(event) {
    event.preventDefault(); if (state.historyStep !== null) return;
    const submittedMapId = state.map?.id;
    const form = event.target, button = event.submitter || form.querySelector('button[type="submit"]'); // requestSubmit() has none (#153).
    if (button) button.disabled = true;
    const data = Object.fromEntries(new FormData(form)); const node = form.dataset.nodeId;
    const fields = [...form.querySelectorAll('[data-draft]')].filter(field => field.type !== 'radio' || field.checked);
    const submittedDrafts = new Map(fields.map(field => [field.dataset.draft, field.value]));
    // An answer is final once saved; do not allow a second, unsavable answer during the request.
    const answerFields = form.dataset.question ? fields.map(field => [field, field.readOnly]) : [];
    for (const [field] of answerFields) field.readOnly = true;
    try {
      let success = false;
      if (form.dataset.question) {
        // Show the next question at once; the answer stays local until the server confirms it, and a failure brings the question back.
        const questionId = form.dataset.question;
        state.pendingAnswers = { ...(state.pendingAnswers || {}), [questionId]: data.answer };
        if (!state.showAllQuestions) { render(true); focusAfterAnswer(questionId); }
        try { success = await act(node, 'answer', { questionId, answer: data.answer }); }
        finally { delete state.pendingAnswers[questionId]; }
        if (!success) render(true);
      }
      if (form.id === 'suggest-form') success = await act(node, 'suggest', suggestPayload(data));
      const asked = discussionRequest(form, data) ?? whatIfRequest(form, data); if (asked) success = await act(node, asked.type, asked.input); // Comment or pass on (H6, #365), or what if (E3).
      if (success && asked?.closes) { // Its inline editor closes; focus goes where it says.
        state[asked.closes] = null;
        if (asked.focus) { render(true); [...$('#detail').querySelectorAll(asked.focus)].at(-1)?.focus(); }
      }
      if (form.id === 'guidance-form') {
        const edits = goalEdits(state.map, data);
        // Nothing changed: the editor closes and its drafts go, so a later change by someone else shows as it is.
        if (!Object.keys(edits).length) { for (const key of submittedDrafts.keys()) delete state.drafts[key]; form.closest('details').open = false; return; }
        success = await act(node, 'set-guidance', edits);
      }
      if (form.id === 'link-form') success = await act(node, 'link', { to: data.to, relation: data.relation, ...(data.note.trim() ? { note: data.note.trim() } : {}) });
      if (form.id === 'rename-form') success = await act(node, 'rename', { title: data.title }); // #164
      if (form.id === 'revise-form') success = await act(node, form.dataset.completed === 'true' ? 'fork-revision' : 'revise', form.dataset.completed === 'true' ? { ...data, start: true } : data);
      if (success) {
        let newerDrafts = false; closeSavedEditor(form, state); // A form opened from the idea's ⋯ menu closes (#352).
        for (const [key, value] of submittedDrafts) {
          if (state.drafts[key] === value) delete state.drafts[key];
          else if (state.drafts[key] !== undefined) newerDrafts = true;
        }
        const active = $('#detail').contains(document.activeElement) ? document.activeElement : null;
        const preserveActiveDraft = active?.dataset.draft && (!submittedDrafts.has(active.dataset.draft) || active.value !== submittedDrafts.get(active.dataset.draft));
        if (state.visibleMap) render(state.map?.id === submittedMapId && state.selected === node && !preserveActiveDraft);
        if (form.dataset.question && !preserveActiveDraft && [undefined, null, document.body, $('#detail')].includes(document.activeElement)) focusAfterAnswer(form.dataset.question);
        if (['comment', 'pass-discussion'].includes(asked?.type) && !preserveActiveDraft) $(`#detail ${discussionFocus(asked.input, node)}`)?.focus(); // H6: back to the thread.
        toast(form.dataset.question
          ? answerSavedText({ continues: canContinue(state.map?.nodes.find(item => item.id === node) ?? { questions: [] }), listening: listening(submittedMapId) })
          : newerDrafts ? 'Saved the submitted version. Your newer edits are kept as a draft.' : 'Saved to your map.');
      }
    } finally {
      for (const [field, readOnly] of answerFields) field.readOnly = readOnly;
      if (button) button.disabled = false;
    }
  }

  return { render, openEditor, focusAfterAnswer, submit };
}
