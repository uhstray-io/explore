// @ts-check
// The result shapes packets describe in `resultFormat` (AGENT-10, #275), built from the limits the validators use, so
// a packet and its validator cannot drift. An agent given only the packet, such as a delegated subagent, can then
// write a valid result; `cli.mjs help result` prints the investigation's too (AGENT-35).
import { glossMax, questionTextMax, whyMax } from '../assets/questions.js';
import { maxSources, sourceTitleMax, sourceNoteMax } from './fields.mjs';
import { optionLimits as O } from './options.mjs';
import { QUESTIONS_PER_RESULT } from './result-checks.mjs';
import { nodeKinds, semanticRelations } from './map-validation.mjs';
import { topicProfiles } from '../assets/topic-profiles.js';
import { stanceWords } from '../assets/stance.js';

// An investigation result's own limits; Store.validateResultFields checks these.
export const resultLimits = { summary: 800, body: 24000, questions: 5, suggestions: 8, links: 12, suggestionTitle: 100, suggestionBody: 4000 };
const n = value => value.toLocaleString('en');
const R = resultLimits;

const sourcesFormat = ({ stance = true } = {}) => `optional, at most ${maxSources} you actually read: { title (${sourceTitleMax}), url, note (${n(sourceNoteMax)}): the claim it supports${stance ? `, stance?: ${Object.keys(stanceWords).join(' | ')}` : ''} }`;
const optionsFormat = `1-${O.options} { id (a letter, then letters, digits, _ or -), title (${O.title}), description (${O.description}), fit (${O.fit}), pros and cons (each at most ${O.points} of ${O.point}), suggestedAnswer? (${n(O.suggestedAnswer)}, a first-person draft) }`;
const recommendationFormat = `required with options: { optionId, rationale (${O.rationale}), mainTradeoff (${O.mainTradeoff}), reconsiderIf? (${O.reconsiderIf}) } or { optionId: null, missing (${O.missing}) }`;
const questionFormat = `text (${n(questionTextMax)}) or { text, importance?: low | medium | high (needs why), why? (${whyMax}): what the answer would change, gloss? (${glossMax}): only for a term the user may not know }`;

export const investigationResultFormat = {
  summary: `required, at most ${R.summary} characters`,
  body: `required Markdown findings, at most ${n(R.body)} characters`,
  questions: `optional, at most ${R.questions} (more than ${QUESTIONS_PER_RESULT} draws a warning), each ${questionFormat.replace(' }', ', factIds?: 0-3 ids from project }')}`,
  suggestions: `optional, at most ${R.suggestions} { title (${R.suggestionTitle}), body (${n(R.suggestionBody)}), kind?: ${[...nodeKinds].join(' | ')}, test? (hypothesis only) }`,
  sources: sourcesFormat(),
  links: `optional, at most ${R.links} { to: an existing idea id, type: ${[...semanticRelations].join(' | ')} }`,
  topicProfile: `optional: ${Object.keys(topicProfiles).join(' | ')}`,
  more: 'optional options, optionsLimit, recommendation, limitations, claims, assumptions, glossary and hypothesis: see references/investigation.md. Any other field rejects the result.',
};

// Help me answer research (question-research): a comparison, never an answer.
export const researchResultFormat = {
  options: optionsFormat,
  optionsLimit: `only with exactly one option: why there is no real alternative (${O.optionsLimit})`,
  recommendation: recommendationFormat,
  summary: `optional, at most ${R.summary} characters`,
  sources: sourcesFormat({ stance: false }),
  limits: 'Any other field, such as questions, suggestions, links, body or an answer, rejects the result.',
};

// Regenerate a question: one replacement question.
export const regenerateResultFormat = { question: questionFormat, limits: 'Any other field is ignored.' };
