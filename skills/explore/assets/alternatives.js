// "What if" alternatives (E3): an alternative answer kept beside the original as its own idea. Which ideas form a
// scenario group and what each alternative differs on, what a job on one is told, and how two compare. Shared by the
// Store and the app; reads only.
import { alternativeOf, branchIds, presentation } from './graph.js';
import { cssQuote } from './dialog-focus.js';

export const alternativeLimit = 5;
export const clip = (text, length) => { const value = String(text ?? ''); return value.length > length ? `${value.slice(0, length - 1)}…` : value; };

export { alternativeOf }; // From graph.js, which needs it too: the only reader of the field.
// What one alternative differs on: the question, the original's answer to it, and the alternative's own.
function difference(origin, alternative) {
  const { questionId } = alternativeOf(alternative);
  const original = origin.questions.find(q => q.id === questionId), copy = alternative.questions.find(q => q.copiedFrom?.nodeId === origin.id && q.copiedFrom?.questionId === questionId);
  return { node: alternative, questionId, question: original?.text ?? copy?.text ?? '', originalAnswer: original?.answer ?? null, alternativeAnswer: copy?.answer ?? null };
}
// The group an idea belongs to: the original, its alternatives and what each differs on (`entries`, one per
// alternative), and which one is the current direction (null when none is chosen, or the choice names an idea no longer
// there). Null when the idea is in no group.
export function scenarioGroup(map, node) {
  const originId = alternativeOf(node)?.nodeId ?? node?.id, origin = map.nodes.find(other => other.id === originId);
  if (!origin) return null;
  const entries = map.nodes.filter(other => alternativeOf(other)?.nodeId === originId).map(other => difference(origin, other));
  if (!entries.length) return null;
  const alternatives = entries.map(entry => entry.node), chosen = origin.scenarioPreference?.preferred;
  return { origin, alternatives, entries, preferred: chosen === origin.id || alternatives.some(other => other.id === chosen) ? chosen : null };
}
// The scenario a piece of work is in, from the nearest group on its way up: on or below an alternative (`role`
// 'alternative'), or on or below an original whose group prefers one of its alternatives ('unchosen'). The first idea
// has everything else on the map below it, so for it only its own work is the road not chosen. The question, both
// answers and the group's current direction; null outside both.
export function scenarioOf(map, node) {
  const byId = new Map(map.nodes.map(other => [other.id, other])), seen = new Set();
  for (let at = node; at && !seen.has(at.id); at = byId.get(at.parentId)) {
    seen.add(at.id);
    const group = scenarioGroup(map, at); if (!group) continue;
    const role = alternativeOf(at) ? 'alternative' : group.preferred && group.preferred !== at.id && (at === node || at.id !== map.rootId) ? 'unchosen' : null; if (!role) continue;
    const { node: alternative, question, originalAnswer, alternativeAnswer } = group.entries.find(entry => entry.node.id === (role === 'alternative' ? at.id : group.preferred));
    return { role, origin: group.origin, alternative, question, originalAnswer, alternativeAnswer, preferred: group.preferred };
  }
  return null;
}
// How a context idea in a group is labelled for the agent: the current direction, an alternative with none chosen
// yet, or one not chosen. The original with nothing chosen is the user's actual answer, so it carries no label.
export function scenarioTag(map, node) {
  const group = scenarioGroup(map, node);
  if (!group) return {};
  if (group.preferred) return { scenario: group.preferred === node.id ? 'preferred' : 'unchosen' };
  return alternativeOf(node) ? { scenario: 'alternative' } : {};
}

// Two ideas of one group side by side, from saved data only. Each side shows what it answered: an alternative, its own
// question; the original, the question the other side differs on. Then its summary (none while it is only a premise),
// a findings excerpt, its work and review state, sources, open questions, and directions below it, not counting the
// group's own alternatives.
export function compareAlternatives(map, aId, bId) {
  const a = map.nodes.find(node => node.id === aId), b = map.nodes.find(node => node.id === bId);
  const group = a && scenarioGroup(map, a);
  if (!group || !b || a === b || ![group.origin, ...group.alternatives].includes(b)) return null;
  const entryOf = node => group.entries.find(entry => entry.node === (node === group.origin ? (node === a ? b : a) : node));
  const inGroup = new Set(group.alternatives.flatMap(alternative => [...branchIds(map, alternative.id)]));
  const side = node => {
    const entry = entryOf(node), original = node === group.origin;
    return { id: node.id, title: node.title, role: original ? 'original' : 'alternative', current: group.preferred === node.id, question: entry.question, answer: original ? entry.originalAnswer : entry.alternativeAnswer,
      summary: node.summary && node.summary !== node.prompt ? node.summary : '', findings: node.body && node.body !== node.prompt ? clip(node.body, 600) : '', state: presentation(node).label, sources: node.sources.length,
      openQuestions: node.questions.filter(q => !q.answer && !q.supersededAt && !q.dismissedAt).length, directions: [...branchIds(map, node.id)].filter(id => id !== node.id && !(original && inGroup.has(id))).length };
  };
  return { sides: [side(a), side(b)] };
}

