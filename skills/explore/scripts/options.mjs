// @ts-check
// Options and a conditional recommendation (C1). When a branch is really a choice, a result can
// compare 1–4 options and give one conditional recommendation, or say what is still missing.
// This is the agent's judgement, never a decision: only the user answers or accepts.
import { textField, recordId } from './fields.mjs';

const normal = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
// The comparison's limits, also printed in packets' resultFormat (AGENT-10), so the two cannot drift.
export const optionLimits = { options: 4, title: 150, description: 600, fit: 400, points: 4, point: 240, suggestedAnswer: 1000, optionsLimit: 600,
  rationale: 800, mainTradeoff: 600, reconsiderIf: 600, missing: 600 };
const L = optionLimits;

// Returns the comparison fields to keep on the result, or {} when the result has none.
// `fail(message)` throws the caller's validation error.
export function normalizeComparison(result, fail) {
  const need = (condition, message) => { if (!condition) fail(message); };
  const text = (value, field, max, optional = false) => textField(value, field, max, fail, { optional });
  const { options, optionsLimit, recommendation } = result;
  if (options === undefined) {
    need(recommendation === undefined, 'A recommendation needs options to recommend from.');
    need(optionsLimit === undefined, 'optionsLimit is allowed only with a single option.');
    return {};
  }
  need(Array.isArray(options) && options.length >= 1 && options.length <= L.options, `Give 1–${L.options} options.`);
  const ids = new Set(), titles = new Set();
  const normalized = options.map((option, index) => {
    need(option && typeof option === 'object' && !Array.isArray(option), `Option ${index + 1} must be an object.`);
    recordId(option.id, { label: `Option ${index + 1}`, kind: 'Option', seen: ids }, fail);
    const title = text(option.title, 'Option title', L.title);
    need(!titles.has(normal(title)), 'Option titles must differ.'); titles.add(normal(title));
    const list = (value, field) => {
      if (value === undefined) return [];
      need(Array.isArray(value) && value.length <= L.points, `${field} must be a list of at most ${L.points} items.`);
      return value.map(item => text(item, field, L.point));
    };
    const suggestedAnswer = text(option.suggestedAnswer, 'Suggested answer', L.suggestedAnswer, true);
    return { id: option.id, title, description: text(option.description, 'Option description', L.description), fit: text(option.fit, 'When it fits', L.fit),
      pros: list(option.pros, 'Pros'), cons: list(option.cons, 'Cons'), ...(suggestedAnswer ? { suggestedAnswer } : {}) };
  });
  if (normalized.length === 1) need(optionsLimit !== undefined, 'One option needs optionsLimit: say why there is no real alternative.');
  else need(optionsLimit === undefined, 'optionsLimit is allowed only with a single option.');
  return { options: normalized, ...(normalized.length === 1 ? { optionsLimit: text(optionsLimit, 'optionsLimit', L.optionsLimit) } : {}), recommendation: normalizeRecommendation(recommendation, ids, fail) };
}
// One recommendation among the option `ids`: an option with why and its main trade-off, or optionId null with what
// is missing. A comparison (C1) and a reconsideration with the user's criteria (C9) both follow it.
export function normalizeRecommendation(recommendation, ids, fail) {
  const need = (condition, message) => { if (!condition) fail(message); };
  const text = (value, field, max, optional = false) => textField(value, field, max, fail, { optional });
  need(recommendation !== undefined, 'A recommendation is required with options: recommend one, or use optionId null and say what is missing.');
  need(recommendation && typeof recommendation === 'object' && !Array.isArray(recommendation), 'The recommendation must be an object.');
  if (recommendation.optionId === null) {
    need(typeof recommendation.missing === 'string' && recommendation.missing.trim(), 'Without a recommendation, say what is missing.');
    return { optionId: null, missing: text(recommendation.missing, 'What is missing', L.missing) };
  }
  need(ids.has(recommendation.optionId), 'The recommendation names an option that is not in the list.');
  const reconsiderIf = text(recommendation.reconsiderIf, 'Reconsider if', L.reconsiderIf, true);
  return { optionId: recommendation.optionId, rationale: text(recommendation.rationale, 'The recommendation rationale', L.rationale),
    mainTradeoff: text(recommendation.mainTradeoff, 'The main trade-off', L.mainTradeoff), ...(reconsiderIf ? { reconsiderIf } : {}) };
}

// Plain-text lines for Markdown and section reads; the recommendation is always labelled as judgement.
// `comparison` is an idea's own or a question's research; `level` nests the headings under their section. `format`
// escapes each short field (node Markdown passes markdownText); a suggested answer is a draft answer and stays as written.
export function comparisonLines(comparison, { level = 2, format = text => text } = {}) {
  if (!comparison.options?.length) return [];
  const heading = '#'.repeat(level), lines = [`${heading} Options`, ''];
  if (comparison.optionsLimit) lines.push(`_Only one real option: ${format(comparison.optionsLimit)}_`, '');
  for (const option of comparison.options) {
    lines.push(`${heading}# ${format(option.title)} (${format(option.id)})`, '', format(option.description), '', `Fits when: ${format(option.fit)}`);
    if (option.pros.length) lines.push(`Pros: ${option.pros.map(format).join('; ')}`);
    if (option.cons.length) lines.push(`Cons: ${option.cons.map(format).join('; ')}`);
    if (option.suggestedAnswer) lines.push(`Suggested answer (a draft, not the user's answer): ${option.suggestedAnswer}`);
    lines.push('');
  }
  lines.push(`${heading} Recommendation`, '', '_The agent\'s judgement, not a decision._', '', ...recommendationLines(comparison.options, comparison.recommendation, { format }));
  return lines;
}
// A recommendation as plain lines, for a comparison and for a reconsideration in use (C9). `format` escapes text.
export function recommendationLines(options, r, { format = text => text } = {}) {
  if (!r || r.optionId === null) return [`No recommendation yet. Missing: ${format(r?.missing ?? 'not recorded')}`];
  const title = options.find(option => option.id === r.optionId)?.title ?? r.optionId;
  return [`Recommended: ${format(title)} (${format(r.optionId)})`, `Why: ${format(r.rationale)}`, `Main trade-off: ${format(r.mainTradeoff)}`, ...(r.reconsiderIf ? [`Reconsider if: ${format(r.reconsiderIf)}`] : [])];
}
