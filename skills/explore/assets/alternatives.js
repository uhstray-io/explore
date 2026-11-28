// "What if" alternatives (E3): an alternative answer kept beside the original as its own idea. Which ideas form a
// scenario group, what a job on one is told, and how two compare. Shared by the Store and the app; reads only.
import { branchIds } from './graph.js';
import { cssQuote } from './dialog-focus.js';

export const alternativeLimit = 5;
const clip = (text, length) => { const value = String(text ?? ''); return value.length > length ? `${value.slice(0, length - 1)}…` : value; };

// The group an idea belongs to: the original and its alternatives, and which one is the current direction (null when
// none is chosen, or the choice names an idea no longer there). Null when the idea is in no group.
export function scenarioGroup(map, node) {
  const originId = node?.alternativeOf?.nodeId ?? node?.id, origin = map.nodes.find(other => other.id === originId);
  const alternatives = map.nodes.filter(other => other.alternativeOf?.nodeId === originId);
  if (!origin || !alternatives.length) return null;
  const chosen = origin.scenarioPreference?.preferred;
  return { origin, alternatives, preferred: chosen === origin.id || alternatives.some(other => other.id === chosen) ? chosen : null };
}
// The scenario a piece of work is in: on an alternative or anywhere below one. The question, both answers and the
// group's current direction; null outside any alternative.
export function scenarioOf(map, node) {
  const byId = new Map(map.nodes.map(other => [other.id, other])), seen = new Set();
  let alternative = null;
  for (let at = node; at && !seen.has(at.id); at = byId.get(at.parentId)) { seen.add(at.id); if (at.alternativeOf) { alternative = at; break; } }
  if (!alternative) return null;
  const group = scenarioGroup(map, alternative), questionId = alternative.alternativeOf.questionId;
  const original = group?.origin.questions.find(q => q.id === questionId), copy = alternative.questions.find(q => q.copiedFrom?.questionId === questionId);
  return { alternative, origin: group?.origin ?? null, question: original?.text ?? copy?.text ?? '', originalAnswer: original?.answer ?? null, alternativeAnswer: copy?.answer ?? null, preferred: group?.preferred ?? null };
}
// How a context idea in a group is labelled for the agent: the current direction, an alternative with none chosen
// yet, or one not chosen. The original with nothing chosen is the user's actual answer, so it carries no label.
export function scenarioTag(map, node) {
  const group = scenarioGroup(map, node);
  if (!group) return {};
  if (group.preferred) return { scenario: group.preferred === node.id ? 'preferred' : 'unchosen' };
  return node.alternativeOf ? { scenario: 'alternative' } : {};
}

// Two ideas of one group side by side, from saved data only: per side the differing answer, summary, a findings
// excerpt, work and review state, staleness, sources, open questions and directions below.
export function compareAlternatives(map, aId, bId) {
  const a = map.nodes.find(node => node.id === aId), b = map.nodes.find(node => node.id === bId);
  const group = a && scenarioGroup(map, a);
  if (!group || !b || ![group.origin, ...group.alternatives].includes(b) || a === b) return null;
  const questionId = (a.alternativeOf ?? b.alternativeOf).questionId;
  const answerOf = node => (node === group.origin ? node.questions.find(q => q.id === questionId) : node.questions.find(q => q.copiedFrom?.questionId === questionId))?.answer ?? null;
  const side = node => ({ id: node.id, title: node.title, role: node === group.origin ? 'original' : 'alternative', current: group.preferred === node.id, answer: answerOf(node), summary: node.summary,
    findings: node.body && node.body !== node.prompt ? clip(node.body, 600) : '', status: node.status, reviewState: node.reviewState, stale: !!node.stale, sources: node.sources.length,
    openQuestions: node.questions.filter(q => !q.answer && !q.supersededAt && !q.dismissedAt).length, directions: branchIds(map, node.id).size - 1 });
  return { question: group.origin.questions.find(q => q.id === questionId)?.text ?? '', sides: [side(a), side(b)] };
}

