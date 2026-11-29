// @ts-nocheck
// Review my answers (#354): one dialog over the two answer reviews, Check answers (F1) and Challenge decisions (F2),
// offered as two lenses on the same choice of answers. Both job types stay, so older jobs and proposals still show here.
import { answerChooserHtml, reviewItemHtml } from './review-items.js';
import { plural } from './text.js';
import { waitingWords } from './workspace-view.js';
import { CHALLENGE, answerReviewWords, directionFrom } from './challenge.js';
import { escapeHtml as esc, sourceLinkHtml, safeHttpUrl } from './html.js';

export const CHECK_ANSWERS = 'check-answers';
// The lenses, default first: the job type each queues, its label, its results' heading and what an empty one says.
export const reviewLenses = [
  { type: CHECK_ANSWERS, label: 'Look for tensions and open choices', heading: 'Tensions and open choices', empty: 'No tensions found in these answers.' },
  { type: CHALLENGE, label: 'Argue against them', heading: 'Arguments against your answers', empty: 'Your agent found nothing that matters against these answers.' },
];
const lensOf = type => reviewLenses.find(lens => lens.type === (type ?? CHECK_ANSWERS)) ?? reviewLenses[0];
// A proposal saved before proposals had a type is a check; a job without one is an investigation.
const isReview = type => reviewLenses.some(lens => lens.type === type);
const isOpenJob = job => job.status === 'queued' || job.status === 'running';

// A map's answer reviews of either lens: `pending` (waiting or running), `failed` (the newest attempt, failed or
// interrupted), `latest` the newest proposal, and `earlier` the ones before it that still have a point waiting or kept,
// newest first.
export function answerReviewsOf(map) {
  const jobs = (map.jobs ?? []).filter(job => isReview(job.type)), last = jobs.at(-1);
  const proposals = (map.proposals ?? []).filter(proposal => isReview(proposal.type ?? CHECK_ANSWERS));
  return { pending: jobs.filter(isOpenJob), failed: last && (last.status === 'failed' || last.status === 'interrupted') ? last : null,
    latest: proposals.at(-1) ?? null, earlier: proposals.slice(0, -1).filter(proposal => proposal.items.some(item => item.review !== 'dismissed')).reverse() };
}

// The dialog: progress, the newest review's points to keep or dismiss, earlier reviews with points still open or kept,
// and a new review's lens and choice of answers (none chosen reads every answer). `live` is false in history, which is
// read-only. `preview` is F1's job preview of exactly that lens and choice.
export function answerReviewHtml({ map, listening, live, lens = CHECK_ANSWERS, chosen = [], preview = null }) {
  const { pending, failed, latest, earlier } = answerReviewsOf(map);
  const stop = job => `<button type="button" class="text-button" data-review-stop="${esc(job.id)}">Stop</button>`;
  const status = !live ? '<p class="form-note">An earlier view of the map: return to the live map to review your answers or keep and dismiss points.</p>'
    : pending.length ? `<div id="review-status" tabindex="-1" role="status">${pending.map(job => `<p class="question-help-status">${waitingWords(job, listening, 'reviewing your answers')} ${stop(job)}</p>`).join('')}</div>`
    : failed ? `<p class="state-note warning" id="review-status" tabindex="-1">Your agent could not review these answers. ${esc(failed.error ?? 'It stopped before it finished.')}</p>` : '';
  // Only http(s) sources become links: a map pulled from Git is not checked on the way in.
  const link = source => (safeHttpUrl(source.url) ? sourceLinkHtml(source.url, esc(source.title)) : esc(source.title));
  const item = proposal => entry => reviewItemHtml(map, entry, { proposalId: proposal.id, words: answerReviewWords, live,
    extra: entry.sources?.length ? `<ul class="research-sources">${entry.sources.map(source => `<li>${link(source)} · ${esc(source.note)}</li>`).join('')}</ul>` : proposal.type === CHALLENGE ? '<p class="form-note">Reasoning, not research.</p>' : '',
    kept: directionFrom(map, entry) ? `<button type="button" class="text-button" data-review-direction="${esc(entry.id)}" data-proposal="${esc(proposal.id)}">Explore this as a direction</button>` : '' });
  const when = proposal => (proposal.createdAt ? ` · ${esc(new Date(proposal.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}` : '');
  const head = proposal => `<h3 class="section-label">${esc(lensOf(proposal.type).heading)}${when(proposal)}</h3>`
    + `${proposal.stale ? '<p class="state-note warning">Answers this review read changed since. Read these against your answers as they are now.</p>' : ''}`
    + `${proposal.summary ? `<p>${esc(proposal.summary)}</p>` : ''}`;
  const newest = latest ? `${head(latest)}<p class="form-note">Points to consider, not findings: your answers stay as they are.</p>`
    + (latest.items.length ? latest.items.map(item(latest)).join('') : `<p class="form-note">${esc(lensOf(latest.type).empty)}</p>`) : '';
  const before = earlier.length ? `<details class="review-earlier"><summary>Earlier reviews (${earlier.length})</summary>${earlier.map(proposal => `${head(proposal)}${proposal.items.filter(entry => entry.review !== 'dismissed').map(item(proposal)).join('')}`).join('<hr>')}</details>` : '';
  const answers = preview?.records.filter(record => record.kind === 'answer') ?? [], open = preview?.records.filter(record => record.kind === 'open-question').length ?? 0, left = preview?.omittedRecords?.length ?? 0;
  const reads = preview ? `<div id="review-preview"><p class="form-note">Your agent will read the original idea and ${plural(answers.length, 'answer')}`
    + `${open ? ` and ${plural(open, 'open question')}` : ''}, with the map's title, and its goal and agreed terms when it has them.`
    + `${left ? ` ${plural(left, 'answer')} ${left === 1 ? 'is' : 'are'} left out: from an earlier premise, or over what one review can read.` : ''}`
    + ` Your answers never change.</p>`
    + `<ul class="review-reads">${answers.map(record => `<li>${esc(record.question)} <span class="form-note">${esc(record.answer)}</span></li>`).join('')}</ul></div>` : '';
  const list = answerChooserHtml(map, { prefix: 'review', chosen });
  const lenses = `<fieldset class="review-lens"><legend>How should your agent read them?</legend>`
    + `${reviewLenses.map(option => `<label><input type="radio" name="review-lens" value="${option.type}" data-review-lens="${option.type}"${option.type === lens ? ' checked' : ''}> ${esc(option.label)}</label>`).join('')}`
    + `</fieldset>`;
  const ask = !live || pending.length ? '' : `<h3 class="section-label">Review my answers</h3>${list
    ? `${lenses}<details class="review-choose"${chosen.length ? ' open' : ''}><summary>Review only some answers${chosen.length ? ` (${chosen.length} chosen)` : ''}</summary>`
    + `<p class="form-note">Leave every box empty to review every answer.</p><div class="answer-choices">${list}</div></details>${reads}`
    + `<div class="brief-actions">${preview
      ? '<button type="button" class="primary" data-review-send="">Send to your agent</button><button type="button" class="text-button" data-review-cancel="">Change the choice</button>'
      : '<button type="button" class="secondary" data-review-preview="">Preview what it reads</button>'}</div>`
    : '<p class="form-note">Save some answers first: a review reads answers you gave.</p>'}`;
  return status + newest + before + ask;
}
