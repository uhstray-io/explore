// Challenge decisions (F2), the "Argue against them" lens of Review my answers: the agent argues in good faith against
// saved answers, returning hypotheses to consider: hidden assumptions, counter-arguments, overlooked alternatives and
// evidence gaps. The user keeps or dismisses each; answers never change. Shared by the Store and the app.
import { answerChoices, reviewWords } from './workspace-view.js';

export const CHALLENGE = 'challenge';
export const maxChallenged = 40;
export const challengeWords = { assumption: 'Hidden assumption', counterargument: 'Counter-argument', alternative: 'Overlooked alternative', 'evidence-gap': 'Evidence gap' };
export const challengeCategories = Object.keys(challengeWords);
// Every answer review's category labels, for either lens (a check's and a challenge's categories never overlap).
export const answerReviewWords = { ...reviewWords, ...challengeWords };
const clip = (value, limit) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; };

// What a kept review point prefills in Add a direction, on the first idea it cites that still exists: a short title and
// the point with what would settle it. Null when every idea it cites is gone. Submitting is the user's choice.
export function directionFrom(map, item) {
  const ref = item.refs.find(entry => map.nodes.some(node => node.id === entry.nodeId));
  return ref ? { nodeId: ref.nodeId, title: clip(`${answerReviewWords[item.category] ?? item.category}: ${item.explanation}`, 100), body: `${item.explanation}\n\nWhat would settle it: ${item.resolution}` } : null;
}
// The answers a review can be asked about, offered now: a choice is pruned to these when the map changes.
export const offeredAnswers = map => answerChoices(map).flatMap(group => group.answers.map(answer => ({ nodeId: group.nodeId, questionId: answer.questionId })));
