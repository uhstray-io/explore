// @ts-nocheck
// Shared by the Store, the agent-facing views and the browser: which questions are open, which
// still block their branch, and how sure a saved answer is. Keep these pure; later features
// (suggest the next question, assumptions register, filters, usage) build on them.
import { isOutcomeQuestion } from './hypothesis.js';
export const answerStates = ['tentative', 'decided', 'assumption'];
export const answerStateLabels = { tentative: 'Tentative', decided: 'Decided', assumption: 'Assumption' };

// Open: still waiting for an answer and not set aside by a changed premise or a dismissal.
export function isOpen(question) { return !question.answer && !question.supersededAt && !question.dismissedAt; }
// Waiting for the user: open and not saved for later.
export function isWaiting(question) { return isOpen(question) && !question.deferredAt; }
// Set aside with Answer later and still open.
export function isSavedForLater(question) { return isOpen(question) && !!question.deferredAt; }
// Blocking: waiting for the user. Only blocking questions pause a branch.
// A question being regenerated also blocks: the branch waits for its replacement.
export function isBlocking(question) { return isWaiting(question) || (question.replacedBy === 'pending' && !question.supersededAt); }
// Whether the branch can continue: nothing blocks it, and a hypothesis's "What did the test show?" is not still open,
// even saved for later: the user answers it once they have run the test, and that answer continues the branch (#369).
export function canContinue(node) { return !node.questions.some(question => isBlocking(question) || (isOpen(question) && isOutcomeQuestion(node, question))); }
// Older answers have no recorded certainty; they count as Tentative and say so.
export function effectiveAnswerState(question) {
  if (!question.answer) return null;
  return answerStates.includes(question.answerState) ? { state: question.answerState, recorded: true } : { state: 'tentative', recorded: false };
}
export function certaintyText(question) {
  const certainty = effectiveAnswerState(question);
  return certainty ? `${answerStateLabels[certainty.state]}${certainty.recorded ? '' : ' (not recorded)'}` : null;
}

