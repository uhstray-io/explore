// Result checks (K3): the skill's own exploration rules, applied to an investigation result before it is
// saved. Errors are certain breaches (re-asking what the user already answered, or dismissed on this idea, or
// repeating something in one result): the result is rejected and the agent fixes and resends it with the same claim.
// Everything heuristic is only a warning, so a false positive never blocks delivery.
import { comparableText as normal } from '../assets/text.js';
import { hypothesisOf, isOutcomeQuestion, outcomeQuestionText } from '../assets/hypothesis.js';

const keys = texts => new Set(texts.map(normal));
const quote = value => { const text = String(value).replace(/\s+/g, ' ').trim(); return `“${text.length > 120 ? `${text.slice(0, 119)}…` : text}”`; };
// The guidance's number of questions in one result (references/exploration.md); more is a warning. The hard limit
// in the result format stays higher (store.mjs), so asking a fourth never turns into a failed delivery.
export const QUESTIONS_PER_RESULT = 3;
// The idea's existing direction with this title, if any. A delivery skips such a suggestion.
export const existingChild = (map, node, title) => map.nodes.find(n => n.parentId === node.id && normal(n.title) === normal(title)) ?? null;

const questionWord = /^(what|which|who|whom|whose|when|where|why|how)\b/i;
// More than one question mark, or two clauses joined by "and"/"or" that each start with a question word.
function compound(text) {
  if ((text.match(/\?/g) || []).length > 1) return true;
  const [first, ...rest] = text.split(/,?\s+\b(?:and|or)\b\s+/i).map(part => part.trim());
  return questionWord.test(first) && rest.some(part => questionWord.test(part));
}
// A note that only repeats the title, or is too short to state a claim. Notes arrive trimmed.
const weakNote = source => normal(source.note) === normal(source.title) || source.note.split(/\s+/).length < 5;

// `result` is a structurally valid, normalized investigation result for `node`. Each finding is
// { code, field, message }; `field` names the item, such as `questions[1]`.
export function checkAgainstMap(result, map, node) {
  const errors = [], warnings = [], earlier = map.nodes.flatMap(n => n.questions);
  // Every hypothesis asks "What did the test show?" once (#369): another hypothesis's answer to it is no answer here.
  const answered = keys(map.nodes.flatMap(n => n.questions.filter(q => q.answer && !q.supersededAt && (n.id === node.id || !isOutcomeQuestion(n, q)))).map(q => q.text));
  const outcomeAsked = node.questions.some(q => isOutcomeQuestion(node, q) && !q.supersededAt && !q.dismissedAt);
  // A dismissal means "not useful here": the agent sees this idea's dismissals, not every branch's.
  const dismissedHere = keys(node.questions.filter(q => q.dismissedAt && !q.supersededAt).map(q => q.text));
  const dismissedElsewhere = keys(map.nodes.filter(n => n.id !== node.id).flatMap(n => n.questions).filter(q => q.dismissedAt && !q.supersededAt).map(q => q.text));
  const superseded = keys(earlier.filter(q => q.answer && q.supersededAt).map(q => q.text));
  const titles = keys(map.nodes.map(n => n.title)), seenQuestions = new Set(), seenTitles = new Set();
  result.questions.forEach((question, i) => {
    const field = `questions[${i}]`, key = normal(question.text);
    if (answered.has(key)) errors.push({ code: 'answered-question', field, message: `${quote(question.text)} was already answered. Build on the saved answer instead of asking again.` });
    else if (dismissedHere.has(key)) errors.push({ code: 'dismissed-question', field, message: `${quote(question.text)} was dismissed by the user on this idea. Do not ask it again.` });
    else if (dismissedElsewhere.has(key)) warnings.push({ code: 'dismissed-elsewhere', field, message: `${quote(question.text)} was dismissed on another idea. Ask it here only if it matters for this one.` });
    else if (superseded.has(key)) warnings.push({ code: 'superseded-question', field, message: `${quote(question.text)} was answered under an earlier premise. Ask again only if the change makes that answer doubtful.` });
    if (seenQuestions.has(key)) errors.push({ code: 'duplicate-question', field, message: `${quote(question.text)} appears twice in this result.` });
    if (compound(question.text)) warnings.push({ code: 'compound-question', field, message: `${quote(question.text)} may ask two things. Ask one thing per question.` });
    seenQuestions.add(key);
  });
  // A hypothesis that has not asked its outcome question: finishing it now (no questions) would leave the user no
  // answer to record the outcome with, so that is refused; asking other questions first is only a reminder.
  if (hypothesisOf(node) && !outcomeAsked && !result.questions.some(question => isOutcomeQuestion(node, question))) {
    const finding = { code: 'hypothesis-outcome-question', field: 'questions', message: `This hypothesis has not asked ${quote(outcomeQuestionText)}. End with that one question, with the options supported, refuted and inconclusive, so the user's answer records the outcome.` };
    (result.questions.length ? warnings : errors).push(finding);
  }
  // The first question past the guidance's number is the item named; the user answers them one at a time.
  if (result.questions.length > QUESTIONS_PER_RESULT) warnings.push({
    code: 'many-questions', field: `questions[${QUESTIONS_PER_RESULT}]`,
    message: `This result asks ${result.questions.length} questions. ` +
      `Ask at most ${QUESTIONS_PER_RESULT} questions in one result; the user answers them one at a time.` });
  result.suggestions.forEach((suggestion, i) => {
    const field = `suggestions[${i}]`, key = normal(suggestion.title);
    if (seenTitles.has(key)) errors.push({ code: 'duplicate-suggestion', field, message: `${quote(suggestion.title)} appears twice in this result.` });
    else if (existingChild(map, node, suggestion.title)) warnings.push({ code: 'existing-branch', field, message: `${quote(suggestion.title)} is already a direction under this idea, so it is skipped.` });
    else if (titles.has(key)) warnings.push({ code: 'existing-branch', field, message: `${quote(suggestion.title)} matches an existing idea elsewhere in the map. Avoid duplicating existing directions.` });
    seenTitles.add(key);
  });
  result.sources.forEach((source, i) => {
    if (weakNote(source)) warnings.push({ code: 'weak-source-note', field: `sources[${i}]`, message: `The note for ${quote(source.title)} states no claim. Say what the source supports or challenges.` });
  });
  return { errors, warnings };
}
