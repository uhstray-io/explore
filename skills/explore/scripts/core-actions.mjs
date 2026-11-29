// @ts-nocheck
// The core map actions (CORE-6, #197): activating a branch, answering, accepting and revising findings, stopping work,
// restoring a version and the rest the Store once handled in its own switch. They are registry actions like every
// feature's (job-types.mjs), so no feature can replace one: createRegistry refuses a second definition of any name.
// `saves: false` marks an action that changes no map content, so the Store does not save the map after it.
import { applyDoneWhen } from './done-when.mjs';
import { restorableHash, restorableContent } from './versions.mjs';
import { answerStates, isOpen, canContinue, hasCurrentAnswer, answeredSince, laterQuestions, replaceAnswer, answerRefusal, answerMax } from '../assets/questions.js';
import { addDirection, placeDirection } from './directions.mjs';
import { isCompleted, hasFindings, currentRun } from './completion.mjs';
import { hypothesisOf } from '../assets/hypothesis.js';
import { goalOf } from '../assets/guidance.js';
import { now } from './fields.mjs';
import { Problem, need } from './problem.mjs';
import { isOpenJob, readProblem } from './map-validation.mjs';
import { isInvestigation, jobTypeOf, text, event, flagForReview, flagAffected, invalidatePremises, resetFindings, node as newIdea } from './map-rules.mjs';

// An idea's question by ID, or a 404.
function questionOf(node, questionId) {
  const q = node.questions.find(q => q.id === questionId);
  need(q, 'Question not found.', 404);
  return q;
}
// Reaffirm or clear a finding flagged for review.
function resolveFinding({ map, node: n, input, actor }) {
  need(n.stale, 'Only a finding flagged for review can be resolved.', 409);
  n.stale = false; delete n.reviewCauses; delete n.earlierCauses;
  if (input.type === 'reaffirm') n.reaffirmedAt = now();
  else Object.assign(n, { reviewState: 'cleared', clearedAt: now() });
  if (actor?.name) n.resolvedBy = { name: actor.name };
  event(map, input.type === 'reaffirm' ? 'reaffirmed' : 'cleared', n.id);
}
// Naming a version changes only that version's file, so the map is not saved again.
const nameVersion = ({ map, input, store }) => store.withMapLock(map.id, () => store.versions.name(map.id, input.version, input.type === 'name-version' ? input.name : null));