// Try a different answer (#353), the one way to explore another answer beside the original: on an original idea's
// current answers only. In a saved answer's ⋯ menu on an unfinished branch (live only, where app.js draws it); on a
// finished one, Change answer offers it instead (tryBesideHtml), so the menu has one way, not two.
export function whatIfItem(node, question, { esc, completed = false }) {
  if (completed || alternativeOf(node) || !question.answer || question.supersededAt) return [];
  return [`<button type="button" role="menuitem" tabindex="-1" data-what-if="${esc(question.id)}" data-node-id="${esc(node.id)}">Try a different answer</button>`];
}
// Change answer on a finished branch: Try it beside the original sends fork-alternative, and Restart from this answer
// previews a restart. An alternative's own answers are tried on its original, so it offers Restart only.
export function tryBesideHtml(node, question, { esc }) {
  const ids = `data-question-id="${esc(question.id)}" data-node-id="${esc(node.id)}"`, restart = `<button type="button" class="${alternativeOf(node) ? 'primary' : 'text-button'}" data-restart-preview ${ids}>Restart from this answer</button>`;
  if (alternativeOf(node)) return `<p class="form-note">This branch is finished. This is a what-if alternative, so try other answers on its original. Restarting deletes the ideas below it, after saving a checkpoint.</p><div class="question-actions">${restart}</div>`;
  return `<p class="form-note">This branch is finished. Trying it beside the original starts a new idea from your answer and keeps this one as it is; making the new one your current direction flags what rested on this answer. Restarting deletes the ideas below it, after saving a checkpoint.</p><div class="question-actions"><button type="button" class="primary" data-save-change="fork" ${ids}>Try it beside the original</button>${restart}</div>`;
}
// Its editor, under the answer while open (`open`, from state.whatIf): the other answer, kept as a draft through a redraw.
export function whatIfEditorHtml(node, question, { esc, drafts = {}, open }) {
  if (!open) return '';
  const key = `what-if:${question.id}`, id = esc(question.id), nodeId = esc(node.id);
  return `<form class="what-if" data-what-if-form="${id}" data-node-id="${nodeId}"><label for="what-if-${id}">What if you had answered</label><textarea id="what-if-${id}" name="answer" rows="3" maxlength="12000" required data-draft="${esc(key)}">${esc(drafts[key] ?? '')}</textarea>`
    + `<p class="form-note">A new idea beside this one explores that answer, starting now. This idea, its answers and findings stay exactly as they are; nothing is flagged unless you make the new one your current direction.</p><div class="question-actions"><button type="submit" class="primary">Try this answer</button><button type="button" class="text-button" data-what-if-cancel="${id}">Cancel</button></div></form>`;
}
// On an idea in a group: what it is (the original, an alternative, the current direction), Compare, and Make this the
// current direction (or, on the current one, No current direction). Read-only when not `live`.
export function scenarioHtml(map, node, { esc, live }) {
  const group = scenarioGroup(map, node); if (!group) return '';
  const others = [group.origin, ...group.alternatives].filter(other => other !== node), current = group.preferred === node.id, own = group.entries.find(entry => entry.node === node);
  const role = node === group.origin ? 'The original' : 'A what-if alternative';
  const state = current ? 'your current direction' : group.preferred ? 'not your current direction' : 'no current direction chosen yet';
  const actions = live ? `<div class="detail-actions">${others.map(other => `<button type="button" class="secondary" data-compare="${esc(node.id)}" data-with="${esc(other.id)}">Compare with ${esc(clip(other.title, 40))}</button>`).join('')}`
    + (current ? `<button type="button" class="text-button" data-prefer="" data-origin="${esc(group.origin.id)}">No current direction</button>` : `<button type="button" class="secondary" data-prefer="${esc(node.id)}" data-origin="${esc(group.origin.id)}">Make this the current direction</button>`) + '</div>' : '';
  return `<section class="scenario${current ? ' current' : ''}" aria-label="What if"><p><strong>${role}</strong> · ${state}${own ? `: what if you had answered “${esc(clip(own.alternativeAnswer ?? '', 160))}”` : '.'}</p>${actions}</section>`;
}
// Two ideas side by side, in a dialog styled like the brief: two columns that stack when narrow.
export function compareHtml(comparison, { esc }) {
  if (!comparison) return '<p class="form-note">These two ideas are no longer in one what-if group.</p>';
  const column = side => `<section class="compare-side"><h3>${esc(side.title)}</h3><p class="form-note">${side.role === 'original' ? 'The original' : 'A what-if alternative'}${side.current ? ' · your current direction' : ''}</p>`
    + `<dl><dt>${esc(side.question || 'The answer')}</dt><dd>${esc(side.answer ?? 'Not recorded')}</dd><dt>Summary</dt><dd>${esc(side.summary || '—')}</dd>${side.findings ? `<dt>Findings</dt><dd>${esc(side.findings)}</dd>` : ''}`
    + `<dt>Work and review</dt><dd>${esc(side.state)}</dd><dt>Sources</dt><dd>${side.sources}</dd><dt>Open questions</dt><dd>${side.openQuestions}</dd><dt>Directions below</dt><dd>${side.directions}</dd></dl></section>`;
  return `<div class="compare-columns">${comparison.sides.map(column).join('')}</div>`;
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
// The action a submitted what-if form asks for, or null for any other form. Sent, the editor closes and focus goes to
// the newest Compare button, the last one (`focus` names what to focus; its last match takes it).
export const whatIfRequest = (form, data) => (form.dataset?.whatIfForm ? { type: 'fork-alternative', input: { questionId: form.dataset.whatIfForm, answer: data.answer }, closes: 'whatIf', focus: '[data-compare]' } : null);
