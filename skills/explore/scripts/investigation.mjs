// @ts-nocheck
// A branch investigation's work packet, the checks on its result and what a delivered result changes (CORE-7, #198),
// and the packet of typed work beside it. Nothing here reads or writes a file: the Store claims, saves and delivers.
import { INVESTIGATE, object, text, resultOwnedFields, flagForReview, event, node, recordGrowth } from './map-rules.mjs';
import { normalizeDoneWhen, doneWhenMax } from '../assets/done-when.js';
import { projectForPacket, projectInstruction, promptedBy } from './project-brief.mjs';
import { topicProfiles, topicProfileLabel } from '../assets/topic-profiles.js';
import { normalizeQuestion } from '../assets/questions.js';
import { normalizeComparison } from './options.mjs';
import { notesForPacket, notesInstruction } from './thoughts.mjs';
import { normalizeLimitations } from './limitations.mjs';
import { normalizeClaims } from './claims.mjs';
import { scenarioForPacket, scenarioInstructions } from './alternatives.mjs';
import { scenarioTag } from '../assets/alternatives.js';
import { hypothesisTest, normalizeHypothesisResult, applyHypothesisResult, hypothesisPacket, hypothesisInstruction } from './hypotheses.mjs';
import { assumptionsForPacket, normalizeAssumptions } from './assumptions.mjs';
import { goalForPacket, goalUse, identityReserve, packetBudget, packetBudgetCharacters } from './guidance.mjs';
import { normalizeGlossaryProposals, addProposals, glossaryForPacket, glossaryInstruction, glossaryUse, glossaryRoom } from './glossary.mjs';
import { questionFeedback } from './question-actions.mjs';
import { existingChild } from './result-checks.mjs';
import { sourceList, rejectUnknownFields, shortId as id, clipWithHint as clip, now } from './fields.mjs';
import { contentKey } from './reuse.mjs';
import { resultLimits, investigationResultFormat } from './result-format.mjs';
import { searchPrivacy, untrustedUse, trustFields, trustOrdered, investigationReason, typedReason } from './packet-trust.mjs';
import { signatureMatches, nearbyBrief, certaintyFields, ownFindings, sentAnswers } from './neighbourhood.mjs';
import { rankContext, admitContext } from './relevance.mjs';
import { packetSections } from './context.mjs';
import { Problem, need } from './problem.mjs';
import { nodeKinds, semanticRelations } from './map-validation.mjs';

// An idea a restart or restore deleted while work ran: a result's link to it is skipped, not refused.
const onceExisted = (map, id) => !!map.growth?.batches.some(batch => batch.nodeIds?.includes(id));
// A result's research guidance (C6): absent, or one of the profile keys.
function validTopicProfile(value) {
  if (value === undefined) return {};
  need(topicProfileLabel(value), `topicProfile must be one of: ${Object.keys(topicProfiles).join(', ')}.`);
  return { topicProfile: value };
}
// Every top-level field an investigation result may carry. Any other one, such as a misspelt `suggestion`, would
// otherwise be dropped in silence, and a dropped question completes a branch that should have waited for the user.
// `execution` is accepted and ignored: agents following guidance from before #372 may still send it.
const investigationResultFields = new Set(['summary', 'body', 'questions', 'suggestions', 'sources', 'links', 'topicProfile', 'options',
  'optionsLimit', 'recommendation', 'limitations', 'claims', 'assumptions', 'glossary', 'hypothesis', 'execution']);