// "What if I'd answered differently?" in a saved answer's ⋯ menu: on an original idea's current answers only, live.
export function whatIfItem(node, question, { esc, live }) {
  if (!live || node.alternativeOf || !question.answer || question.supersededAt) return [];
  return [`<button type="button" role="menuitem" tabindex="-1" data-what-if="${esc(question.id)}" data-node-id="${esc(node.id)}">What if I'd answered differently?</button>`];
}
// Its editor, under the answer while open (`open`, from state.whatIf): the other answer, kept as a draft through a redraw.
export function whatIfEditorHtml(node, question, { esc, drafts = {}, open }) {
  if (!open) return '';
  const key = `what-if:${question.id}`, id = esc(question.id), nodeId = esc(node.id);
  return `<form class="what-if" data-what-if-form="${id}" data-node-id="${nodeId}"><label for="what-if-${id}">What if you had answered</label><textarea id="what-if-${id}" name="answer" rows="3" maxlength="12000" required data-draft="${esc(key)}">${esc(drafts[key] ?? '')}</textarea>`
    + `<p class="form-note">A new idea beside this one explores that answer, starting now. This idea, its answers and findings stay exactly as they are, and nothing is flagged.</p><div class="question-actions"><button type="submit" class="primary">Explore this alternative</button><button type="button" class="text-button" data-what-if-cancel="${id}">Cancel</button></div></form>`;
}
// On an idea in a group: what it is (the original, an alternative, the current direction), Compare, and Make this the
// current direction (or, on the current one, No current direction). Read-only when not `live`.
export function scenarioHtml(map, node, { esc, live }) {
  const group = scenarioGroup(map, node); if (!group) return '';
  const others = [group.origin, ...group.alternatives].filter(other => other !== node), current = group.preferred === node.id;
  const role = node === group.origin ? 'The original' : 'A what-if alternative';
  const state = current ? 'your current direction' : group.preferred ? 'not your current direction' : 'no current direction chosen yet';
  const actions = live ? `<div class="detail-actions">${others.map(other => `<button type="button" class="secondary" data-compare="${esc(node.id)}" data-with="${esc(other.id)}">Compare with ${esc(clip(other.title, 40))}</button>`).join('')}`
    + (current ? `<button type="button" class="text-button" data-prefer="" data-origin="${esc(group.origin.id)}">No current direction</button>` : `<button type="button" class="secondary" data-prefer="${esc(node.id)}" data-origin="${esc(group.origin.id)}">Make this the current direction</button>`) + '</div>' : '';
  return `<section class="scenario${current ? ' current' : ''}" aria-label="What if"><p><strong>${role}</strong> · ${state}${node.alternativeOf ? `: what if you had answered “${esc(clip(scenarioOf(map, node)?.alternativeAnswer ?? '', 160))}”` : '.'}</p>${actions}</section>`;
}
// Two ideas side by side, in a dialog styled like the brief: two columns that stack when narrow.
export function compareHtml(comparison, { esc }) {
  if (!comparison) return '<p class="form-note">These two ideas are no longer in one what-if group.</p>';
  const work = side => `${side.status}${side.stale ? ', needs review' : ''}; ${side.reviewState}`;
  const column = side => `<section class="compare-side"><h3>${esc(side.title)}</h3><p class="form-note">${side.role === 'original' ? 'The original' : 'A what-if alternative'}${side.current ? ' · your current direction' : ''}</p>`
    + `<dl><dt>The answer</dt><dd>${esc(side.answer ?? 'Not recorded')}</dd><dt>Summary</dt><dd>${esc(side.summary || '—')}</dd>${side.findings ? `<dt>Findings</dt><dd>${esc(side.findings)}</dd>` : ''}`
    + `<dt>Work and review</dt><dd>${esc(work(side))}</dd><dt>Sources</dt><dd>${side.sources}</dd><dt>Open questions</dt><dd>${side.openQuestions}</dd><dt>Directions below</dt><dd>${side.directions}</dd></dl></section>`;
  return `<p class="form-note">${esc(comparison.question)}</p><div class="compare-columns">${comparison.sides.map(column).join('')}</div>`;
}
// What if, Cancel, Make this the current direction, No current direction and Compare. True when the click was one.
export async function alternativeClick(event, { state, act, toast, renderDetail, compare }) {
  const focus = selector => document.querySelector(`#detail ${selector}`)?.focus();
  const open = event.target.closest('[data-what-if]');
  if (open) { state.whatIf = open.dataset.whatIf; renderDetail(true); focus('[data-what-if-form] textarea'); return true; }
  const cancel = event.target.closest('[data-what-if-cancel]');
  if (cancel) { delete state.drafts[`what-if:${cancel.dataset.whatIfCancel}`]; state.whatIf = null; renderDetail(true); focus(`[data-menu="${cssQuote(cancel.dataset.whatIfCancel)}"]`); return true; } // Back to the answer's menu.
  const prefer = event.target.closest('[data-prefer]');
  if (prefer) { if (await act(prefer.dataset.origin, 'prefer-alternative', { preferred: prefer.dataset.prefer || null })) toast(prefer.dataset.prefer ? 'This is now your current direction.' : 'No current direction is chosen.'); return true; }
  const pair = event.target.closest('[data-compare]');
  if (pair) { compare(pair.dataset.compare, pair.dataset.with); return true; }
  return false;
}
// The action a submitted what-if form asks for, or null for any other form.
export const whatIfRequest = (form, data) => (form.dataset?.whatIfForm ? { type: 'fork-alternative', input: { questionId: form.dataset.whatIfForm, answer: data.answer } } : null);
