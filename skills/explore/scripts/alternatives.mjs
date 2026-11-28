// "What if" alternatives (E3): the user keeps an alternative answer beside the original as its own scenario, explores it
// separately, compares the two and marks which is their current direction. Both stay intact: unlike a changed premise
// (fork-revision), the original still holds, so nothing is flagged. This is for a road not taken, never a correction.
import { randomUUID } from 'node:crypto';
import { hasCurrentAnswer, answerStates } from '../assets/questions.js';
import { hypothesisOf } from '../assets/hypothesis.js';
import { textField } from './fields.mjs';
import { placeDirection } from './directions.mjs';
import { alternativeLimit, scenarioGroup, scenarioOf, scenarioTag } from '../assets/alternatives.js';

class AlternativeProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new AlternativeProblem(message, status); };
const fail = message => need(false, message);
const id = prefix => `${prefix}-${randomUUID().slice(0, 8)}`;
const clip = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

export const alternativeActions = {
  // A different answer `answer` to the answered question `questionId` of the idea `nodeId`, as a new idea beside it: its
  // premise and its answers up to that question, copied, that one answer the user's own. Queued at once: the user's
  // submission is the go-ahead. The original, its answers, findings and everything below it stay exactly as they are.
  'fork-alternative': { target: 'node', apply: ({ map, node, input, store, actor }) => {
    need(!node.alternativeOf, 'This is already an alternative. Ask "what if" on the original instead.', 409);
    const question = node.questions.find(q => q.id === input.questionId);
    need(question && hasCurrentAnswer(question), 'Choose a saved, current answer on this idea.', 409);
    const answer = textField(input.answer, 'Your alternative answer', 12000, fail);
    need(answer !== question.answer, 'An alternative needs a different answer.');
    need(input.answerState === undefined || answerStates.includes(input.answerState), 'Choose Tentative, Decided or Assumption.');
    need(map.nodes.filter(other => other.alternativeOf?.nodeId === node.id && other.alternativeOf.questionId === question.id).length < alternativeLimit, `An answer can have at most ${alternativeLimit} alternatives.`, 409);
    const title = input.title === undefined ? clip(`What if: ${answer.replace(/\s+/g, ' ')}`, 100) : textField(input.title, 'Title', 100, fail);
    need(!/[\r\n]/.test(title), 'The title is one line.');
    // Beside the original: a sibling, or for the first idea, a child of it.
    const parent = map.nodes.find(other => other.id === node.parentId) ?? node, at = new Date().toISOString();
    const child = placeDirection(store, map, parent, store.node(title, node.prompt || node.body, node.kind, parent.id, hypothesisOf(node) ? { test: hypothesisOf(node).test ?? '' } : {}),
      { event: 'alternative-suggested', detail: `What if, for ${node.id}: a different answer to "${clip(question.text, 120)}".` });
    const upTo = node.questions.slice(0, node.questions.indexOf(question) + 1).filter(hasCurrentAnswer);
    child.questions = upTo.map(q => ({ id: id('q'), text: q.text, ...(q.why ? { why: q.why } : {}), ...(q.importance ? { importance: q.importance } : {}), copiedFrom: { nodeId: node.id, questionId: q.id },
      ...(q === question ? { answer, answerState: input.answerState ?? q.answerState ?? 'tentative', answeredAt: at, ...(actor?.name ? { answeredBy: { name: actor.name } } : {}) }
        : { answer: q.answer, ...(q.answerState ? { answerState: q.answerState } : {}), ...(q.answeredAt ? { answeredAt: q.answeredAt } : {}), ...(q.answeredBy ? { answeredBy: q.answeredBy } : {}) }) }));
    child.alternativeOf = { nodeId: node.id, questionId: question.id };
    store.enqueue(map, child, `The user asked what would follow had they answered "${clip(question.text, 200)}" differently. Explore this alternative only.`);
  } },
  // Which of the original and its alternatives is the user's current direction, or none (`preferred: null`). Kept on the
  // original. It accepts no finding, changes no answer and flags nothing.
  'prefer-alternative': { target: 'node', apply: ({ map, node, input, store }) => {
    const group = scenarioGroup(map, node);
    need(group && group.origin.id === node.id, 'Choose the original idea of a "what if".', 409);
    need(input.preferred === null || [group.origin, ...group.alternatives].some(other => other.id === input.preferred), 'Choose the original or one of its alternatives.');
    const reason = input.reason === undefined || input.reason === '' ? null : textField(input.reason, 'Reason', 600, fail);
    node.scenarioPreference = { preferred: input.preferred, ...(reason ? { reason } : {}), at: new Date().toISOString() };
    store.event(map, 'alternative-preferred', node.id, input.preferred ?? 'none');
  } },
};

// A work packet's `scenario` when the work is on an alternative or below one, with how to treat it; {} otherwise.
export const scenarioInstruction = 'This is a hypothetical alternative. Explore as if the user had answered this way; do not treat it as their current direction unless it is preferred.';
export function scenarioForPacket(map, node) {
  const scenario = scenarioOf(map, node);
  return scenario ? { scenario: { question: scenario.question, originalAnswer: scenario.originalAnswer, alternativeAnswer: scenario.alternativeAnswer, preferred: scenario.preferred } } : {};
}
export { scenarioTag };

// The brief's sections: alternatives that are not the current direction, and groups with none chosen yet.
export function alternativeSections(map, ids, entry) {
  const groups = new Map();
  for (const node of map.nodes) { const group = node.alternativeOf && scenarioGroup(map, node); if (group && !groups.has(group.origin.id)) groups.set(group.origin.id, group); }
  const notCurrent = [], undecided = [];
  for (const { origin, alternatives, preferred } of groups.values()) {
    for (const node of [origin, ...alternatives].filter(other => ids.has(other.id))) {
      const answer = (scenarioOf(map, node) ?? scenarioOf(map, alternatives[0]))?.[node.id === origin.id ? 'originalAnswer' : 'alternativeAnswer'] ?? '';
      const item = entry(node, `${node.id === origin.id ? 'Original answer' : 'What if'}: ${answer}`, { scenario: node.id === origin.id ? 'original' : 'alternative', originId: origin.id });
      if (preferred === null) undecided.push(item); else if (preferred !== node.id) notCurrent.push(item);
    }
  }
  return [['alternatives', 'Alternatives — not the current direction', notCurrent], ['undecided-alternatives', 'Alternatives — no current direction chosen', undecided]];
}
