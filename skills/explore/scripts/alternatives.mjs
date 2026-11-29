// "What if" alternatives (E3), the one way to try a different answer (#353): the user keeps an alternative answer
// beside the original as its own scenario, explores it separately, compares the two and marks which is their current
// direction. Both stay intact, and nothing is flagged until the user makes an alternative their current direction.
import { hasCurrentAnswer, answerStates, copyQuestion } from '../assets/questions.js';
import { hypothesisOf } from '../assets/hypothesis.js';
import { textField, shortId } from './fields.mjs';
import { placeDirection } from './directions.mjs';
import { alternativeLimit, alternativeOf, clip, scenarioGroup, scenarioOf } from '../assets/alternatives.js';

class AlternativeProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new AlternativeProblem(message, status); };
const fail = message => need(false, message);

export const alternativeActions = {
  // A different answer `answer` to the answered question `questionId` of the idea `nodeId`, as a new idea beside it: its
  // premise and its current answers up to that question, copied, that one answer the user's own. Queued at once: the
  // user's submission is the go-ahead. The original, its answers, findings and everything below it stay as they are.
  'fork-alternative': { target: 'node', apply: ({ map, node, input, store, actor }) => {
    need(!alternativeOf(node), 'This is already an alternative. Ask "what if" on the original instead.', 409);
    const question = node.questions.find(q => q.id === input.questionId);
    need(question && hasCurrentAnswer(question), 'Choose a saved, current answer on this idea.', 409);
    const answer = textField(input.answer, 'Your alternative answer', 12000, fail);
    need(answer !== question.answer, 'An alternative needs a different answer.');
    need(input.answerState === undefined || answerStates.includes(input.answerState), 'Choose Tentative, Decided or Assumption.');
    need(map.nodes.filter(other => alternativeOf(other)?.nodeId === node.id && other.alternativeOf.questionId === question.id).length < alternativeLimit, `An answer can have at most ${alternativeLimit} alternatives.`, 409);
    const title = input.title === undefined ? clip(`What if: ${answer.replace(/\s+/g, ' ')}`, 100) : textField(input.title, 'Title', 100, fail);
    need(!/[\r\n]/.test(title), 'The title is one line.');
    // Beside the original: a sibling, or for the first idea, a child of it.
    const parent = map.nodes.find(other => other.id === node.parentId) ?? node, at = new Date().toISOString();
    const child = placeDirection(store, map, parent, store.node(title, node.prompt || node.body, node.kind, parent.id, hypothesisOf(node) ? { test: hypothesisOf(node).test ?? '' } : {}),
      { event: 'alternative-suggested', detail: `What if, for ${node.id}: a different answer to "${clip(question.text, 120)}".` });
    child.questions = node.questions.slice(0, node.questions.indexOf(question) + 1).filter(hasCurrentAnswer).map(q => {
      const copy = copyQuestion(q, { id: shortId('q'), copiedFrom: { nodeId: node.id, questionId: q.id } });
      if (q !== question) return copy;
      for (const field of ['changedAt', 'disproveIf', 'answeredBy']) delete copy[field]; // About the original answer, not this one.
      return Object.assign(copy, { answer, answerState: input.answerState ?? q.answerState ?? 'tentative', answeredAt: at }, actor?.name ? { answeredBy: { name: actor.name } } : {});
    });
    child.alternativeOf = { nodeId: node.id, questionId: question.id };
    store.enqueue(map, child, `The user asked what would follow had they answered "${clip(question.text, 200)}" differently. Explore this alternative only.`);
  } },
  // Which of the original and its alternatives is the user's current direction, or none (`preferred: null`). Kept on the
  // original. It accepts no finding and changes no answer; choosing what is already chosen is refused. Moving the choice
  // onto an alternative is the user changing their mind (#353): the original's findings and what rests on them are
  // flagged, as a changed answer flags them. Moving it back, or between alternatives, flags nothing more.
  'prefer-alternative': { target: 'node', apply: ({ map, node, input, store }) => {
    const group = scenarioGroup(map, node);
    need(group && group.origin.id === node.id, 'Choose the original idea of a "what if".', 409);
    need(input.preferred === null || [group.origin, ...group.alternatives].some(other => other.id === input.preferred), 'Choose the original or one of its alternatives.');
    const reason = input.reason === undefined || input.reason === '' ? null : textField(input.reason, 'Reason', 600, fail);
    need(input.preferred !== group.preferred || reason !== (node.scenarioPreference?.reason ?? null), 'That is already your choice.', 409);
    const isAlternative = id => group.alternatives.some(other => other.id === id);
    if (isAlternative(input.preferred) && !isAlternative(group.preferred)) {
      if (store.hasConclusions(map, node)) store.flagForReview(node, { sourceId: node.id, kind: 'answer-changed' });
      store.flagAffected(map, node.id, 'answer-changed');
    }
    node.scenarioPreference = { preferred: input.preferred, ...(reason ? { reason } : {}), at: new Date().toISOString() };
    store.event(map, 'alternative-preferred', node.id, input.preferred ?? 'none');
  } },
};

// A work packet's `scenario` when the work is in one (see scenarioOf), with how to treat it; {} otherwise. The question
// and answers are shortened as revisesAnswer is, so the packet keeps its budget.
export const scenarioInstructions = {
  alternative: 'This is a hypothetical alternative. Explore as if the user had answered scenario.alternativeAnswer; do not treat it as their current direction unless it is preferred.',
  unchosen: 'This work rests on scenario.originalAnswer, which the user has not chosen as their current direction: they prefer the alternative, scenario.alternativeAnswer. Explore as asked, but never present this as their current direction.',
};
export function scenarioForPacket(map, node) {
  const scenario = scenarioOf(map, node), short = (text, length) => (text === null ? null : clip(text, length));
  return scenario ? { scenario: { role: scenario.role, question: clip(scenario.question, 300), originalAnswer: short(scenario.originalAnswer, 600), alternativeAnswer: short(scenario.alternativeAnswer, 600), preferred: scenario.preferred } } : {};
}

// The brief's sections: alternatives that are not the current direction, and groups with none chosen yet. Each idea in
// `ids` says what it answered: an alternative its own answer, the original its answer to each question they differ on.
export function alternativeSections(map, ids, entry) {
  const groups = new Map();
  for (const node of map.nodes) { const group = alternativeOf(node) && scenarioGroup(map, node); if (group && !groups.has(group.origin.id)) groups.set(group.origin.id, group); }
  const notCurrent = [], undecided = [];
  for (const { origin, entries, preferred } of groups.values()) {
    const asked = entries.filter((one, i) => entries.findIndex(other => other.questionId === one.questionId) === i);
    const original = asked.length === 1 ? `Original answer: ${asked[0].originalAnswer ?? ''}` : `Original answers: ${asked.map(one => `“${one.question}”: ${one.originalAnswer ?? ''}`).join('; ')}`;
    const lines = [[origin, original, 'original'], ...entries.map(one => [one.node, `What if: ${one.alternativeAnswer ?? ''}`, 'alternative'])].filter(([node]) => ids.has(node.id));
    for (const [node, text, scenario] of lines) {
      const item = entry(node, text, { scenario, originId: origin.id });
      if (preferred === null) undecided.push(item); else if (preferred !== node.id) notCurrent.push(item);
    }
  }
  return [['alternatives', 'Alternatives — not the current direction', notCurrent], ['undecided-alternatives', 'Alternatives — no current direction chosen', undecided]];
}
