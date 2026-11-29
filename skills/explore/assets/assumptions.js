// @ts-nocheck
import { isAssumption, disproveIfMax } from './questions.js';
import { changeLinks, changeWalk, treeOrder } from './graph.js';
import { impactOf } from './impact.js';
import { escapeHtml as esc } from './html.js';

// The assumptions register (K6): everything the exploration rests on without proof, in one list. The user's own
// answers marked Assumption, and the agent's stated interpretations, each with what would change it and how many ideas
// a change to its idea would reach (the walk impact and the Store's review flags share). Pure and read-only; the dialog
// is assumptions-dialog.js.
const isText = value => typeof value === 'string' && value.trim() !== '';

// An idea's interpretations as readable records: anything else in a pulled or hand-edited map is skipped here (the
// validator reports it), so the register, node Markdown and packets never break on it.
export function interpretationsOf(node) {
  return Array.isArray(node?.assumptions) ? node.assumptions.filter(item => item && typeof item === 'object' && isText(item.statement)).map(item => ({ statement: item.statement, wouldChangeIf: isText(item.wouldChangeIf) ? item.wouldChangeIf : null })) : [];
}

// The review points that are assumptions (#359): an "Untested assumption" from Check answers and a "Hidden assumption"
// from Challenge decisions, by proposal type (a proposal saved before types is a check).
const assumptionCategory = { 'check-answers': 'untested-assumption', challenge: 'assumption' };
// The points the user kept from either answer review, each on the first idea it cites that still exists: [{ proposalId,
// itemId, nodeId, text, wouldChangeIf, refs, stale }]. Dismissed and unreviewed points stay out; `stale` says the
// answers the review read changed since, so the point may no longer apply.
export function keptAssumptionPoints(map) {
  const known = new Set(map.nodes.map(node => node.id)), points = [];
  for (const proposal of Array.isArray(map.proposals) ? map.proposals : []) {
    const category = assumptionCategory[proposal?.type ?? 'check-answers']; if (!category || !Array.isArray(proposal.items)) continue;
    for (const item of proposal.items) {
      if (item?.category !== category || item.review !== 'accepted' || !isText(item.explanation)) continue;
      const refs = Array.isArray(item.refs) ? item.refs.filter(ref => ref && typeof ref.nodeId === 'string') : [], nodeId = refs.find(ref => known.has(ref.nodeId))?.nodeId;
      if (nodeId) points.push({ proposalId: proposal.id, itemId: item.id, nodeId, text: item.explanation, wouldChangeIf: isText(item.resolution) ? item.resolution : null, refs, stale: !!proposal.stale });
    }
  }
  return points;
}

// [{ kind: 'answer' | 'interpretation' | 'review-point', nodeId, title, questionId?, question?, proposalId?, itemId?,
// refs?, text, wouldChangeIf, stale, dependents }]: most dependents first, then in reading order. `wouldChangeIf` is the
// user's note on an answer, the agent's own, what would settle a kept review point, or null when not stated;
// `dependents` counts the ideas a change to its idea would reach (impactOf lists them, when asked). An interpretation
// on a cleared finding is not relied on, so it is left out. A review point is `stale` when its review is.
export function assumptionRegister(map) {
  const links = changeLinks(map), known = new Set(map.nodes.map(node => node.id)), order = new Map(treeOrder(map).map(({ node }, at) => [node.id, at])), entries = [];
  const reach = nodeId => { let count = 0; for (const [id] of changeWalk(map, [nodeId], { links })) if (known.has(id)) count++; return count; };
  const points = new Map();
  for (const point of keptAssumptionPoints(map)) points.set(point.nodeId, [...(points.get(point.nodeId) ?? []), point]);
  for (const node of map.nodes) {
    const base = { nodeId: node.id, title: node.title, stale: !!node.stale };
    const answers = (node.questions ?? []).filter(isAssumption), readings = node.reviewState === 'cleared' ? [] : interpretationsOf(node), kept = points.get(node.id) ?? [];
    if (!answers.length && !readings.length && !kept.length) continue;
    const dependents = reach(node.id);
    for (const q of answers) entries.push({ kind: 'answer', ...base, questionId: q.id, question: q.text, text: q.answer, wouldChangeIf: isText(q.disproveIf) ? q.disproveIf : null, dependents });
    for (const item of readings) entries.push({ kind: 'interpretation', ...base, text: item.statement, wouldChangeIf: item.wouldChangeIf, dependents });
    for (const point of kept) entries.push({ kind: 'review-point', ...base, ...point, dependents });
  }
  return entries.sort((a, b) => b.dependents - a.dependents || order.get(a.nodeId) - order.get(b.nodeId));
}

