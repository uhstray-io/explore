// @ts-nocheck
import { presentation, kindOf, branchComplete } from './graph.js';
import { readOnlyNote } from './history.js';
import { notesHtml } from './jot.js';
import { promptedByHtml } from './project-brief.js';
import { changeEditorHtml } from './change-answer.js';
import { whatIfItem, whatIfEditorHtml, scenarioHtml } from './alternatives.js';
import { reconsideredHtml } from './criteria.js';
import { pinsOf, pinnedAnswersHtml, pinMenuItem, pinnedLabel } from './pinned-answers.js';
import { doneWhenSection, doneWhenMenuItem, canExplore } from './done-when.js';
import { inspectorElsewhere } from './queued-elsewhere.js';
import { discussionHtml } from './discussions.js';
import { ideaEditorItems, editorShown, reviseEditorHtml, renameEditorHtml } from './idea-editors.js';
import { continueText } from './listening.js';
import { glyphs } from './glyphs.js';
import { limitationsHtml, optionLimitationNotes } from './limitations.js';
import { claimsHtml, basisHtml } from './claims.js';
import { hypothesisHtml, directionKindHtml } from './hypothesis.js';
import { impactHtml } from './impact.js';
import { goalSectionHtml, goalEditorHtml } from './guidance.js';
import { foldMenuItems } from './folds.js';
import { answerStates, answerStateLabels, isBlocking, isSavedForLater, effectiveAnswerState, certaintyText, answeredSince, importanceLabel } from './questions.js';
import {
  claimedWords, optionsHtml, questionMenuHtml, questionSequence, reviewQueue, reviewStepHtml, importanceHtml, nodeMenuHtml,
  earlierExplanationHtml, questionResearchHtml, connectionsHtml, linkEditorHtml, runNoteHtml,
} from './workspace-view.js';
import { nodeReference } from './addresses.js';
import { isInvestigationJob } from './jobs.js';
import { escapeHtml as esc, sourceLinkHtml, contextFoldHtml } from './html.js';

