// @ts-check
// Old maps only: "Compare with my criteria" (C9) was removed by #370, and the agent now asks a priorities question
// instead. A map from before then can still carry an idea's `criteria` and `reconsider` jobs; a reconsideration the
// user adopted is shown read-only beside the original comparison, while the idea is as it was when it was asked.
// Nothing here changes a map. Shared by the Store's views and the app.
import { adviceHtml } from './workspace-view.js';
import { effectiveAnswerState } from './questions.js';
import { escapeHtml as esc } from './html.js';

export const RECONSIDER = 'reconsider';
const priorities = ['high', 'normal', 'low'];
export const priorityWords = { high: 'High', normal: 'Normal', low: 'Low' };
// Criteria in priority order, keeping the user's order within a priority; anything unreadable is skipped.
export const sortCriteria = list => (Array.isArray(list) ? list : []).filter(item => typeof item?.label === 'string' && priorities.includes(item.priority))
  .sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority));

// What a reconsideration read about its idea, so an adopted one leads only while the idea is unchanged.
function reconsiderBasis(node) {
  return { title: node.title, premise: node.prompt || node.body, summary: node.summary, options: (node.options ?? []).map(({ suggestedAnswer, ...option }) => option),
    optionsLimit: node.optionsLimit ?? null, recommendation: node.recommendation ?? null, answers: (node.questions ?? []).filter(q => q.answer && !q.supersededAt).slice(-8),
    claims: (node.claims ?? []).map(({ id, text }) => ({ id, text })), limitations: (node.limitations ?? []).map(({ id, kind, summary, blocksRecommendation }) => ({ id, kind, summary, ...(blocksRecommendation ? { blocksRecommendation } : {}) })) };
}
const hash = text => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b, 33) + c) | 0; } return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'); };
export const ideaFingerprint = node => { const basis = reconsiderBasis(node); return hash(JSON.stringify({ ...basis, answers: basis.answers.map(q => [q.text, q.answer, effectiveAnswerState(q)?.state ?? null, q.disproveIf ?? null]) })); };
const criteriaKey = list => JSON.stringify((list ?? []).map(({ id, label, priority }) => [id, String(label ?? '').trim(), priority]));

// The reconsideration the user adopted, only while the idea and its criteria are as they were when it was asked, and
// its result is readable. Every reader (inspector, Markdown, read, brief) goes through this.
export function adoptedReconsideration(map, node) {
  const adopted = (map.jobs ?? []).findLast(job => job.type === RECONSIDER && job.nodeId === node.id && job.status === 'completed' && job.outcome === 'adopted');
  const readable = adopted?.result?.recommendation && typeof adopted.result.changed === 'string';
  const current = readable && !adopted.stale && !node.stale && node.options?.length && ideaFingerprint(node) === adopted.input?.fingerprint && criteriaKey(adopted.input?.criteria) === criteriaKey(node.criteria);
  return current ? adopted : null;
}
// The inspector: an adopted reconsideration, read-only, shown first in the options section; the original stays below.
export function reconsideredHtml(map, node) {
  const adopted = adoptedReconsideration(map, node); if (!adopted) return '';
  return `<div class="reconsidered"><p class="reconsidered-label">Reconsidered with your criteria</p>${adviceHtml(node.options, adopted.result.recommendation)}`
    + `<p class="form-note">What changed: ${esc(adopted.result.changed)}</p><p class="form-note">Saved before Explore stopped offering Compare with my criteria. Read-only.</p></div>`;
}
