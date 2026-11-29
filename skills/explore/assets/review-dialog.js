import { answerReviewHtml, reviewLenses } from './answer-review.js';
import { directionFrom, offeredAnswers } from './challenge.js';
import { controlKey, cssQuote as quote } from './dialog-focus.js';

// Review my answers (#354), opened from Map tools: choose a lens and, if the user wants, some answers (none reads every
// one), preview exactly what the agent reads (F1's job preview), queue the review, and keep or dismiss each point. A kept
// point can be explored as a direction: that opens Add a direction prefilled on an idea it cites, and only submitting
// that form adds anything. `act`, `api` and `select(nodeId)` come from the app; `exploreAsDirection({ nodeId, title,
// body })` opens the form.
export function reviewDialog({ map, act, api, esc, toast, live, listening, select, exploreAsDirection }) {
  const $ = selector => document.querySelector(selector), dialog = $('#review-dialog'), body = $('#review-body');
  const lensDefault = reviewLenses[0].type;
  let lens = lensDefault, chosen = [], preview = null, written = null;
  const same = (a, b) => a.nodeId === b.nodeId && a.questionId === b.questionId;
  const render = () => {
    const shown = map(); if (!shown) return;
    // A choice keeps only answers still offered, and a preview describes the map it was made for.
    const offered = offeredAnswers(shown), kept = chosen.filter(record => offered.some(answer => same(answer, record)));
    if (kept.length !== chosen.length) { chosen = kept; preview = null; }
    if (preview && preview.mapRevision !== shown.revision) preview = null;
    const html = answerReviewHtml({ map: shown, esc, listening: listening(), live: live(), lens, chosen, preview });
    if (html === written) return; // Never compare with innerHTML read back.
    const active = document.activeElement, key = active && body.contains?.(active) ? controlKey(active) : null;
    body.innerHTML = written = html;
    if (key) focus(key, '[data-review-stop]', '[data-review-preview]');
  };
  // Focus stays in the dialog: on the first of `selectors` found and enabled, else its heading.
  const focus = (...selectors) => { (selectors.map(selector => body.querySelector(selector)).find(target => target && !target.disabled) ?? $('#review-title'))?.focus(); };
  const run = async (type, input, done, ...focusOn) => { const ok = await act(null, type, input); if (ok && done) toast(done); render(); focus(...focusOn); return ok; };
  $('#review-open').addEventListener('click', () => { lens = lensDefault; chosen = []; preview = null; written = null; render(); $('#tools-dialog').close(); dialog.showModal(); focus('[data-review-item]', '[data-review-lens]'); });
  body.addEventListener('change', event => {
    const target = event.target;
    const picked = target.closest?.('[data-review-lens]')?.dataset.reviewLens;
    if (picked !== undefined) { if (reviewLenses.some(option => option.type === picked)) { lens = picked; preview = null; render(); focus(`[data-review-lens="${quote(lens)}"]`); } return; }
    const box = target.closest?.('[data-review-node]'); if (!box) return;
    const record = { nodeId: box.dataset.reviewNode, questionId: box.dataset.reviewQuestion };
    chosen = chosen.filter(entry => !same(entry, record));
    if (box.checked) chosen.push(record);
    preview = null; render(); // A changed choice needs a new preview; focus stays on the box.
  });
  body.addEventListener('click', async event => {
    const target = event.target.closest('button'); if (!target) return;
    const data = target.dataset;
    if (data.select) { dialog.close(); select(data.select); return; }
    if (data.reviewPreview !== undefined) {
      const asked = JSON.stringify([lens, chosen]);
      target.disabled = true;
      try {
        const answer = await api(`/maps/${map().id}/job-preview?type=${lens}${chosen.length ? `&selection=${encodeURIComponent(JSON.stringify(chosen))}` : ''}`);
        if (JSON.stringify([lens, chosen]) === asked) preview = answer; // Never a preview of a choice the user has since changed.
      } catch (error) { toast(error.message); }
      target.disabled = false; render(); focus('[data-review-send]', '[data-review-preview]'); return;
    }
    if (data.reviewCancel !== undefined) { preview = null; render(); focus('[data-review-lens]'); return; }
    if (data.reviewSend !== undefined) {
      if (await act(null, 'request-map-job', { jobType: lens, ...(chosen.length ? { selection: chosen } : {}) })) { chosen = []; preview = null; toast(listening() ? 'Your agent will review these answers next.' : 'Queued. Connect your agent to review these answers.'); }
      render(); focus('#review-status', '[data-review-preview]'); return;
    }
    if (data.reviewStop) { await run('cancel-job', { jobId: data.reviewStop }, 'Stopped.', '[data-review-preview]'); return; }
    if (data.reviewItem) {
      await run('review-proposal', { proposalId: data.proposal, itemId: data.reviewItem, decision: data.decision }, data.decision === 'accepted' ? 'Kept.' : 'Dismissed.',
        `[data-review-direction="${quote(data.reviewItem)}"]`, '[data-review-item]', '[data-review-preview]');
      return;
    }
    if (data.reviewDirection) {
      const shown = map(), item = (shown.proposals ?? []).find(proposal => proposal.id === data.proposal)?.items.find(entry => entry.id === data.reviewDirection);
      const direction = item && directionFrom(shown, item); if (!direction) return;
      dialog.close(); exploreAsDirection(direction);
    }
  });
  return { mapChanged() { if (dialog.open) render(); } };
}