// The inspector's markup for one idea (UICODE-9, #214). Pure: everything it shows comes from `view`, which the
// inspector (detail-panel.js) builds from the app's state.
//   map, visibleMap        the open map, and the map as shown (a growth step or a saved version while History is open)
//   historyStep, example, versionPreview   what readOnlyNote() needs; historyStep !== null means read-only
//   shown                  which ideas the folds show (folds.js), for the idea's ⋯ menu
//   drafts, editors        the user's unsaved text, and which editors they opened or closed
//   pendingAnswers         answers being saved, shown as answered already
//   restartPreview, reviewing, whatIf, doneWhenEditing, showAllQuestions, linkFallbackFor, contributor, helpSeen
//   listening              whether an agent listens for this map
//   briefStatus            the project brief's state (project-brief-dialog.js), for "Prompted by"
//   branchRestoreHtml(id)  Restore this branch, while a saved version is previewed
export function detailHtml(n, view) {
  const historic = view.historyStep !== null;
  const completed = branchComplete(n), kind = kindOf(n);
  const pending = ['suggested', 'queued', 'running', 'awaiting-answer', 'interrupted'].includes(n.status);
  const job = view.visibleMap.jobs.filter(j => j.nodeId === n.id && isInvestigationJob(j)).at(-1), elsewhere = inspectorElsewhere(job); // SEC-5
  const nearby = view.visibleMap.nodes.filter(node => node.id === n.parentId || node.parentId === n.id);
  const prompted = q => promptedByHtml(q, { status: view.briefStatus });
  // Answered questions show how sure the answer is; open ones can wait; waiting ones collapse together.
  const answeredBy = q => {
    if (!q.answeredBy?.name) return '';
    const since = answeredSince(q);
    return `<small class="answered-by">Answered by ${esc(q.answeredBy.name)}`
      + `${since ? ` · ${esc(new Date(since).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))}` : ''}</small>`;
  };
  const certainty = q => {
    if (!q.answer) return '';
    if (q.supersededAt || historic) return `<small class="certainty-label">${esc(certaintyText(q))}</small>`;
    const current = effectiveAnswerState(q);
    const options = answerStates.map(value => `<option value="${value}"${value === current.state ? ' selected' : ''}>${answerStateLabels[value]}</option>`).join('');
    return `<label class="certainty"><span class="visually-hidden">How sure is this answer?</span>`
      + `<select data-certainty="${esc(q.id)}" data-node-id="${esc(n.id)}"${current.recorded ? '' : ' title="Certainty not recorded"'}>${options}</select></label>`;
  };
  // What the agent did or is doing about one question: explanations and research, never an answer.
  const agentWork = q => ({ question: q, jobs: view.visibleMap?.jobs || [], listening: view.listening, seen: view.helpSeen });
  // Options with a suggested answer can start the user's draft; nothing is saved until they press Save.
  const suggestions = q => {
    const drafts = (n.options || []).filter(option => option.suggestedAnswer);
    if (!drafts.length) return '';
    const buttons = drafts.map(option => `<button type="button" class="text-button" data-suggest-answer="${esc(option.id)}" data-question-id="${esc(q.id)}">${esc(option.title)}</button>`);
    return `<div class="suggested-answers"><span>Start from a suggested answer:</span>${buttons.join('')}</div>`;
  };
  const questionForm = (q, waiting) => `<form class="question-box" data-question="${esc(q.id)}" data-node-id="${esc(n.id)}">`
    + `<div class="question-label">${waiting ? 'Saved for later' : 'A question for you'}</div><p id="question-label-${esc(q.id)}">${esc(q.text)}</p>`
    + `${importanceHtml(q)}${prompted(q)}${questionMenuHtml(q, { nodeId: n.id, kind: waiting ? 'waiting' : 'open', lastBlocking: !waiting && blockingCount === 1 })}`
    + `${earlierExplanationHtml(agentWork(q))}${questionResearchHtml(agentWork(q))}`
    + `<textarea name="answer" aria-labelledby="question-label-${esc(q.id)}" placeholder="What do you think?" maxlength="12000" data-command="answer" data-command-label="Answer"`
    + ` data-node-id="${esc(n.id)}" data-question-id="${esc(q.id)}" data-draft="${esc(q.id)}" required>${esc(view.drafts[q.id] ?? '')}</textarea>`
    + `${suggestions(q)}<div class="question-actions"><button type="submit" class="primary">Save</button></div></form>`;
  // An answer being saved already counts as answered here, so the next question shows at once.
  const questions = view.pendingAnswers
    ? n.questions.map(q => (!q.answer && view.pendingAnswers[q.id] !== undefined ? { ...q, answer: view.pendingAnswers[q.id], answerState: 'tentative' } : q))
    : n.questions;
  const live = !completed && !historic, blockingCount = questions.filter(isBlocking).length, pins = pinsOf(view.map);
  const pinItems = q => [pinMenuItem({ nodeId: n.id, questionId: q.id, pins })];
  const changeEditor = q => changeEditorHtml(n, q, { completed, draft: view.drafts[`change-${q.id}`], restartPreview: view.restartPreview });
  // A question being regenerated shows where its replacement will appear; it never promises background work.
  const pendingBox = q => `<div class="question-box pending-question"><div class="question-label">Getting a new question…</div><p>${esc(q.text)}</p>`
    + `<p class="form-note">${view.listening ? 'Your agent is writing a better question.' : 'Queued for your agent.'}</p></div>`;
  const dismissed = questions.filter(q => q.dismissedAt && q.replacedBy !== 'pending');
  const canRestore = q => live && n.status === 'awaiting-answer' && !q.replacedBy;
  const importance = q => (importanceLabel(q.importance) ? `<small class="certainty-label">${importanceLabel(q.importance)}</small>` : '');
  const answered = q => {
    const earlier = (q.previousAnswers || []).map(p => `<small class="certainty-label">Earlier answer: ${esc(p.answer)}</small>`).join('');
    const own = `${q.supersededAt ? '<em>Answer from an earlier premise.</em><br>' : ''}${esc(q.answer)}${certainty(q)}${answeredBy(q)}`
      + `${pinnedLabel(pins, { nodeId: n.id, questionId: q.id })}${earlier}`;
    if (historic) return own;
    if (q.supersededAt) return own + questionMenuHtml(q, { nodeId: n.id, kind: 'superseded', items: pinItems(q) });
    return own + questionMenuHtml(q, { nodeId: n.id, kind: 'answered', completed, items: [...pinItems(q), ...whatIfItem(n, q, { completed })] })
      + (completed ? '' : questionResearchHtml(agentWork(q))) + changeEditor(q)
      + whatIfEditorHtml(n, q, { drafts: view.drafts, open: view.whatIf === q.id });
  };
  const unanswered = q => (q.supersededAt ? 'Superseded by a changed premise; no answer is needed.'
    : view.example ? 'Waiting for your answer. In your own map, you answer it here.'
      : historic ? 'Unanswered. Return to live to continue this question.'
        : q.deferredAt ? 'Saved for later. Add a new direction to explore it.'
          : 'Unanswered historical question. Add a new direction to investigate it.');
  const record = q => `<div class="answer"${q.answer ? ` data-answer-for="${esc(q.id)}" tabindex="-1"` : ''}><strong>${esc(q.text)}</strong>`
    + `${importance(q)}${prompted(q)}${q.answer ? answered(q) : unanswered(q)}</div>`;
  const waiting = live ? questions.filter(isSavedForLater) : [];
  const listHtml = questions.filter(q => !waiting.includes(q) && !dismissed.includes(q))
    .map(q => (live && q.replacedBy === 'pending' && !q.supersededAt ? pendingBox(q) : live && isBlocking(q) ? questionForm(q, false) : record(q))).join('');
  // One question at a time: a counter, the current question, earlier answers collapsed, and Show all.
  const sequence = live ? questionSequence({ questions }) : null;
  const oneAtATime = sequence?.current && sequence.total > 1 && !view.showAllQuestions;
  const yours = questions.filter(q => q.answer && !q.supersededAt);
  const dismissedHtml = q => `<div class="answer"><strong>${esc(q.text)}</strong>`
    + `${q.ratingReason ? `<small class="certainty-label">${esc(q.ratingReason)}</small>` : ''}`
    + `${q.replacedBy ? '<small class="certainty-label">Replaced by a new question.</small>' : ''}`
    + `${canRestore(q) ? `<button type="button" class="text-button" data-q-restore data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Bring back</button>` : ''}</div>`;
  const questionHtml = (oneAtATime
    ? questions.filter(q => q.supersededAt).map(record).join('')
      + (yours.length ? `<details class="saved-for-later your-answers" data-editor="your-answers"><summary>Your answers (${yours.length})</summary>${yours.map(record).join('')}</details>` : '')
      + `<p class="question-counter" aria-live="polite">Question ${sequence.index} of ${sequence.total}</p>${questionForm(sequence.current, false)}`
      + questions.filter(q => q.replacedBy === 'pending' && !q.supersededAt).map(pendingBox).join('')
      + '<button type="button" class="text-button show-questions" data-show-all-questions>Show all</button>'
    : listHtml
      + (sequence?.current && sequence.total > 1 ? '<button type="button" class="text-button show-questions" data-show-one-question>Show one at a time</button>' : '')
      + (sequence && !sequence.current && sequence.total > 1 && ['queued', 'running'].includes(n.status)
        ? `<p class="state-note">That’s all for now. ${continueText(n.status === 'running' || view.listening)}</p>` : ''))
    + (waiting.length ? `<details class="saved-for-later" data-editor="saved-for-later"><summary>Saved for later (${waiting.length})</summary>${waiting.map(q => questionForm(q, true)).join('')}</details>` : '')
    + (dismissed.length ? `<details class="saved-for-later dismissed-questions" data-editor="dismissed-questions"><summary>Dismissed (${dismissed.length})</summary>${dismissed.map(dismissedHtml).join('')}</details>` : '');
  // Reviewing flagged findings: one step at a time, at the top of the inspector.
  let reviewHtml = '';
  if (view.reviewing && !historic) {
    const queue = reviewQueue(view.map), index = queue.indexOf(n.id);
    // A resolved finding re-renders before the walk-through moves on; leaving is up to Done or an empty queue.
    if (index >= 0) reviewHtml = reviewStepHtml({ map: view.map, nodeId: n.id, index, total: queue.length });
  }
  // Three bands (UX-9): Read (what the agent found), Act (what the user can do now) and Context (where the idea sits).
  // Sections with nothing to say are left out, so the findings come first.
  const sources = n.sources.length
    ? `<h3 class="section-label">Sources & evidence</h3>${n.sources.map(s => sourceLinkHtml(s.url, `${esc(s.title)} <span aria-hidden="true">↗</span><small>${esc(s.note)}</small>`, { className: 'evidence-link' })).join('')}`
    : '';
  const read = `<p class="detail-summary">${esc(n.summary)}</p>${scenarioHtml(view.visibleMap, n, { live: !historic })}${basisHtml(n)}`
    + `${n.acceptedBy?.name ? `<p class="accepted-by">Accepted by ${esc(n.acceptedBy.name)}</p>` : ''}
    ${n.body && n.body !== n.summary ? `<h3 class="section-label">${n.status === 'suggested' ? 'What to explore' : 'Notes & findings'}</h3><div class="prose">${prose(n.body)}</div>` : ''}
    ${job?.stale && job.result ? `<h3 class="section-label">Result from the earlier premise</h3><div class="prose">${prose(job.result.body)}</div>` : ''}
    ${claimsHtml(n)}${sources}
    ${optionsHtml(n, option => optionLimitationNotes(n, option), reconsideredHtml(view.visibleMap, n))}${limitationsHtml(n, { live: !historic, map: view.visibleMap })}
    ${hypothesisHtml(n)}${notesHtml(n)}${n.id === view.map?.rootId ? goalSectionHtml(view.visibleMap) : ''}`;
  const actions = `${historic ? `<p class="state-note history-detail-note">${esc(readOnlyNote(view))}</p>` : ''}
    ${view.versionPreview && n.id !== view.versionPreview.map.rootId ? view.branchRestoreHtml(n.id) : ''}
    ${n.stale ? `<p class="state-note warning">An earlier premise changed. These findings need another look before you rely on them.${!historic && !reviewHtml ? ` <button type="button" class="text-button" data-review-start="${esc(n.id)}">Review this</button>` : ''}</p>` : ''}
    ${completed && !historic ? '<p class="state-note">This branch is complete. Add a new direction to keep exploring; these findings stay here.</p>' : ''}
    ${n.status === 'suggested' && !historic ? '<p class="state-note">A suggested idea. Nothing runs until you choose to explore it.</p>' : ''}
    ${n.status === 'queued' && !historic ? `<p class="state-note">${elsewhere.note ?? (view.listening ? 'Your agent will pick up this branch next.' : 'Saved in the queue. Connect your agent to start exploring it.')}</p>` : ''}
    ${n.status === 'running' && !historic ? `<p class="state-note">Your agent is exploring this direction. New questions and findings will appear here. ${claimedWords(job)}</p>` : ''}
    ${job?.error ? `<p class="state-note warning">${esc(job.error)}</p>` : ''}
    ${!historic ? detailActionsHtml(n, { completed, elsewhere }) : ''}
    ${doneWhenSection(n, { completed, live: !historic, editing: view.doneWhenEditing === n.id, drafts: view.drafts })}
    ${pinnedAnswersHtml(view.visibleMap, pins, { selectedId: n.id, open: questions.some(isBlocking), live: !historic })}
    ${questionHtml}
    ${!historic ? `${suggestEditorHtml(n, view.drafts)}
    ${reviseEditorHtml(n, { completed, drafts: view.drafts, shown: editorShown(view.editors, n.id, 'revise') })}` : ''}
    ${!historic && n.id === view.map?.rootId ? goalEditorHtml(view.map, { drafts: view.drafts }) : ''}`;
  // Nearby ideas and Impact are folded (#237), so the inspector stays close to the panel's height; `view.openFolds`
  // holds the folds this browser keeps open.
  const openFolds = view.openFolds ?? {};
  const nearbyHtml = nearby.length
    ? contextFoldHtml('nearby', 'Nearby ideas', nearby.slice(0, 12).map(node => `<button class="relationship" data-select="${esc(node.id)}">${node.id === n.parentId ? 'Back to parent' : esc(presentation(node).label)}<strong>${esc(node.title)}</strong></button>`).join('')
      + `${nearby.length > 12 ? '<p class="form-note">More directions are available through Find an idea.</p>' : ''}`, { open: openFolds.nearby === true, after: ` <span class="fold-count">(${nearby.length})</span>` })
    : '';
  const context = `${nearbyHtml}
    ${connectionsHtml(n, view.visibleMap, { live: !historic })}${!historic ? linkEditorHtml(n, view.visibleMap, { drafts: view.drafts, shown: view.editors[`${n.id}:link`] === true }) : ''}
    ${!historic ? impactHtml(view.visibleMap, n, { open: openFolds.impact === true }) : ''}
    ${discussionHtml(view.visibleMap, n, { live: !historic, drafts: view.drafts, starting: editorShown(view.editors, n.id, 'discussion'), me: view.contributor })}`;
  const menu = nodeMenuHtml(n, { live: !historic, items: [doneWhenMenuItem(n, { completed, live: !historic }), ...ideaEditorItems(n, { live: !historic, completed }), foldMenuItems(n, { map: view.visibleMap, view: view.shown, live: !historic })] });
  const kindHtml = `<div class="detail-kind"><span class="kind-tag"><b aria-hidden="true">${glyphs[kind]}</b>${kind.charAt(0).toUpperCase() + kind.slice(1)}</span>`
    + `<span class="status-label ${pending ? 'pending' : ''}">${esc(presentation(n).label)}</span>${menu}</div>`;
  const fallback = view.linkFallbackFor === n.id && view.map
    ? `<div class="copy-fallback"><label for="link-fallback">Copy this link</label><input id="link-fallback" readonly value="${esc(nodeReference(view.map.id, n))}"></div>` : '';
  return `${reviewHtml}${kindHtml}${fallback}<h2>${esc(n.title)}</h2>${renameEditorHtml(n, { drafts: view.drafts, shown: !historic && editorShown(view.editors, n.id, 'rename') })}${read}
    ${actions}
    ${context}
    ${runNoteHtml(job, view.visibleMap)}`;
}

