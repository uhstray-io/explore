// @ts-nocheck
import { escapeHtml as esc } from './html.js';

// The answers a review or a write-up can read, and how its items cite them (F1, F4).
// Saved, current answers grouped by idea, root first, for choosing what a map review reads; with `findings`, an
// explored idea's findings can be chosen too (F5).
export function answerChoices(map, { findings = false } = {}) {
  const children = new Map(map.nodes.map(node => [node.id, []]));
  for (const node of map.nodes) children.get(node.parentId)?.push(node);
  const ordered = [], seen = new Set(), queue = map.nodes.filter(node => node.id === map.rootId);
  while (queue.length) { const node = queue.shift(); if (seen.has(node.id)) continue; seen.add(node.id); ordered.push(node); queue.push(...children.get(node.id)); }
  return [...ordered, ...map.nodes.filter(node => !seen.has(node.id))]
    .map(node => ({ nodeId: node.id, title: node.title, ...(findings ? { findings: node.status === 'explored' } : {}), answers: node.questions.filter(q => q.answer && !q.supersededAt).map(q => ({ questionId: q.id, question: q.text })) }))
    .filter(group => group.answers.length || group.findings);
}
// The choices as checkboxes, one fieldset per idea: each carries data-<prefix>-node and, for an answer,
// data-<prefix>-question, ticked when `chosen` holds it. Shared by every map review that reads chosen records.
export function answerChooserHtml(map, { prefix, chosen = [], findings = false } = {}) {
  const isChosen = (nodeId, questionId) => chosen.some(record => record.nodeId === nodeId && (record.questionId ?? null) === (questionId ?? null));
  const box = (nodeId, questionId, label) => `<label class="tools-choice"><input type="checkbox" data-${prefix}-node="${esc(nodeId)}"${questionId ? ` data-${prefix}-question="${esc(questionId)}"` : ''}${isChosen(nodeId, questionId) ? ' checked' : ''}> ${esc(label)}</label>`;
  return answerChoices(map, { findings }).map(group => `<fieldset class="tools-group"><legend>${esc(group.title)}</legend>${group.findings ? box(group.nodeId, null, 'Its findings') : ''}${
    group.answers.map(answer => box(group.nodeId, answer.questionId, answer.question)).join('')}</fieldset>`).join('');
}
// What a review point cites, as a label: its idea, then the question.
export function answerRefLabel(map, ref) {
  const node = map.nodes.find(n => n.id === ref.nodeId), question = node?.questions.find(q => q.id === ref.questionId);
  return `${node?.title ?? 'A removed idea'}${question ? ` · ${question.text}` : ''}`;
}
// One point of an answer review (Review my answers, through either lens): its kind in `words`, the explanation, what would
// settle it, the answers it rests on (each selects its idea), then `extra` (such as sources), and Keep or Dismiss while
// unreviewed and `live`. `kept` is the markup for a kept point, if the review offers more there.
export function reviewItemHtml(map, item, { proposalId, words, live = true, extra = '', kept = '' } = {}) {
  const refs = item.refs.map(ref => `<button type="button" class="text-button" data-select="${esc(ref.nodeId)}">${esc(answerRefLabel(map, ref))}</button>`).join('');
  const decision = !live ? '' : item.review === 'unreviewed'
    ? `<div class="review-actions"><button type="button" class="secondary" data-review-item="${esc(item.id)}" data-proposal="${esc(proposalId)}" data-decision="accepted">Keep</button>`
      + `<button type="button" class="text-button" data-review-item="${esc(item.id)}" data-proposal="${esc(proposalId)}" data-decision="dismissed">Dismiss</button></div>`
    : `<p class="review-decision">${item.review === 'accepted' ? `Kept.${kept ? ` ${kept}` : ''}` : 'Dismissed.'}</p>`;
  return `<article class="review-item"><strong>${esc(words[item.category] || item.category)}</strong><p>${esc(item.explanation)}</p><p><strong>What would settle it:</strong> ${esc(item.resolution)}</p><div class="review-refs">${refs}</div>${extra}${decision}</article>`;
}

export const reviewWords = { 'possible-tension': 'Possible tension', 'unresolved-choice': 'Unresolved choice', 'untested-assumption': 'Untested assumption' };
