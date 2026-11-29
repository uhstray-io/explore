// @ts-nocheck
// The Change answer editor under a saved answer. On an unfinished branch it saves the new answer in place (the branch
// continues from it) or fixes only the wording. On a finished one it offers Try it beside the original
// (fork-alternative, #353) and Restart from this answer, whose preview shows here while open. Nothing is promised in
// the background.
import { tryBesideButton } from './alternatives.js';
import { restartPreviewHtml } from './workspace-view.js';
import { escapeHtml as esc } from './html.js';

// `restartPreview` is state.restartPreview; `draft` the text typed so far, if any.
export function changeEditorHtml(node, question, { completed, draft, restartPreview } = {}) {
  const id = esc(question.id), ids = `data-question-id="${id}" data-node-id="${esc(node.id)}"`;
  const restarting = completed && restartPreview?.nodeId === node.id && restartPreview.questionId === question.id;
  const field = `<label class="visually-hidden" for="change-${id}">Your changed answer</label><textarea id="change-${id}" rows="3" maxlength="12000" data-draft="change-${id}">${esc(draft ?? question.answer)}</textarea>`;
  return `<div class="change-answer" data-change-for="${id}"${restarting ? '' : ' hidden'}>${field}${completed ? finishedHtml(node, question, { ids }) + (restarting ? restartPreviewHtml(restartPreview.preview, { expanded: restartPreview.expanded }) : '')
    : `<p class="form-note">Findings that relied on this answer will be flagged for review, and the branch is queued again from the new answer for your agent.</p>`
      + `<div class="question-actions"><button type="button" class="primary" data-save-change="change" ${ids}>Save</button>`
      + `<button type="button" class="text-button" data-save-wording ${ids}>Save without re-running</button></div>`}</div>`;
}

// A finished branch: Try it beside the original, when the idea can have alternatives, then Restart. An alternative's
// own answers are tried on its original, so it offers Restart only.
function finishedHtml(node, question, { ids } = {}) {
  const beside = tryBesideButton(node, question);
  const note = beside
    ? 'Trying it beside the original starts a new idea from your answer and keeps this one as it is; making the new one your current direction flags what rested on this answer.'
    : 'This is a what-if alternative, so try other answers on its original.';
  return `<p class="form-note">This branch is finished. ${note} Restarting deletes the ideas below it, after saving a checkpoint.</p>`
    + `<div class="question-actions">${beside}<button type="button" class="${beside ? 'text-button' : 'primary'}" data-restart-preview ${ids}>Restart from this answer</button></div>`;
}
