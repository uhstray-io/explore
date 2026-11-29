// @ts-check
// Old maps only: "Compare with my criteria" (C9) was removed by #370. A map from before then keeps its criteria and an
// adopted reconsideration, which the views below still show beside the original comparison. Nothing here changes a map.
import { recommendationLines } from './options.mjs';
import { markdownText } from '../assets/text.js';
import { priorityWords, sortCriteria, adoptedReconsideration } from '../assets/criteria.js';

// Node Markdown and section reads: the criteria, and the reconsideration in use beside the original.
export function reconsiderationLines(map, node, { level = 3, format = markdownText } = {}) {
  const adopted = adoptedReconsideration(map, node), criteria = sortCriteria(node.criteria);
  if (!criteria.length && !adopted) return [];
  const heading = '#'.repeat(level), lines = [];
  if (criteria.length) lines.push('', `${heading} Your criteria`, '', ...criteria.map(item => `- ${priorityWords[item.priority]}: ${format(item.label)}`));
  if (adopted) lines.push('', `${heading} Reconsidered with your criteria`, '', '_The agent\'s judgement against your priorities, not a decision._', '',
    ...recommendationLines(node.options, adopted.result.recommendation, { format }), '', `What changed: ${format(adopted.result.changed)}`);
  return lines;
}
// The brief's recommendations line when a reconsideration is in use.
export function reconsideredBriefText(map, node) {
  const adopted = adoptedReconsideration(map, node); if (!adopted) return null;
  const title = id => node.options?.find(option => option.id === id)?.title;
  const revised = title(adopted.result.recommendation.optionId), original = title(node.recommendation?.optionId);
  return `Reconsidered with your criteria: ${revised ?? 'no recommendation yet'}. Original: ${original ?? 'no recommendation yet'}. What changed: ${adopted.result.changed}`;
}