// What an empty inspector says: nothing chosen, or nothing chosen that this growth step shows.
export function emptyDetailHtml(historic) {
  return `<div class="detail-empty"><span>◇</span>${historic ? 'Select an idea visible at this growth step to read today’s findings.' : 'Select an idea to look closer.'}</div>`;
}

// Explore, Stop, Accept and Branch brief, on a live idea.
function detailActionsHtml(n, { completed, elsewhere }) {
  const id = esc(n.id);
  const explore = canExplore(n, completed)
    ? `<button class="primary" data-explore="${id}" data-command="explore" data-node-id="${id}">${n.status === 'suggested' ? 'Explore this branch' : 'Retry exploration'}</button>` : '';
  const cancel = !completed && ['queued', 'running'].includes(n.status)
    ? `<button class="secondary" data-cancel="${id}" data-command="cancel" data-node-id="${id}">Stop exploration</button>` : '';
  const accept = n.status === 'explored' && n.reviewState !== 'accepted' && !n.stale
    ? `<button class="secondary" data-accept="${id}" data-command="accept" data-node-id="${id}">Accept finding</button>` : '';
  return `<div class="detail-actions">${elsewhere.action}${explore}${cancel}${accept}`
    + `<button class="secondary" data-branch-brief="${id}" data-command="branch-brief" data-node-id="${id}">Branch brief</button></div>`;
}