// The ideas resting on one entry's idea, nearest first: listed only when the user opens the list.
export const dependentsHtml = (map, nodeId) => {
  const titles = new Map(map.nodes.map(node => [node.id, node.title]));
  return impactOf(map, nodeId).affected.map(id => `<button type="button" class="relationship" data-focus-node="${esc(id)}"><strong>${esc(titles.get(id))}</strong></button>`).join('');
};

// The dialog body: "Your assumptions", then "Agent interpretations". `editing` is the "nodeId questionId" key of the
// note being edited; `live` false (growth history or a saved version) offers no edits and, as impact is live-only
// (D4), no counts of what rests on an entry.
export function assumptionsHtml(entries, { live, editing } = {}) {
  const keyOf = entry => `${entry.nodeId} ${entry.questionId}`;
  const change = entry => {
    if (entry.kind === 'answer' && live && editing === keyOf(entry)) {
      return `<div class="assumption-editor"><label for="assumption-disprove">What would show this is wrong?</label><textarea id="assumption-disprove" maxlength="${disproveIfMax}" rows="3">${esc(entry.wouldChangeIf ?? '')}</textarea>`
        + `<div class="glossary-actions"><button type="button" class="primary" data-assumption-save="${esc(keyOf(entry))}">Save</button><button type="button" class="text-button" data-assumption-cancel="${esc(keyOf(entry))}">Cancel</button>`
        + `${entry.wouldChangeIf ? `<button type="button" class="text-button" data-assumption-remove="${esc(keyOf(entry))}">Remove</button>` : ''}</div></div>`;
    }
    const verb = entry.wouldChangeIf ? 'Edit' : 'Add';
    const edit = entry.kind === 'answer' && live ? ` <button type="button" class="text-button" data-assumption-edit="${esc(keyOf(entry))}" aria-label="${verb} what would change your answer to: ${esc(entry.question)}">${verb}</button>` : '';
    return `<p class="assumption-change">${entry.kind === 'review-point' ? 'What would settle it' : 'Would change if'}: ${entry.wouldChangeIf ? esc(entry.wouldChangeIf) : 'Not stated'}${edit}</p>`;
  };
  const dependents = entry => (!live ? '' : entry.dependents
    ? `<details class="assumption-dependents" data-dependents="${esc(entry.nodeId)}"><summary>${entry.dependents === 1 ? '1 idea rests' : `${entry.dependents} ideas rest`} on this</summary><div class="assumption-dependent-list"></div></details>`
    : '<p class="form-note">No other ideas rest on this.</p>');
  const item = entry => `<article class="assumption-entry">${entry.kind === 'answer' ? `<p class="assumption-question">${esc(entry.question)}</p>` : ''}<p class="assumption-text">${esc(entry.text)}</p>${change(entry)}`
    + `${!entry.stale ? '' : entry.kind === 'review-point' ? '<p class="state-note warning">May no longer apply: answers this review read changed since.</p>' : '<p class="state-note warning">Needs review: an earlier premise changed.</p>'}${dependents(entry)}`
    + `<button type="button" class="text-button" data-focus-node="${esc(entry.nodeId)}">Show “${esc(entry.title)}”</button></article>`;
  const yours = entries.filter(entry => entry.kind === 'answer'), agents = entries.filter(entry => entry.kind === 'interpretation'), kept = entries.filter(entry => entry.kind === 'review-point');
  return `<h3 class="section-label">Your assumptions</h3>${yours.length ? yours.map(item).join('') : '<p class="form-note">No answers are marked Assumption. Mark one from the small label on a saved answer.</p>'}`
    + `<h3 class="section-label">Agent interpretations</h3>${agents.length ? agents.map(item).join('') : '<p class="form-note">None recorded. Your agent records its interpretations in results saved from now on.</p>'}`
    // Assumptions an answer review found and the user kept (#359); dismissed and unreviewed points stay in Review my answers.
    + (kept.length ? `<h3 class="section-label">From a review you kept</h3>${kept.map(item).join('')}` : '');
}
