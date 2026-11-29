// @ts-nocheck
import { escapeHtml as esc } from './html.js';
// Hypothesis ideas (K13): "I think X is true". The idea's premise is the claim; it records how to test the claim. The
// outcome is the user's answer to the agent's question "What did the test show?" (#369), so answers, certainty and
// Change answer cover it like any other. The agent may design the test and propose an outcome, kept apart as
// unreviewed. An outcome recorded with the removed Record outcome on an older map is read, never written.
// Dependency-free: the Store, the validator, the brief and the app all read it.
export const hypothesisOutcomes = ['supported', 'refuted', 'inconclusive'];
export const outcomeWords = { supported: 'Supported', refuted: 'Refuted', inconclusive: 'Inconclusive' };
export const testMax = 2000, rationaleMax = 1500;
export const newHypothesis = (test = '') => ({ test, proposed: null });
// A hypothesis idea's record, or null for any other idea or a record that is not one (a hand edit the validator reports).
export const hypothesisOf = node => (node?.kind === 'hypothesis' && node.hypothesis && typeof node.hypothesis === 'object' && !Array.isArray(node.hypothesis) ? node.hypothesis : null);
// A recorded or proposed outcome, or null for anything else.
export const outcomeOf = value => (Object.hasOwn(outcomeWords, value ?? '') ? value : null);
export const day = at => String(at ?? '').slice(0, 10);
// Every outcome recorded on an older map, oldest first, readable records only.
export const historyOf = record => (Array.isArray(record?.history) ? record.history.filter(item => outcomeOf(item?.outcome)) : []);

// The question a hypothesis's exploration ends with; its answer is the outcome. Matched without case, spacing or
// trailing punctuation, so "What did the test show" and "what did the test show?!" are the same question.
export const outcomeQuestionText = 'What did the test show?';
const plain = text => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const questionKey = text => plain(text).replace(/[\s?.!:;]+$/, '');
export const isOutcomeQuestion = (node, question) => !!hypothesisOf(node) && questionKey(question?.text) === questionKey(outcomeQuestionText);
// The hypothesis's outcome: the user's current answer to the outcome question, read by its first word (Supported,
// Refuted or Inconclusive, as the options' suggested answers begin); otherwise one recorded on an older map. Null
// when there is neither. `answered` says which.
export function currentOutcome(node) {
  const record = hypothesisOf(node); if (!record) return null;
  const question = (node.questions ?? []).find(q => isOutcomeQuestion(node, q) && q.answer && !q.supersededAt && !q.dismissedAt);
  const word = question && plain(question.answer).match(/^(supported|refuted|inconclusive)\b/)?.[1];
  if (word) return { outcome: word, at: question.changedAt ?? question.answeredAt ?? null, answered: true };
  const recorded = outcomeOf(record.outcome);
  return recorded ? { outcome: recorded, at: record.outcomeAt ?? null, answered: false } : null;
}
// Just the outcome word (`supported`, `refuted`, `inconclusive`), or null.
export const outcomeNow = node => currentOutcome(node)?.outcome ?? null;
// Outcomes recorded on an older map before the one shown, oldest first: all of them once the user has answered, else
// all but the last, which is the outcome shown.
export function earlierOutcomes(node) {
  const history = historyOf(hypothesisOf(node));
  return currentOutcome(node)?.answered ? history : history.slice(0, -1);
}

// The canvas: a small mark for the outcome, in the top-left corner, clear of the status badge and the hidden-directions
// count, and the words for the idea's label.
const marks = { supported: '+', refuted: '×', inconclusive: '~' };
export function outcomeMarkHtml(node) {
  const outcome = outcomeNow(node);
  return outcome ? `<span class="node-outcome ${outcome}" aria-hidden="true">${marks[outcome]}</span>` : '';
}
export function outcomeLabel(node) {
  const outcome = outcomeNow(node);
  return outcome ? `, outcome: ${outcomeWords[outcome]}` : '';
}

// What Add a direction sends: a direction, or a hypothesis with how to test it. Optional text that is only spaces is empty.
export const suggestPayload = data => ({ title: data.title, body: (data.body ?? '').trim() || data.title, ...(data.kind === 'hypothesis' ? { kind: 'hypothesis', test: (data.test ?? '').trim() } : {}) });

// Add a direction: a direction or a hypothesis, and for a hypothesis how to test it (shown only when it is chosen).
export function directionKindHtml(nodeId, { drafts } = {}) {
  const id = esc(nodeId), kind = drafts[`${nodeId}-kind`] === 'hypothesis' ? 'hypothesis' : 'research';
  const choice = (value, label, hint) => `<label class="mode-choice"><input type="radio" name="kind" value="${value}" data-draft="${id}-kind"${kind === value ? ' checked' : ''}> <span><strong>${label}</strong> ${hint}</span></label>`;
  return `<fieldset class="mode-choices direction-kind"><legend>Add it as</legend>${choice('research', 'A direction', 'to explore')}${choice('hypothesis', 'A hypothesis', 'a claim to test: the context is the claim')}</fieldset>`
    + `<div class="hypothesis-test-field"><label for="branch-test">How to test it (optional)</label><textarea id="branch-test" name="test" rows="2" maxlength="${testMax}" data-draft="${id}-test">${esc(drafts[`${nodeId}-test`] ?? '')}</textarea></div>`;
}

// The inspector's Hypothesis section, read-only: how to test it, the outcome (your answer to "What did the test show?",
// which you give or change with the question itself), the agent's proposal apart, and an outcome recorded on an older
// map with its earlier ones.
export function hypothesisHtml(node) {
  const record = hypothesisOf(node); if (!record) return '';
  const field = (label, text, extra = '') => `<p class="hypothesis-field${extra}"><small>${label}</small>${text}</p>`;
  const recordText = item => `${outcomeWords[item.outcome]} · ${esc(day(item.at))}.${item.note ? ` ${esc(item.note)}` : ''}`;
  const current = currentOutcome(node), proposed = outcomeOf(record.proposed?.outcome), id = esc(node.id), earlier = earlierOutcomes(node).reverse();
  const outcomeText = !current ? `Not answered yet. Your agent asks “${outcomeQuestionText}” when it has explored this; you can answer later, once you have run the test.`
    : current.answered ? `${outcomeWords[current.outcome]} · ${esc(day(current.at))}. Your answer to “${outcomeQuestionText}”.` : recordText({ outcome: current.outcome, at: record.outcomeAt, note: record.outcomeNote });
  return `<h3 class="section-label">Hypothesis</h3>${field('How to test it', record.test ? esc(record.test) : 'Not designed yet. Your agent proposes a test when it explores this.')}`
    + field(current && !current.answered ? 'Outcome recorded earlier' : 'Outcome', outcomeText, ` hypothesis-outcome${current ? ` ${current.outcome}` : ''}`)
    + (proposed ? field('Proposed by your agent, not your answer', `${outcomeWords[proposed]}.${record.proposed.rationale ? ` ${esc(record.proposed.rationale)}` : ''}`, ' hypothesis-proposed') : '')
    + (earlier.length ? `<details class="hypothesis-history" data-editor="outcome-history-${id}"><summary>Earlier outcomes (${earlier.length})</summary><ul>${earlier.map(item => `<li>${recordText(item)}</li>`).join('')}</ul></details>` : '');
}
