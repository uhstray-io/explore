// @ts-check
// The symbol for each kind of idea, on the canvas, in the inspector and in the outline (UX-27). A kind's symbol never
// reuses a status badge's mark: ✓ means accepted and ! means "needs another look", so a decision is ◆, not ✓. The
// question kind and the "needs your answer" badge share ?, since both say the same thing: a question.
export const glyphs = { idea: '✳', research: '◇', question: '?', decision: '◆', risk: '△', hypothesis: '◐', unknown: '✳' };
// The marks the canvas puts in a node's corner: flagged findings, a question waiting for an answer, an accepted finding.
export const badges = { stale: '!', answer: '?', accepted: '✓' };
