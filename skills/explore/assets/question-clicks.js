import { appendSuggestion, researchSuggestion } from './workspace-view.js';
import { cssQuote } from './dialog-focus.js';
import { isOutcomeQuestion } from './hypothesis.js';
import { isBlocking, questionJobs, TIDY, EXPLAIN, RESEARCH } from './questions.js';

// Clicks on a question's controls: starting a draft from a suggestion or research, stopping the agent's work on it,
// one question at a time or all, changing or restarting from an answer, and the question's ⋯ menu. Resolves true
// when the click was one of these. `app` passes what the handlers need from app.js.
const helpKinds = { research: { type: RESEARCH, action: 'request-research', doing: 'research', got: 'research' }, help: { type: EXPLAIN, action: 'request-help', doing: 'explain', got: 'explanation' } };
export async function questionClick(event, app) {
  const { state, act, api, refresh, toast, renderDetail, closeMenus, agentListening, loadRestartPreview } = app;
  const suggested = event.target.closest('[data-suggest-answer]');
  if (suggested) {
    const option = state.map?.nodes.find(node => node.id === state.selected)?.options?.find(item => item.id === suggested.dataset.suggestAnswer);
    const field = document.querySelector(`[data-draft="${cssQuote(suggested.dataset.questionId)}"]`);
    if (option?.suggestedAnswer && field) { field.value = appendSuggestion(field.value, option.suggestedAnswer); state.drafts[suggested.dataset.questionId] = field.value; field.focus(); }
    return true;
  }
  const copied = event.target.closest('[data-copy-answer]');
  if (copied) {
    const { questionId, researchJob, copyAnswer } = copied.dataset, suggestion = researchSuggestion(state.visibleMap?.jobs, researchJob, copyAnswer);
    const editor = document.querySelector(`[data-change-for="${cssQuote(questionId)}"]`), field = document.querySelector(`[data-draft="${cssQuote(questionId)}"]`) || editor?.querySelector('textarea');
    if (!suggestion || !field) return true;
    if (editor) editor.hidden = false;
    field.value = appendSuggestion(field.value, suggestion); state.drafts[field.dataset.draft] = field.value; field.focus();
    return true;
  }
  const stopJob = event.target.closest('[data-stop-job]');
  if (stopJob) { if (await act(null, 'cancel-job', { jobId: stopJob.dataset.stopJob })) toast('Stopped.'); return true; }
  if (event.target.closest('[data-show-all-questions]')) { state.showAllQuestions = true; renderDetail(true); return true; }
  if (event.target.closest('[data-show-one-question]')) { state.showAllQuestions = false; renderDetail(true); document.querySelector('#detail form.question-box textarea')?.focus(); return true; }
  const changeOpen = event.target.closest('[data-q-change]');
  if (changeOpen) { closeMenus(); const editor = document.querySelector(`[data-change-for="${cssQuote(changeOpen.dataset.questionId)}"]`); if (editor) { editor.hidden = false; editor.querySelector('textarea').focus(); } return true; }
  const changeSave = event.target.closest('[data-save-change], [data-save-wording]');
  if (changeSave) {
    const questionId = changeSave.dataset.questionId, field = document.querySelector(`#${cssQuote(`change-${questionId}`)}`), answer = field?.value.trim();
    if (!answer) { field?.focus(); return true; }
    changeSave.disabled = true;
    const fork = changeSave.dataset.saveChange === 'fork';
    const done = fork ? await act(changeSave.dataset.nodeId, 'fork-alternative', { questionId, answer }) // Try it beside the original (#353).
      : await act(changeSave.dataset.nodeId, 'change-answer', { questionId, answer, ...('saveWording' in changeSave.dataset ? { rerun: false } : {}) });
    if (done) { delete state.drafts[`change-${questionId}`]; toast(fork ? (agentListening() ? 'A new idea beside the original is exploring your answer.' : 'A new idea beside the original is queued for your answer. Connect your agent to explore it.') : 'saveWording' in changeSave.dataset ? 'Wording saved.' : 'Answer changed. Findings that relied on it are flagged for review.'); }
    changeSave.disabled = false; return true;
  }
  // Restart from this answer: preview first; nothing is deleted until the user confirms.
  const restartOpen = event.target.closest('[data-restart-preview]');
  if (restartOpen) {
    const { questionId, nodeId } = restartOpen.dataset, field = document.querySelector(`#${cssQuote(`change-${questionId}`)}`), answer = field?.value.trim();
    const saved = state.map?.nodes.find(node => node.id === nodeId)?.questions.find(q => q.id === questionId)?.answer;
    if (!answer || answer === saved) { toast('Change the answer first, then restart from it.'); field?.focus(); return true; }
    restartOpen.disabled = true; await loadRestartPreview({ nodeId, questionId }); restartOpen.disabled = false; return true;
  }
  const restartMore = event.target.closest('[data-restart-more]');
  if (restartMore && state.restartPreview) { await loadRestartPreview(state.restartPreview, Number(restartMore.dataset.restartMore)); return true; }
  if (event.target.closest('[data-restart-cancel]')) {
    const questionId = state.restartPreview?.questionId; state.restartPreview = null; renderDetail(true);
    const editor = document.querySelector(`[data-change-for="${cssQuote(questionId)}"]`); if (editor) { editor.hidden = false; editor.querySelector('textarea').focus(); }
    return true;
  }
  const restartConfirm = event.target.closest('[data-restart-confirm]');
  if (restartConfirm && state.restartPreview) {
    const { nodeId, questionId, preview } = state.restartPreview, answer = document.querySelector(`#${cssQuote(`change-${questionId}`)}`)?.value.trim();
    if (!answer) { document.querySelector(`#${cssQuote(`change-${questionId}`)}`)?.focus(); return true; }
    restartConfirm.disabled = true;
    if (await act(nodeId, 'restart-branch', { questionId, answer, previewHash: preview.hash })) {
      state.restartPreview = null; delete state.drafts[`change-${questionId}`]; renderDetail(true);
      toast(`Branch restarted. Its checkpoint is saved in Versions. ${agentListening() ? 'Your agent will explore it next.' : 'Connect your agent to explore it.'}`);
    } else if (state.restartPreview) await loadRestartPreview(state.restartPreview); // Show what would happen now.
    return true;
  }
  const rate = event.target.closest('[data-q-rate]');
  if (rate) { closeMenus(); if (await act(rate.dataset.nodeId, 'rate-question', { questionId: rate.dataset.questionId, rating: rate.dataset.qRate || null })) toast(rate.dataset.qRate ? 'Thanks. Your agent will ask more like this.' : 'Rating removed.'); return true; }
  const reason = event.target.closest('[data-q-reason]');
  if (reason) { closeMenus(); const row = document.querySelector(`[data-reason-for="${cssQuote(reason.dataset.questionId)}"]`); if (row) { row.hidden = false; row.dataset.action = reason.dataset.qReason; row.querySelector('button').textContent = reason.dataset.qReason === 'regenerate' ? 'Get a new question' : 'Send'; row.querySelector('input').focus(); } return true; }
  const send = event.target.closest('[data-send-reason]');
  if (send) {
    const row = send.closest('[data-reason-for]'), text = row.querySelector('input').value.trim(), questionId = send.dataset.sendReason;
    send.disabled = true;
    const done = row.dataset.action === 'regenerate'
      ? await act(send.dataset.nodeId, 'regenerate-question', { questionId, ...(text ? { reason: text } : {}) })
      : await act(send.dataset.nodeId, 'rate-question', { questionId, rating: 'bad', ...(text ? { reason: text } : {}) });
    if (done) toast(row.dataset.action === 'regenerate' ? (agentListening() ? 'Your agent will write a better question.' : 'Queued. Connect your agent for a new question.') : 'Thanks. Your agent will ask fewer questions like this.');
    send.disabled = false; return true;
  }
  // Help me answer and Explain this question. Asking again for help nothing has changed since opens the earlier result
  // instead of queueing work (Z4); the Store checks only now, when asked. Ask again at the end of a result queues anew.
  const ask = event.target.closest('[data-q-research], [data-q-help], [data-reuse-again]');
  if (ask) {
    const again = ask.dataset.reuseAgain !== undefined, { nodeId, questionId } = ask.dataset;
    const kind = helpKinds[again ? ask.dataset.reuseAgain : 'qResearch' in ask.dataset ? 'research' : 'help'];
    closeMenus();
    const query = new URLSearchParams({ type: kind.type, node: nodeId, question: questionId });
    const found = again || !state.map ? null : await api(`/maps/${state.map.id}/reusable?${query}`).catch(() => null);
    // The result the browser shows, finished: it may have arrived, or finished, since the last poll.
    const shown = () => state.visibleMap?.jobs.find(job => job.id === found.jobId && job.status === 'completed');
    const earlier = found?.jobId ? (shown() ?? (await refresh?.(), shown())) : null;
    if (earlier) { // Read-only: nothing is written.
      state.helpSeen?.delete(earlier.id); renderDetail(true);
      const details = document.querySelector(`[data-help="${cssQuote(earlier.id)}"]`);
      if (details) { details.open = true; details.scrollIntoView?.({ block: 'nearest' }); details.querySelector('summary')?.focus(); }
      toast('Nothing it read has changed since this was asked, so here is that result. Ask again under it for a new one.');
      return true;
    }
    ask.disabled = true;
    const queued = await act(nodeId, kind.action, { questionId });
    if (queued) toast(agentListening() ? `Your agent will ${kind.doing} this question next.` : `Queued. Connect your agent to get the ${kind.got}.`);
    ask.disabled = false;
    if (queued) document.querySelector(`[data-menu="${cssQuote(questionId)}"]`)?.focus(); // The result gave way to its status; focus stays on the question.
    return true;
  }
  const dismiss = event.target.closest('[data-q-dismiss]');
  if (dismiss) { closeMenus(); if (await act(dismiss.dataset.nodeId, 'dismiss-question', { questionId: dismiss.dataset.questionId })) toast(state.map?.nodes.find(node => node.id === dismiss.dataset.nodeId)?.questions.some(isBlocking) ? 'Dismissed.' : 'Dismissed. The branch continues without it.'); return true; }
  const restore = event.target.closest('[data-q-restore]');
  if (restore) { if (await act(restore.dataset.nodeId, 'restore-question', { questionId: restore.dataset.questionId })) toast('The question is back.'); return true; }
  const later = event.target.closest('[data-answer-later]');
  if (later) {
    closeMenus(); later.disabled = true;
    if (await act(later.dataset.nodeId, 'answer-later', { questionId: later.dataset.answerLater })) {
      const node = state.map?.nodes.find(other => other.id === later.dataset.nodeId), outcome = isOutcomeQuestion(node, node?.questions.find(q => q.id === later.dataset.answerLater));
      toast(outcome ? 'Saved for later. Answer it once you have run the test; the hypothesis waits for it.' : node?.questions.some(isBlocking) ? 'Saved for later.' : 'Saved for later. The branch continues without it.');
    }
    later.disabled = false; return true;
  }
  const tidy = event.target.closest('[data-q-tidy]');
  if (tidy) {
    closeMenus(); const text = state.drafts[tidy.dataset.questionId]?.trim();
    if (!text) { toast('Write your answer first, then tidy its wording.'); return true; }
    if (questionJobs(state.visibleMap?.jobs, TIDY, tidy.dataset.questionId).pending) { toast('Your agent is already tidying this answer.'); return true; }
    if (await act(tidy.dataset.nodeId, 'clean-answer', { questionId: tidy.dataset.questionId, text })) toast(agentListening() ? 'Your agent will tidy your wording next.' : 'Queued. Connect your agent to tidy your wording.');
    return true;
  }
  // Use this wording replaces only the draft and keeps the user's own to restore; nothing is saved as an answer.
  const use = event.target.closest('[data-tidy-use]'), keep = event.target.closest('[data-tidy-keep]');
  if (use || keep) {
    const button = use || keep, questionId = button.dataset.questionId, job = state.visibleMap?.jobs.find(j => j.id === (use ? use.dataset.tidyUse : keep.dataset.tidyKeep));
    if (!job?.result) return true;
    const tidied = job.result.text; button.disabled = true;
    if (await act(null, 'resolve-clean', { jobId: job.id, outcome: use ? 'applied' : 'rejected' })) {
      if (use) { state.tidyRestore[questionId] ??= state.drafts[questionId] ?? ''; state.drafts[questionId] = tidied; renderDetail(true); }
    } else button.disabled = false;
    document.querySelector(`[data-draft="${cssQuote(questionId)}"]`)?.focus();
    return true;
  }
  const restoreWording = event.target.closest('[data-tidy-restore]');
  if (restoreWording) {
    const questionId = restoreWording.dataset.tidyRestore;
    state.drafts[questionId] = state.tidyRestore[questionId]; delete state.tidyRestore[questionId];
    renderDetail(true); document.querySelector(`[data-draft="${cssQuote(questionId)}"]`)?.focus();
    return true;
  }
  return false;
}