export const coreActions = {
  // Run here (SEC-5): the user chooses to run work queued in another copy. Only this copy's ledger changes, so
  // the map is not saved; a later pull that changes the job makes it work from another copy again.
  'run-here': { target: 'map', saves: false, apply: async ({ map, input, store }) => {
    const job = map.jobs.find(j => j.id === input.jobId);
    need(job, 'Job not found.', 404);
    need(job.status === 'queued', 'Only queued work can be run here.', 409);
    need(store.jobType(jobTypeOf(job)), 'This version of Explore does not know this kind of work. Update Explore to run it.', 409);
    if (!store.queued.has(map.id, job)) await store.queued.runHere(map.id, job);
  } },
  'name-version': { target: 'map', saves: false, apply: nameVersion },
  'unname-version': { target: 'map', saves: false, apply: nameVersion },
  'restore-version': { target: 'map', apply: async ({ map, input, store }) => {
    // A restore never starts research. Queued work is cancelled with today's jobs, and work that was
    // active in that version comes back interrupted. Only work already running has to finish first.
    need(!map.jobs.some(job => job.status === 'running'), 'Wait until running work finishes, or stop it, before restoring a version.', 409);
    const { map: snapshot } = await store.versions.get(map.id, input.version);
    need(!readProblem(snapshot, map.id), 'This version is damaged and cannot be restored. Choose another version.', 409);
    need(restorableHash(snapshot) !== restorableHash(map), 'The map already matches this version.', 409);
    const positions = map.view?.positions || {};
    const goalBefore = JSON.stringify(goalOf(map, Infinity));
    Object.assign(map, restorableContent(snapshot));
    if (JSON.stringify(goalOf(map, Infinity)) !== goalBefore) map.guidanceUpdatedAt = now();
    store.deactivateOpenWork(map, { at: now(), error: 'Interrupted by restoring an earlier version. Retry to continue.' });
    // Today's layout wins for ideas that still exist; the event log and growth history only grow.
    map.view = { ...map.view, positions: Object.fromEntries(map.nodes.map(node => [node.id, positions[node.id] ?? snapshot.view?.positions?.[node.id]]).filter(([, point]) => point)) };
    event(map, input.undo ? 'change-undone' : 'version-restored', null, input.version);
  } },
  'cancel-job': { target: 'map', apply: ({ map, input, store }) => {
    const job = map.jobs.find(j => j.id === input.jobId);
    need(job, 'Job not found.', 404);
    need(!isInvestigation(job), 'Use Stop exploration to stop a branch investigation.', 409);
    need(isOpenJob(job), 'Only queued or running work can be stopped.', 409);
    job.status = 'cancelled'; job.finishedAt = now();
    store.jobType(job.type)?.release?.({ map, job });
    event(map, 'job-cancelled', job.nodeId, job.type);
  } },
  activate: { target: 'node', apply: ({ map, node: n, input, store }) => {
    need(canContinue(n), 'Answer the pending questions before continuing.');
    if (input.doneWhen !== undefined) applyDoneWhen(map, n, input.doneWhen);
    store.enqueue(map, n, 'User activated this branch. Explore only this direction.');
  } },
  answer: { target: 'node', apply: ({ map, node: n, input, store, actor }) => {
    const q = n.questions.find(q => q.id === input.questionId);
    const refusal = answerRefusal({ completed: isCompleted(map, n), question: q ?? null }); // Shared with an answers file's preview (K11).
    if (refusal) throw new Problem(refusal.message, refusal.status, refusal.code);
    const answerState = input.answerState ?? 'tentative';
    need(answerStates.includes(answerState), 'Choose Tentative, Decided or Assumption.');
    q.answer = text(input.answer, 'Answer', answerMax); q.answerState = answerState; q.answeredAt = now(); delete q.deferredAt; n.contentRevision++;
    if (actor?.name) q.answeredBy = { name: actor.name };
    event(map, 'answered', n.id, q.id);
    if (canContinue(n)) store.enqueue(map, n, 'User answered the branch questions. Continue this investigation.');
  } },
  'change-answer': { target: 'node', apply: ({ map, node: n, input, store, actor }) => {
    need(!isCompleted(map, n), 'This branch is finished, so its answers stay as they are. Try a different answer beside the original instead.', 409);
    const q = n.questions.find(q => q.id === input.questionId);
    need(q && hasCurrentAnswer(q), 'Only a saved, current answer can be changed.', 409);
    const answer = text(input.answer, 'Answer', 12000);
    if (input.answerState !== undefined) need(answerStates.includes(input.answerState), 'Choose Tentative, Decided or Assumption.');
    const answerState = input.answerState ?? q.answerState;
    need(answer !== q.answer || answerState !== q.answerState, 'Nothing changed in this answer.');
    const at = now(), since = answeredSince(q), later = laterQuestions(map, n, q);
    replaceAnswer(q, { answer, answerState, actor, at, mark: input.rerun === false ? { wordingFix: true } : {} });
    if (input.rerun === false) { event(map, 'answer-reworded', n.id, q.id); return; } // A wording fix flags, replaces and queues nothing.
    n.contentRevision++; // Work running on this branch, below it or depending on it now delivers a stale result.
    // Findings that relied on the old answer need another look; their questions stay.
    if (hasFindings(map, n) && (!since || map.jobs.some(j => currentRun(n, j) && j.startedAt > since))) flagForReview(n, { sourceId: n.id, kind: 'answer-changed' });
    flagAffected(map, n.id, 'answer-changed');
    // Open follow-ups asked after the old answer no longer fit it; answered ones keep their answers.
    for (const other of later) if (isOpen(other)) other.supersededAt = at;
    event(map, 'answer-changed', n.id, q.id);
    if (canContinue(n)) store.enqueue(map, n, `The user changed their answer to '${q.text.slice(0, 120)}'. Continue from the new answer and ask new follow-ups only where still needed.`);
  } },
  reaffirm: { target: 'node', apply: resolveFinding },
  'clear-finding': { target: 'node', apply: resolveFinding },
  // How sure an answer is: an annotation, so it never re-runs research, flags findings or changes content.
  'set-answer-state': { target: 'node', apply: ({ map, node: n, input }) => {
    const q = questionOf(n, input.questionId);
    need(q.answer && !q.supersededAt, 'Only a saved, current answer has a certainty.', 409);
    need(answerStates.includes(input.answerState), 'Choose Tentative, Decided or Assumption.');
    q.answerState = input.answerState;
    event(map, 'answer-state-set', n.id, q.id);
  } },
  // Answer later: the question stays open and answerable but no longer pauses the branch.
  'answer-later': { target: 'node', apply: ({ map, node: n, input, store }) => {
    need(!isCompleted(map, n), 'This branch is complete. Add a new direction instead.', 409);
    const q = questionOf(n, input.questionId);
    need(isOpen(q), 'Only an open question can be saved for later.', 409);
    q.deferredAt = now();
    event(map, 'answer-deferred', n.id, q.id);
    if (canContinue(n)) store.enqueue(map, n, 'The user set the remaining questions aside for later. Continue without them and do not ask them again.');
  } },
  // A direction, or a hypothesis (K13) whose context is the claim, with how to test it.
  suggest: { target: 'node', apply: ({ map, node: n, input }) => {
    addDirection(map, n,
      { title: text(input.title, 'Title', 100), body: text(input.body, 'Direction', 4000), kind: input.kind, test: input.test },
      { detail: 'User added a direction; not yet activated.' });
  } },
  cancel: { target: 'node', apply: ({ map, node: n }) => {
    need(!isCompleted(map, n), 'This branch is complete and cannot be restarted.', 409);
    need(['queued', 'running'].includes(n.status), 'Only queued or running work can be stopped.', 409);
    for (const j of map.jobs.filter(j => j.nodeId === n.id && isInvestigation(j) && isOpenJob(j))) { j.status = 'cancelled'; j.finishedAt = now(); }
    n.status = 'interrupted'; event(map, 'cancelled', n.id);
  } },
  accept: { target: 'node', apply: ({ map, node: n, actor }) => {
    need(n.status === 'explored' && !n.stale, 'Only current findings can be accepted.');
    n.reviewState = 'accepted'; n.acceptedAt = now(); n.acceptedBy = actor?.name ? { name: actor.name } : 'user'; n.contentRevision++;
    event(map, 'accepted', n.id);
  } },
  revise: { target: 'node', apply: ({ map, node: n, input }) => {
    need(!isCompleted(map, n), 'Keep the completed finding. Use fork-revision to explore a changed premise.', 409);
    const revised = text(input.body, 'Revised idea', 16000);
    event(map, 'previous-premise', n.id, n.prompt || n.body);
    invalidatePremises(map, n.id);
    resetFindings(n, revised);
    event(map, 'revised', n.id, 'Dependent conclusions need review.');
  } },
  'fork-revision': { target: 'node', apply: ({ map, node: n, input, store, actor }) => {
    // A different answer is a sibling (fork-alternative, #353); maps from before keep their revisesAnswer children.
    need(input.questionId === undefined, 'Use fork-alternative to try a different answer.');
    need(isCompleted(map, n), 'Revise unfinished work directly; only completed branches need a new investigation.', 409);
    const revised = text(input.body, 'Changed premise', 16000);
    const child = newIdea(input.title ? text(input.title, 'Title', 100) : `Changed premise: ${n.title}`.slice(0, 100), revised,
      hypothesisOf(n) ? 'hypothesis' : 'research', n.id, { test: hypothesisOf(n)?.test ?? '' });
    child.revises = n.id;
    invalidatePremises(map, n.id, 'premise-forked');
    placeDirection(map, n, child, { event: 'revision-suggested', detail: `Changed premise for ${n.id}; original findings preserved.` });
    if (input.resolveReview === true) {
      Object.assign(n, { stale: false, reviewState: 'cleared', clearedAt: now(), replacedBy: child.id }, actor?.name ? { resolvedBy: { name: actor.name } } : {});
      delete n.reviewCauses; delete n.earlierCauses;
    }
    // The user choosing to explore it is the go-ahead (decision 6b); agents never set start.
    if (input.start === true) store.enqueue(map, child, 'The user explored a changed premise. Explore only this direction.');
  } },
  position: { target: 'node', apply: ({ map, node: n, input }) => {
    need(Number.isFinite(input.x) && Number.isFinite(input.y) && Math.abs(input.x) < 100000 && Math.abs(input.y) < 100000, 'Invalid position.');
    map.view.positions[n.id] = { x: input.x, y: input.y };
  } },
  // Rename in place (#164, owner decision): only a suggested idea nobody has explored. An explored idea keeps its title;
  // a changed meaning is Explore a changed premise. The event makes it a version, so History and Undo cover it.
  rename: { target: 'node', apply: ({ map, node: n, input }) => {
    need(n.status === 'suggested' && !hasFindings(map, n), 'Only a suggested idea nobody has explored can be renamed. To change what an explored idea means, explore a changed premise.', 409);
    const title = text(input.title, 'Title', 100);
    need(title !== n.title, 'The title is unchanged.');
    n.title = title; event(map, 'renamed', n.id);
  } },
  // Reset layout (#164, owner decision): forget every saved position, so the automatic layout applies for everyone who
  // pulls. Like moving an idea it records no version; a later restore fills in a version's positions for ideas left
  // without one (restore-version above).
  'reset-layout': { target: 'map', apply: ({ map }) => {
    need(Object.keys(map.view?.positions ?? {}).length > 0, 'No idea has been moved, so the layout is already automatic.', 409);
    map.view = { ...map.view, positions: {} };
  } },
};