// How much an answer matters (B2): the agent's judgement of its impact on the decision, recorded with
// the question as asked. It is not confidence or urgency, and it is never reassessed.
export const importanceLevels = ['high', 'medium', 'low'];
const importanceWords = { high: 'High', medium: 'Medium', low: 'Low' };
export function importanceName(level) { return Object.hasOwn(importanceWords, level) ? importanceWords[level] : 'Unranked'; }
export function importanceLabel(level) { return Object.hasOwn(importanceWords, level) ? `${importanceWords[level]} importance` : null; }
// Unranked sorts last. Sorting by rank is stable, so map order holds within a level.
export function importanceRank(level) { const index = importanceLevels.indexOf(level); return index < 0 ? importanceLevels.length : index; }
export function highestImportance(questions) { return importanceLevels[Math.min(importanceLevels.length, ...questions.filter(isOpen).map(q => importanceRank(q.importance)))] ?? null; }
// A question as an agent sends it: a string, or { text, importance, why, gloss } where null means not given.
// A rank always comes with its reason. A gloss explains, in plain words, a term the user may not know (#364).
// `fail(message)` must throw, as in normalizeComparison.
export const glossMax = 300;
export const questionTextMax = 1600, whyMax = 600;
// `fail(message, field)` also names the field that broke, for callers that report it (AGENT-4).
export function normalizeQuestion(value, fail) {
  const asked = typeof value === 'string' ? { text: value } : value;
  if (!asked || typeof asked !== 'object' || Array.isArray(asked)) fail('A question must be text or { text, importance, why, gloss }.');
  const text = typeof asked.text === 'string' ? asked.text.trim() : '';
  if (!text) fail('A question needs its text.', 'text');
  if (text.length > questionTextMax) fail(`A question must be at most ${questionTextMax.toLocaleString('en')} characters.`, 'text');
  const question = { text };
  if (asked.why != null) {
    if (typeof asked.why !== 'string' || !asked.why.trim()) fail("A question's why must be text.", 'why');
    if (asked.why.trim().length > whyMax) fail(`A question's why must be at most ${whyMax} characters.`, 'why');
    question.why = asked.why.trim();
  }
  if (asked.importance != null) {
    if (!importanceLevels.includes(asked.importance)) fail('Importance must be low, medium or high.', 'importance');
    if (!question.why) fail('Importance needs a reason: add why, saying what the answer would change.', 'why');
    question.importance = asked.importance;
  }
  if (asked.gloss != null) {
    if (typeof asked.gloss !== 'string' || !asked.gloss.trim()) fail("A question's gloss must be text.", 'gloss');
    if (asked.gloss.trim().length > glossMax) fail(`A question's gloss must be at most ${glossMax} characters: define the unfamiliar term and give one short example.`, 'gloss');
    question.gloss = asked.gloss.trim();
  }
  return question;
}
// Why the answer action would refuse an answer, or null when it would save it: the one rule the Store and an answers
// file's preview (K11) share. `completed` says whether the branch is finished; `question` is null when unknown.
export const answerMax = 12000;
export function answerRefusal({ completed, question, answer }) {
  // `code` names the refusal; `status` is the HTTP status the Store refuses with, as on a Problem.
  if (completed) return { code: 'completed', status: 409, message: 'This branch is complete. Add a new direction instead.' };
  if (!question) return { code: 'unknown', status: 404, message: 'Question not found.' };
  if (question.supersededAt) return { code: 'superseded', status: 409, message: 'This question belongs to an earlier premise. Activate the revised branch to continue.' };
  if (question.answer) return { code: 'answered', status: 409, message: 'This question was already answered. Refresh the map.' };
  if (question.dismissedAt) return { code: 'dismissed', status: 409, message: 'This question was dismissed. Bring it back to answer it.' };
  if (typeof answer === 'string' && answer.length > answerMax) return { code: 'too-long', status: 400, message: `Answer must be at most ${answerMax} characters.` };
  return null;
}
// A saved answer that still stands: not from an earlier premise and not set aside.
export function hasCurrentAnswer(question) { return !!question.answer && !question.supersededAt && !question.dismissedAt; }
// A current answer the user marked Assumption (K6): the only kind that takes a note on what would disprove it.
export const isAssumption = question => hasCurrentAnswer(question) && effectiveAnswerState(question)?.state === 'assumption';
export const disproveIfMax = 1000;
// When the current answer was given: a changed answer counts from its change.
export function answeredSince(question) { return question.changedAt ?? question.answeredAt ?? null; }
// When a question was asked. Questions from before `askedAt` was recorded are dated by the run that asked them.
export function askedAt(map, question) { return question.askedAt ?? map.jobs.find(job => job.result?.questions?.some(asked => asked.id === question.id))?.startedAt ?? null; }
// Follow-ups asked after `question` was answered, which a changed answer no longer fits.
// Without both dates nothing counts as later.
export function laterQuestions(map, node, question) {
  const since = answeredSince(question);
  return since ? node.questions.filter(other => other !== question && !other.supersededAt && (askedAt(map, other) ?? '') > since) : [];
}
// Replaces an answer and keeps the old one in `previousAnswers`; `mark` says why, e.g. { wordingFix: true }.
export function replaceAnswer(question, { answer, answerState, actor, at, mark = {} }) {
  const since = answeredSince(question);
  const note = !mark.wordingFix && question.disproveIf ? { disproveIf: question.disproveIf } : {};
  question.previousAnswers = [...(question.previousAnswers || []), { answer: question.answer, ...(question.answerState ? { answerState: question.answerState } : {}), ...(since ? { answeredAt: since } : {}), ...note, replacedAt: at, ...mark }];
  if (note.disproveIf) delete question.disproveIf; // It was about the old answer.
  Object.assign(question, { answer, changedAt: at }, answerState ? { answerState } : {}, actor?.name ? { answeredBy: { name: actor.name } } : {});
}

// A saved question copied onto another idea (E3): everything the user wrote stays (the answer, its certainty, when and
// by whom, a note on an Assumption, what prompted it), with `extra` (a new id, where it came from). What belongs to the
// question on its own idea does not: the job that asked it and the question it replaced, its ratings, its earlier
// answers, and its being dismissed, replaced, deferred or set aside.
const ownIdeaFields = ['id', 'copiedFrom', 'jobId', 'replaces', 'previousAnswers', 'rating', 'ratingReason', 'ratedAt', 'ratedBy', 'dismissedAt', 'dismissedBy', 'replacedBy', 'deferredAt', 'supersededAt'];
export function copyQuestion(question, extra) {
  const copy = structuredClone(question);
  for (const field of ownIdeaFields) delete copy[field];
  return { ...copy, ...extra };
}

// Work about one question. Its results live on the jobs, never on the question: Help me answer (B9) never answers.
export const RESEARCH = 'question-research';
// The question's open job of `type`, and its latest finished one with a result (current or stale).
export function questionJobs(jobs, type, questionId) {
  const mine = (jobs || []).filter(job => job.type === type && job.subjectId === questionId);
  return { pending: mine.find(job => job.status === 'queued' || job.status === 'running') ?? null, latest: mine.filter(job => job.status === 'completed' && job.result).at(-1) ?? null };
}
// Help me answer is offered on a question still asked on an unfinished branch, answered or not.
export function canResearch(question, { completed = false } = {}) { return !completed && !question.supersededAt && !question.dismissedAt && !question.replacedBy; }