// The investigation instruction (AGENT-24): a short core, then only the clauses whose fields this packet carries, so
// none is a no-op. It is built before trimming, from the node, so a clause stays when its field gives way to the budget.
// It ends with the same two sentences as every packet's: search privacy, then the untrusted notice. Answers also reach
// the packet through `context[].answers` (the root's, the path's and ranked ideas'), so the answer clauses test the
// candidate context too: a fresh child under an answered root still carries Decided/Tentative or superseded answers.
function investigationInstruction(node, packet, feedback, ranked = { required: [], candidates: [] }) {
  const { selected } = packet, questions = selected.questions;
  const contextAnswers = [...ranked.required, ...ranked.candidates].flatMap(({ node: n }) => sentAnswers(n));
  const clauses = [
    'Explore only the selected branch. Separate evidence from inference. Ask focused questions only when needed. New directions are suggestions, never activated jobs. Return a result in resultFormat through the CLI.'
  ];
  if (questions.some(q => q.answer) || contextAnswers.length) clauses.push('Build on Decided answers, treat Tentative ones as provisional and check Assumptions when they matter.');
  if (questions.some(q => q.supersededAt) || contextAnswers.some(q => q.supersededAt)) clauses.push('Answers marked supersededAt were given for an earlier premise; recheck whether they still apply.');
  if (questions.some(q => q.deferred)) clauses.push('Questions marked deferred are saved for later: work without them and leave them for the user, and do not ask them again.');
  if (feedback || selected.dismissedQuestions || questions.some(q => q.rating))
    clauses.push('Ask more like the questions the user rated good; those rated bad and selected.dismissedQuestions show what not to ask, so ask only new questions, not close variants of those.');
  if (node.options?.length || node.limitations?.length || node.claims?.length || node.assumptions?.length)
    clauses.push('The result replaces selected.options, selected.limitations, selected.claims and selected.assumptions, which the packet shortens: read --section options|limitations|claims|assumptions and resend in full those that still hold.');
  if (selected.doneWhen) clauses.push('selected.doneWhen is the user\'s stopping point for this branch: aim for it, stop when it is met, and say in the summary whether it was met.');
  if (packet.glossary.length) clauses.push(glossaryInstruction);
  if (packet.goal) clauses.push(goalUse);
  if (packet.project) clauses.push(projectInstruction); // G2: the user's approved project brief.
  if (packet.scenario) clauses.push(scenarioInstructions[packet.scenario.role]); // E3: a hypothetical alternative, or the road not chosen.
  if (selected.userNotes) clauses.push(notesInstruction);
  if (selected.hypothesis) clauses.push(hypothesisInstruction);
  return [...clauses, searchPrivacy, untrustedUse].join(' ');
}
export function investigationPacket(map, job, { claimKey, budget = packetBudgetCharacters, project = projectForPacket(map) } = {}) {
  const node = map.nodes.find(n => n.id === job.nodeId);
  // No file paths: IDs already address `read --map ID --node ID`, and a path costs room that context could use (AGENT-23).
  const selected = {
    id: node.id,
    title: node.title,
    kind: node.kind,
    stale: !!node.stale,
    premise: clip(node.prompt || node.body, 2400),
    summary: node.summary === node.prompt || node.summary === node.body ? '' : clip(node.summary, 700),
    body: clip(ownFindings(node), 4000),
    questions: node.questions.filter(q => q.answer || !q.supersededAt).slice(-8).map(q => ({
      id: q.id,
      question: clip(q.text, 600),
      answer: q.answer ? clip(q.answer, 1000) : null,
      ...certaintyFields(q),
      ...(q.deferredAt ? { deferred: true } : {}),
      ...(q.rating ? { rating: q.rating } : {}),
      ...(q.dismissedAt ? { dismissed: true } : {}),
      ...(q.changedAt ? { changedAt: q.changedAt, previousAnswer: clip(q.previousAnswers?.at(-1)?.answer ?? '', 300) } : {}),
      ...(q.supersededAt ? { supersededAt: q.supersededAt } : {})
    })),
    sources: node.sources.slice(0, 6),
    ...(node.doneWhen ? { doneWhen: clip(normalizeDoneWhen(node.doneWhen), doneWhenMax) } : {})
  }; // The user's stopping point is never trimmed for budget.
  if (node.revisesAnswer)
    selected.revisesAnswer = {
      questionId: node.revisesAnswer.questionId,
      previousAnswer: clip(node.revisesAnswer.previousAnswer, 600),
      answer: clip(node.revisesAnswer.answer, 600)
    };
  const dismissed = node.questions.filter(q => q.dismissedAt && !q.supersededAt).map(q => clip(q.text, 300));
  if (dismissed.length) selected.dismissedQuestions = dismissed; // Never asked again.
  if (node.options?.length) Object.assign(selected, { options: node.options.map(({ id, title }) => ({ id, title: clip(title, 150) })), recommendation: node.recommendation?.optionId ?? null });
  Object.assign(selected, notesForPacket(node)); // K8: the user's own notes, newest first within their room.
  if (node.claims?.length) selected.claims = node.claims.map(({ id, text }) => ({ id, text: clip(text, 200) }));
  if (node.kind === 'hypothesis') selected.hypothesis = hypothesisPacket(node, clip);
  const readings = assumptionsForPacket(node, clip); if (readings.length) selected.assumptions = readings;
  if (node.limitations?.length) selected.limitations = node.limitations.map(({ id, kind, summary, optionIds }) => ({ id, kind, summary: clip(summary, 200), ...(optionIds ? { optionIds } : {}) }));
  const feedback = questionFeedback(map, 10);
  // The path to this idea, then ranked context admitted within the budget (C13).
  const ranked = rankContext(map, node), entry = ({ node: n, reasons }) => ({ ...nearbyBrief(n), reasons, ...scenarioTag(map, n) });
  // Explore's own fields lead (AGENT-25): the type and instruction, then the notice naming the fields that hold map text.
  const packet = { jobType: INVESTIGATE, instruction: '', resultFormat: investigationResultFormat,
    dataNotice: '', untrusted: [], mapId: map.id, mapTitle: map.title, mapRevision: map.revision, jobId: job.id, claimKey,
    reason: investigationReason(map, node), ...goalForPacket(map), ...project, ...scenarioForPacket(map, node), ...glossaryForPacket(map, node),
    selected, context: [], omittedContext: 0, questionFeedback: [], omittedFeedback: feedback.omitted,
    retrieval: `Use CLI read --map MAP --node NODE --section ${packetSections} [--query TEXT or --question ID]. Pages return nextOffset and revision; pass both on continuation. Prefer excerpts over whole Markdown files.`
  };
  packet.instruction = investigationInstruction(node, packet, feedback.items.length > 0, ranked);
  Object.assign(packet, trustFields({ ...packet, omitted: [] }, { provisional: true })); // Measured with the context it may admit.
  // Context is admitted in rank order, and the user's question feedback gives way to it first. The goal is never trimmed.
  Object.assign(packet, admitContext(packet, ranked, {
    budget, entry, feedback: feedback.items,
    clipRequired: item => ({ ...item, summary: clip(item.summary, 200), premise: clip(item.premise, 200), answers: item.answers.slice(-1) }),
    bareRequired: ({ id, title, reasons, status, reviewState, stale }) => ({ id, title, reasons, status, reviewState, stale })
  }));
  for (const list of ['inferences', 'facts', 'statements'])
    while (JSON.stringify(packet).length > budget && packet.project?.[list].length) {
      packet.project[list].pop();
      packet.project.omitted++;
    } // The brief gives way before the branch's own content (G2).
  while (JSON.stringify(packet).length > budget && packet.glossary.length) {
    packet.glossary.pop();
    packet.omittedGlossaryTerms++;
  } // Unused terms go first.
  if (JSON.stringify(packet).length > budget) {
    delete selected.options;
    delete selected.recommendation;
    delete selected.limitations;
    delete selected.claims;
    delete selected.assumptions;
  } // Trimmed before questions.
  if (JSON.stringify(packet).length > budget) {
    selected.body = clip(selected.body, 1800);
    selected.sources = [];
    selected.questions = selected.questions.slice(-3);
  }
  while (JSON.stringify(packet).length > budget && selected.userNotes?.length) {
    selected.userNotes.shift();
    selected.omittedNotes = (selected.omittedNotes ?? 0) + 1;
  } // Before questions.
  while (JSON.stringify(packet).length > budget && selected.questions.length) selected.questions.shift();
  packet.omittedQuestions = node.questions.length - selected.questions.length;
  packet.supersededQuestions = node.questions.filter(q => q.supersededAt).length;
  packet.omittedSources = node.sources.length - selected.sources.length;
  Object.assign(packet, trustFields(packet)); // Only the fields that still carry text once trimmed, so it never grows.
  packet.contextCharacters = JSON.stringify(packet).length;
  packet.approximateTokens = Math.ceil(packet.contextCharacters / 4);
  return packet;
}
// Packet for a registered job type: its type, instruction, result format and notice, then its content (the type's own
// fields, goal and glossary) and the fields that identify the work, measured with a fixed-width revision and claim key
// so a map gives the same content each time (Z4 compares it).
export async function typedPacket(store, map, job, definition, node, { claimKey, budget = packetBudgetCharacters } = {}) {
  const goal = definition.goal === false ? {} : goalForPacket(map);
  const own = packetBudget(map, { goal: definition.goal !== false, budget, reason: typedReason(definition), type: job.type });
  const content = { ...await definition.packet({ map, job, node, store, budget: own }), ...goal };
  need(typeof content.instruction === 'string' && content.instruction.trim(), `${definition.label} work has no instruction.`, 500);
  content.instruction = `${content.instruction.trim()}${content.goal ? ` ${goalUse}` : ''}`; // Before the glossary measures its room.
  // Typed work reads the agreed glossary too (K9), unless its type opts out. Like an investigation, the work's own
  // content comes first: the glossary gets only the room left, so it can never cut that content or fail the job.
  // The reason is the type's own sentence (SEC-7); the room counts the notice and list as if the glossary were sent.
  const identity = {
    mapId: map.id, mapTitle: map.title, mapRevision: map.revision, jobId: job.id, jobType: job.type, claimKey, reason: typedReason(definition)
  };
  // identityReserve measures the identity at its widest and the search-privacy sentence; this adds the trust notice.
  const trustRoomNow = JSON.stringify(trustFields({ ...content, ...identity, glossary: [] }, { provisional: true })).length + untrustedUse.length;
  const identityRoom = identityReserve(map, { reason: identity.reason, type: job.type }) + trustRoomNow;
  const shared = definition.glossary === false ? null : glossaryForPacket(map, node, budget - JSON.stringify(content).length - identityRoom - glossaryRoom);
  if (shared?.glossary.length) Object.assign(content, shared); // With no room or no terms, nothing is added.
  content.instruction = `${content.instruction}${shared?.glossary.length ? ` ${glossaryUse}` : ''} ${searchPrivacy}`;
  const packet = { ...trustOrdered({ ...content, ...identity }), [contentKey]: content }; // Explore's own fields first (AGENT-25).
  packet.contextCharacters = JSON.stringify(packet).length;
  need(packet.contextCharacters <= budget, `${definition.label} work is larger than the ${budget}-character packet budget.`, 500);
  packet.approximateTokens = Math.ceil(packet.contextCharacters / 4);
  return packet;
}
// A result may also compare options and recommend one (C1), record conflicts and evidence gaps (C3), and link its key
// claims to passages of its sources (C2); that stays the agent's judgement.
// Every structural problem is reported at once with the field it is in (AGENT-4), as `{ code: 'invalid-field', field,
// message }`, and one Problem carries the list: `result --check` returns it, delivery refuses with it. Each part is
// checked on its own; a part that rests on another (claims and limitations on the sources and options) is checked
// only when that one passed, so one mistake is not reported twice.
export function validateResult(result, map, node) {
  const errors = [], broken = Symbol('broken');
  // Runs `work` with a `fail(message, field)` that records the problem under `at` (plus the item or field it names)
  // and stops this part. A Problem a helper throws directly is recorded under `at`. Resolves the value, or `broken`.
  const part = (at, work) => {
    const fail = (message, field = '') => {
      errors.push({ code: 'invalid-field', field: `${at}${!field || field.startsWith('[') ? field : `.${field}`}`, message });
      throw broken;
    };
    try { return work(fail); }
    catch (error) {
      if (error === broken) return broken;
      if (error instanceof Problem && error.status === 400 && !error.errors) {
        errors.push({ code: 'invalid-field', field: at, message: error.message });
        return broken;
      }
      throw error;
    }
  };
  const fine = (...values) => values.every(value => value !== broken);
  const refuse = () => new Problem(
    errors.length === 1 ? errors[0].message : `This result has ${errors.length} problems. Nothing was saved; fix each listed item and send the same result command again.`,
    400, 'invalid-result', errors);
  if (part('result', () => object(result, 'Result')) === broken) throw refuse();
  part('result', fail => rejectUnknownFields(result, investigationResultFields, fail));
  part('result', () => need(JSON.stringify(result).length <= 150000, 'This result is too large. Shorten the findings, the options, the limitations, the claims or the assumptions.'));
  // Each item of a list on its own, so a mistake in one does not hide one in another.
  const list = (name, label, max, item) => {
    const given = part(name, () => {
      const value = result[name];
      if (value === undefined) return [];
      need(Array.isArray(value) && value.length <= max, `${label} must be an array of at most ${max} items.`);
      return value;
    });
    if (given === broken) return broken;
    const items = given.map((value, i) => part(`${name}[${i}]`, fail => item(value, fail)));
    return fine(...items) ? items : broken;
  };
  const fields = {
    summary: part('summary', () => text(result.summary, 'Summary', resultLimits.summary)),
    body: part('body', () => text(result.body, 'Findings', resultLimits.body)),
    questions: list('questions', 'Questions', resultLimits.questions, (q, fail) => ({
      id: id('q'), ...normalizeQuestion(q, fail), ...promptedBy(map, q?.factIds, message => fail(message, 'factIds')), answer: null
    })),
    suggestions: list('suggestions', 'Suggestions', resultLimits.suggestions, (s, fail) => {
      object(s, 'Suggestion');
      const kind = nodeKinds.has(s.kind) ? s.kind : 'research';
      return {
        title: text(s.title, 'Suggestion title', resultLimits.suggestionTitle),
        body: text(s.body || s.summary, 'Suggestion detail', resultLimits.suggestionBody),
        kind,
        ...(kind === 'hypothesis' ? { test: hypothesisTest(s.test, message => fail(message, 'test')) } : {})
      };
    }),
    sources: part('sources', fail => sourceList(result.sources, fail)),
    topicProfile: part('topicProfile', () => validTopicProfile(result.topicProfile)),
    links: list('links', 'Links', resultLimits.links, e => {
      object(e, 'Relationship');
      const exists = map.nodes.some(n => n.id === e.to);
      need(semanticRelations.has(e.type) && (exists || onceExisted(map, e.to)) && e.to !== node.id, 'Invalid relationship.');
      return exists ? { from: node.id, to: e.to, type: e.type } : null;
    }),
  };
  const comparison = part('options', fail => normalizeComparison(result, fail)),
    glossary = part('glossary', fail => normalizeGlossaryProposals(result, fail));
  const assumptions = part('assumptions', fail => normalizeAssumptions(result, fail)),
    hypothesis = part('hypothesis', fail => normalizeHypothesisResult(result, node, fail));
  const checked = fine(fields.sources, comparison) ? { sources: fields.sources, ...comparison } : null;
  const limitations = checked ? part('limitations', fail => normalizeLimitations(result, checked, fail)) : broken;
  const claims = fine(fields.sources) ? part('claims', fail => normalizeClaims(result, { sources: fields.sources }, fail)) : broken;
  if (errors.length) throw refuse();
  const { topicProfile, links, ...rest } = fields;
  return { ...rest, ...topicProfile, links: links.filter(Boolean), ...comparison, ...glossary, ...assumptions, ...limitations, ...claims, ...hypothesis };
}
// What a delivered investigation result changes in the map, before the Store saves it: the job is completed, and the
// idea gets the findings, questions and suggestions, or, when its inputs changed while it ran, is flagged instead.
export function applyInvestigationResult(map, job, n, normalized, { resultSha256, warnings }) {
  const stale = !signatureMatches(map, n, job.inputSignature);
  delete job.interruptedBy; // A run interrupted by a restart that delivers anyway is simply completed (AGENT-8).
  Object.assign(job, { status: 'completed', finishedAt: now(), result: normalized, resultSha256, stale },
    warnings.length ? { resultWarnings: warnings.map(({ code, field }) => ({ code, field })) } : {});
  if (stale) {
    flagForReview(n, { sourceId: n.id, kind: 'result-during-change' });
    n.status = 'interrupted';
    event(map, 'stale-result', n.id, 'Result retained in job history. A premise changed during research.');
  } else {
    n.summary = normalized.summary;
    n.body = normalized.body;
    n.sources = normalized.sources;
    // These belong to the findings: a new result replaces them, and one without them clears them.
    for (const key of resultOwnedFields) {
      delete n[key];
      if (normalized[key] !== undefined) n[key] = normalized[key];
    }
    addProposals(map, normalized.glossary, { jobId: job.id }); // The agent's terms wait for the user.
    applyHypothesisResult(n, normalized, job.id, now()); // A proposed outcome, never the outcome (K13).
    n.questions.push(...normalized.questions.map(q => ({ ...q, askedAt: now(), jobId: job.id })));
    n.contentRevision++;
    n.stale = false;
    n.reviewState = 'unreviewed';
    n.status = normalized.questions.length ? 'awaiting-answer' : 'explored';
    if (n.status === 'explored') n.completedAt = now();
    const addedNodes = [], addedEdges = [];
    for (const s of normalized.suggestions) {
      if (existingChild(map, n, s.title)) continue; // Reported as existing-branch.
      const child = node(s.title, s.body, s.kind, n.id, { test: s.test });
      const edge = { from: n.id, to: child.id, type: 'contains' };
      map.nodes.push(child); map.edges.push(edge);
      addedNodes.push(child); addedEdges.push(edge);
    }
    for (const edge of normalized.links) if (!map.edges.some(e => e.from === edge.from && e.to === edge.to && e.type === edge.type)) {
      const added = { ...edge };
      map.edges.push(added); addedEdges.push(added);
    }
    if (addedNodes.length) job.createdNodeIds = addedNodes.map(node => node.id); // So a repeated delivery names them too (AGENT-26).
    recordGrowth(map, addedNodes, addedEdges);
    event(map, 'result', n.id, job.id);
  }
}
