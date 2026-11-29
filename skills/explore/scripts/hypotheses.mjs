// Hypothesis ideas (K13) in the Store: the result field, the packet's instruction and the generated views. The agent
// designs a test and may propose an outcome; the user's outcome is their answer to "What did the test show?" (#369).
import { textField } from './fields.mjs';
import { hypothesisOutcomes, outcomeWords, outcomeOf, day, historyOf, hypothesisOf, currentOutcome, outcomeNow, earlierOutcomes, outcomeQuestionText, testMax, rationaleMax } from '../assets/hypothesis.js';
import { markdownText } from '../assets/text.js';

// Optional text that is only spaces is empty.
const optionalText = (value, label, max, fail) => textField(typeof value === 'string' ? value.trim() : value, label, max, fail, { optional: true }) ?? '';

// How to test a claim, from the user or the agent: optional text.
export const hypothesisTest = (value, fail) => optionalText(value, 'How to test it', testMax, fail);

// Returns { hypothesis: { test?, outcome, rationale? } } to keep on the result, or {} without one. Only a hypothesis
// takes it; `outcome` null means the test needs something only the user can do.
export function normalizeHypothesisResult(result, node, fail) {
  if (result.hypothesis === undefined) return {};
  if (node?.kind !== 'hypothesis') fail('Only a hypothesis takes a hypothesis field: the selected idea is not one.');
  const value = result.hypothesis;
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('hypothesis must be an object.');
  const outcome = value.outcome ?? null;
  if (outcome !== null && !hypothesisOutcomes.includes(outcome)) fail('hypothesis.outcome must be supported, refuted, inconclusive or null.');
  const test = optionalText(value.test, 'hypothesis.test', testMax, fail);
  const rationale = textField(value.rationale, 'hypothesis.rationale', rationaleMax, fail, { optional: outcome === null });
  return { hypothesis: { ...(test ? { test } : {}), outcome, ...(rationale ? { rationale } : {}) } };
}
// A current result on a hypothesis: its test replaces the idea's (the earlier one stays on its job), and its outcome
// becomes the agent's proposal, never the outcome. Like the rest of the findings, a result without one clears the
// proposal; a stale result never reaches here, and a reset of the findings clears it too.
export function applyHypothesisResult(node, result, jobId, at) {
  const record = hypothesisOf(node);
  if (!record) return;
  if (result.hypothesis?.test) record.test = result.hypothesis.test;
  record.proposed = result.hypothesis?.outcome ? { outcome: result.hypothesis.outcome, rationale: result.hypothesis.rationale, jobId, at } : null;
}

// What the packet adds for a hypothesis, the test shortened like the premise. `outcome` is the user's (see currentOutcome).
export const hypothesisPacket = (node, clip) => {
  const record = hypothesisOf(node);
  return record ? { test: clip(typeof record.test === 'string' ? record.test : '', 600), outcome: outcomeNow(node), proposed: outcomeOf(record.proposed?.outcome) } : null;
};
export const hypothesisInstruction = `This idea is a hypothesis: its premise is the claim. ` +
  `Design the smallest test that could refute it, then gather evidence for and against, and return hypothesis: { test, outcome, rationale }, ` +
  `with outcome supported, refuted, inconclusive, or null when the test needs something only the user can do. ` +
  `A result without hypothesis clears your earlier proposal, so resend it if it still holds. ` +
  `The user's outcome is their answer to one question: until "${outcomeQuestionText}" has been asked on this idea, ` +
  `end with exactly that question, with options supported, refuted and inconclusive whose suggestedAnswer starts with ` +
  `Supported, Refuted or Inconclusive, and a recommendation with optionId null and missing naming the test, ` +
  `unless the evidence already settles it. They may answer it later, once they have run the test. Never answer it for them.`;

// Node Markdown: the test, the outcome (the user's answer, or one recorded on an older map, with earlier ones), and the
// agent's proposal apart.
const recordedLine = item => `${outcomeWords[item.outcome]} (${day(item.at)})${item.by ? ` by ${markdownText(item.by)}` : ''}${item.note ? `. ${markdownText(item.note)}` : '.'}`;
export function hypothesisLines(node) {
  const record = hypothesisOf(node); if (!record) return [];
  const current = currentOutcome(node), proposed = outcomeOf(record.proposed?.outcome), history = historyOf(record), earlier = earlierOutcomes(node);
  return ['## Hypothesis test', '', record.test ? markdownText(record.test) : '_Not designed yet._', '', '## Outcome', '',
    !current ? '_Not answered yet._' : current.answered ? `Answered: ${outcomeWords[current.outcome]} (${day(current.at)}), to "${outcomeQuestionText}"` : `Recorded: ${recordedLine({ ...(history.at(-1) ?? {}), outcome: current.outcome, at: record.outcomeAt, note: record.outcomeNote })}`,
    ...(proposed ? ['', `_Proposed by the agent, not the user's answer: ${outcomeWords[proposed]}.${record.proposed.rationale ? ` ${markdownText(record.proposed.rationale)}` : ''}_`] : []),
    ...(earlier.length ? ['', 'Earlier outcomes:', ...earlier.map(item => `- ${recordedLine(item)}`)] : [])];
}
// The brief: one line per hypothesis, the user's outcome first and the agent's proposal apart, then the claim and the
// test, each shortened on its own so a long claim never hides the outcome.
export function hypothesisBriefText(node, clip) {
  const record = hypothesisOf(node) ?? {}, current = currentOutcome(node), proposed = outcomeOf(record.proposed?.outcome);
  return `Outcome: ${current ? `${outcomeWords[current.outcome]} (${day(current.at)})` : 'none'}` +
    `${proposed ? ` — Proposed by the agent, not the user's answer: ${outcomeWords[proposed]}` : ''}` +
    ` — Claim: ${clip(node.prompt || node.summary, 160)} — Test: ${record.test ? clip(record.test, 100) : 'not designed yet'}`;
}