// Add a direction: a suggested idea under this one, never started until the user explores it.
function suggestEditorHtml(n, drafts) {
  const id = esc(n.id);
  return `<details data-editor="suggest"><summary data-command="add-direction" data-command-editor="suggest" data-node-id="${id}">Add a direction</summary>`
    + `<form id="suggest-form" data-node-id="${id}"><label for="branch-title">What's worth exploring?</label>`
    + `<input id="branch-title" name="title" maxlength="100" data-draft="${id}-title" value="${esc(drafts[`${n.id}-title`] ?? '')}" required>`
    + `<label for="branch-body">A little context</label>`
    + `<textarea id="branch-body" name="body" rows="3" maxlength="4000" data-draft="${id}-branch">${esc(drafts[`${n.id}-branch`] ?? '')}</textarea>`
    + `${directionKindHtml(n.id, { drafts })}<button type="submit" class="secondary">Add suggested idea</button></form></details>`;
}

// The agent's notes: blank-line paragraphs, `#` headings and `-` lists, escaped.
export function prose(value) {
  return String(value || '').split(/\n\s*\n/).map(block => {
    if (/^#{1,4} /.test(block)) return `<h3>${esc(block.replace(/^#{1,4} /, ''))}</h3>`;
    if (/^[-*] /.test(block)) return `<ul>${block.split('\n').map(line => `<li>${esc(line.replace(/^[-*] /, ''))}</li>`).join('')}</ul>`;
    return `<p>${esc(block)}</p>`;
  }).join('');
}
