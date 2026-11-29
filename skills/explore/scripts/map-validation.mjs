// @ts-nocheck
import { modes, goalMax } from '../assets/guidance.js';
import { hypothesisOutcomes } from '../assets/hypothesis.js';
import { stanceWords } from '../assets/stance.js';
import { CHALLENGE } from '../assets/challenge.js';
import { RESEARCH } from '../assets/questions.js';
import { nodeKinds as kindList } from '../assets/graph.js';
import { isRecord } from './fields.mjs';
import { Problem } from './problem.mjs';
// Map validation (H1): the one place that decides what a map.json may contain. The Store reads every map
// through decodeMap and readProblem, so it refuses exactly the problems marked `unreadable`; the validate
// command reports all of them. Pure and dependency-free. Each problem has a code, a location such as
// `nodes[3].parentId` and a fixed message, never a value from the file, which may be private or crafted.

export const mapFolderPattern = /^map-[a-f0-9]{8}$/;
// The map reader this Explore is. A map whose `minReader` is higher was written for a newer one (#201).
export const readerVersion = 1;
export const validId = value => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value);
// Every job Explore has queued is `job-` and eight hex digits, and the CLI names its claim file after it, so a map
// with any other job ID is refused rather than having a job claimed that the CLI cannot record (SEC-4).
export const validJobId = value => typeof value === 'string' && /^job-[a-f0-9]{8}$/.test(value);
export const nodeKinds = new Set(kindList); // One list, shared with the page (assets/graph.js).
export const semanticRelations = new Set(['depends_on', 'supports', 'contradicts', 'related_to']);
export const edgeTypes = new Set(['contains', ...semanticRelations]);
const workStates = new Set(['suggested', 'queued', 'running', 'awaiting-answer', 'explored', 'interrupted']);
const reviewStates = new Set(['unreviewed', 'accepted', 'cleared']);
const jobStates = new Set(['queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted']);
export const isOpenJob = job => job.status === 'queued' || job.status === 'running';
// At most one open job of a kind per idea (or the whole map) and subject.
export const openJobKey = job => JSON.stringify([job.type ?? 'investigate', job.nodeId ?? null, job.subjectId ?? null]);

// Why the server will not open a map, in plain words.
export const unreadableMessages = {
  'invalid-utf8': 'This map file is not valid UTF-8 text. Restore it from Git or a preserved copy.',
  'conflict-markers': 'This map has unresolved Git conflict markers. Resolve them in its map.json, then open it again.',
  'invalid-json': 'This map file is not valid JSON. Restore it from Git or a preserved copy.',
  'unsupported-version': 'This map uses an unsupported format version.',
  'invalid-map': 'This map file is missing required parts or belongs to another folder. Restore it from Git or a preserved copy.',
  'too-large': 'This map file is larger than 64 MiB. Restore it from Git or a preserved copy.',
};
// A map read from its bytes, refused with a Problem when it cannot be opened. Reading follows the validator's rules
// (H1): only the problems it marks unreadable stop a map from opening, so listing, recovery and the views can rely on
// what they get. Explanations never quote the file.
export function parseMap(mapId, bytes) {
  const { map, problem } = readMapFile(bytes, mapId);
  if (problem) throw new Problem(unreadableMessages[problem], 409, problem);
  return map;
}
// A map file the server cannot open, as opposed to one that is missing or a request that is wrong.
export const isUnreadable = error => error instanceof Problem && Object.hasOwn(unreadableMessages, error.code);
// The same problems as a clause, for a map file that is not the one open, such as a saved version.
export const unreadableReasons = {
  'invalid-utf8': 'is not valid UTF-8 text',
  'conflict-markers': 'has unresolved Git conflict markers',
  'invalid-json': 'is not valid JSON',
  'unsupported-version': 'uses an unsupported format version',
  'invalid-map': 'is missing required parts or belongs to another folder',
  'too-large': 'is larger than 64 MiB',
};
export const maxMapBytes = 64 * 1024 * 1024;
// JSON strings cannot contain raw line breaks, so a line starting with a marker is never map content.
export const hasConflictMarkers = raw => /^(<{7}|={7}|>{7})(\s|$)/m.test(raw);
// Bytes to a parsed map, with one policy for everyone: strict UTF-8, and a leading byte-order mark is ignored.
export function decodeMap(bytes) {
  let raw;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { problem: 'invalid-utf8' }; }
  if (hasConflictMarkers(raw)) return { problem: 'conflict-markers' };
  try { return { map: JSON.parse(raw) }; } catch { return { problem: 'invalid-json' }; }
}
// What the server reads from these bytes as the map in `folderId`: { map }, or the { problem } it cannot open.
export function readMapFile(bytes, folderId) {
  if (bytes.length > maxMapBytes) return { problem: 'too-large' };
  const decoded = decodeMap(bytes);
  if (decoded.problem) return decoded;
  const problem = readProblem(decoded.map, folderId);
  return problem ? { problem } : decoded;
}
// The reason, if any, that the server cannot open this parsed map.
export function readProblem(map, folderId) {
  const blocking = validateMap(map, { folderId }).errors.filter(error => error.unreadable);
  return !blocking.length ? null : blocking.some(error => error.code === 'unsupported-version') ? 'unsupported-version' : 'invalid-map';
}

// A map's README.md names the revision it was made from, so out-of-date views can be found. It is written after
// every node view, so its revision stands for the whole set (CORE-2). Node views carry only `generatedNote`: a
// revision there would change every view on every save, and make every one conflict in a Git merge.
export const generatedFrom = revision => `Generated from map revision ${revision}.`;
export const generatedNote = 'Generated from map.json. Edit through Explore.';
export function generatedRevision(text) { const match = String(text).match(/Generated (?:from|view of) map revision (\d+)\./); return match ? Number(match[1]) : null; }

const messages = {
  'invalid-field': 'This field is missing or has the wrong type.',
  'invalid-id': 'This is not a valid Explore ID (lowercase letters, digits and hyphens).',
  'invalid-job-id': 'This is not a valid job ID (job- followed by eight hexadecimal digits).',
  'unknown-value': 'This is not one of the values Explore knows.',
  'unsupported-version': 'This version of Explore cannot read this schema version; a newer Explore may have written it.',
  'id-mismatch': 'The map ID does not match its folder.',
  'duplicate-id': 'This ID is used more than once.',
  'missing-node': 'This points at an idea that does not exist.',
  'parent-cycle': 'The parents of this idea form a loop.',
  'duplicate-open-job': 'Another open job of the same kind is already waiting on this idea.',
  'source-url': 'Sources must link with HTTP or HTTPS.',
  'invalid-growth': 'Growth history is malformed.',
  'invalid-assignments': 'Assignments must be version 1 with a list of items; a newer Explore may have written them.',
  'duplicate-open-assignment': 'Someone else is already asked to look at this idea.',
  'invalid-adr': 'The decision record settings or records an older Explore kept are malformed: each record needs its id, number, title, path and status. Explore no longer uses them.',
  'invalid-brief': 'The project brief is malformed: it must be version 1, and the README reads its facts, inferences and statements as text.',
  'invalid-discussions': 'Discussions must be version 1 with a list of threads; a newer Explore may have written them.',
  'invalid-position': 'A saved position must be a pair of numbers.',
  'contains-parent': "A containment link disagrees with the idea's parent.",
  'missing-original': 'A what-if alternative names an original idea that is no longer on the map.',
};
const isText = value => typeof value === 'string';
export const isObjectId = value => isText(value) && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value);
// One commit the removed Merge from a branch took in (H4, removed by #356): its object ID and when. Old maps still carry
// `merged`, so it is still checked when present, but nothing reads or writes it any more.
export const isMergedEntry = entry => isRecord(entry) && isObjectId(entry.commit) && isText(entry.at);
export const httpUrl = value => { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } };
// The project brief (G2): what the README reads must be text, so a malformed one makes the map unreadable.
const textOf = (value, keys) => isRecord(value) && keys.every(key => isText(value[key]));
const isBriefVersion = value => value == null || (isRecord(value) && Array.isArray(value.files) && value.files.every(file => textOf(file, ['path', 'sha256']) && Number.isSafeInteger(file.bytes))
  && Array.isArray(value.facts) && value.facts.every(fact => textOf(fact, ['id', 'section', 'text', 'file', 'quote'])) && Array.isArray(value.inferences) && value.inferences.every(item => textOf(item, ['id', 'section', 'text']) && Array.isArray(item.basedOn))
  && Array.isArray(value.unknowns) && value.unknowns.every(item => textOf(item, ['section', 'text'])) && Array.isArray(value.statements) && value.statements.every(item => textOf(item, ['id', 'text'])));
const isBrief = value => isRecord(value) && (newer(value) || (value.version === 1 && isBriefVersion(value.draft) && isBriefVersion(value.approved)));
// What prompted a question, as the inspector draws it: each item's text, and a fact's file and hash.
const isPromptedBy = value => Array.isArray(value) && value.length <= 3 && value.every(item => textOf(item, ['id', 'text']) && ['file', 'sha256'].every(key => item[key] === undefined || isText(item[key])));
// Decision records of the removed full ADR process (F6, removed by #355): old maps may still carry its settings (`adr`)
// and records (`adrs`). Nothing writes them any more and saving keeps them as they are, so a malformed one is reported
// but the map still opens. The one list of the statuses a record could have.
const adrStatusNames = ['proposed', 'accepted', 'deprecated', 'superseded'];
const isAdrRecord = record => isRecord(record) && isText(record.id) && Number.isSafeInteger(record.number) && isText(record.title) && isText(record.path) && adrStatusNames.includes(record.status);
// A block a newer Explore wrote: reported as that, so the map waits for it rather than being repaired or recovered.
const newer = value => Number.isSafeInteger(value?.version) && value.version > 1;
const isGrowth = value => isRecord(value) && value.version === 1 && Array.isArray(value.batches);
// A field rule: `test` accepts good values and `code` names a failure. `optional` lets the field be absent
// and `nullable` lets it be null. `unreadable` marks failures the server cannot open a map with.
const rule = (test, options = {}) => ({ test, code: 'invalid-field', optional: false, nullable: false, unreadable: false, ...options });
const text = options => rule(isText, options);
const list = options => rule(Array.isArray, options);
const oneOf = (values, options) => rule(value => values.has(value), { code: 'unknown-value', ...options });
// Record IDs become file names, HTML attributes, CSS selectors and URL paths, and Explore only ever writes IDs that
// pass validId, so any other one makes the map unreadable (SEC-4): it goes to Recover rather than being opened.
const anId = (options, test = validId) => rule(test, { code: 'invalid-id', unreadable: true, ...options });
// The proposal types whose items cite answers: Check answers (map-jobs.mjs CHECK_ANSWERS, which imports this module,
// so named here) and Challenge decisions.
const answerReviews = new Set(['check-answers', CHALLENGE]);
const shapes = {
  map: { id: anId(), title: text({ unreadable: true }), revision: rule(Number.isSafeInteger, { unreadable: true }), updatedAt: text({ unreadable: true }),
    library: rule(value => isRecord(value) && ['pinned', 'archived'].every(key => value[key] === undefined || typeof value[key] === 'boolean'), { optional: true }),
    rootId: anId(), nodes: rule(value => Array.isArray(value) && value.length > 0, { unreadable: true }), edges: list({ unreadable: true }), jobs: list({ unreadable: true }),
    history: list({ unreadable: true }), view: rule(isRecord, { optional: true }), inbox: list({ optional: true }), assignments: rule(value => isRecord(value) && (newer(value) || (value.version === 1 && Array.isArray(value.items))), { code: 'invalid-assignments', optional: true, unreadable: true }),
    adr: rule(isRecord, { code: 'invalid-adr', optional: true }), adrs: rule(value => Array.isArray(value) && value.every(isAdrRecord), { code: 'invalid-adr', optional: true }),
    // The commits this side took in with merges from a branch (H4), newest last. A malformed entry is reported and
    // ignored by the merge; the map still opens.
    merged: rule(value => Array.isArray(value) && value.length <= 20 && value.every(isMergedEntry), { optional: true }),
    projectBrief: rule(isBrief, { code: 'invalid-brief', optional: true, unreadable: true }),
    discussions: rule(value => isRecord(value) && (newer(value) || (value.version === 1 && Array.isArray(value.threads))), { code: 'invalid-discussions', optional: true, unreadable: true }),
    // Agent reviews the user keeps or dismisses item by item (F1, F2, F5, F6, K8): the app's map and the brief read each
    // one's items and the records it read.
    proposals: list({ optional: true, nullable: true, unreadable: true }),
    mode: oneOf(new Set(Object.keys(modes)), { optional: true }),
    objective: rule(value => isText(value) && value.length <= goalMax, { optional: true }),
    successCriteria: rule(value => isText(value) && value.length <= goalMax, { optional: true }),
    guidanceUpdatedAt: text({ optional: true }),
    glossary: list({ optional: true, unreadable: true }),
    growth: rule(isGrowth, { code: 'invalid-growth', optional: true }) },
  // Generated views read every idea's title and summary and every source's title, so those must be text too.
  node: { id: anId(), title: text({ unreadable: true }), kind: oneOf(nodeKinds), status: oneOf(workStates), reviewState: oneOf(reviewStates),
    prompt: text({ optional: true }), doneWhen: text({ optional: true }), summary: text({ unreadable: true }), body: text({ optional: true }), parentId: anId({ optional: true, nullable: true }),
    stale: rule(value => typeof value === 'boolean', { optional: true }), questions: list({ unreadable: true }), sources: list({ unreadable: true }), assumptions: list({ optional: true }), hypothesis: rule(isRecord, { optional: true }), notes: list({ optional: true }),
    // What-if alternatives (E3): read through alternativeOf() in assets/alternatives.js, which ignores a malformed one.
    alternativeOf: rule(value => isRecord(value) && isText(value.nodeId) && isText(value.questionId), { optional: true }), scenarioPreference: rule(value => isRecord(value) && (value.preferred === null || isText(value.preferred)) && isText(value.at), { optional: true }),
    // A result's options (C1), conflicts and gaps (C3) and key claims (C2), and why a finding was flagged: the views, the
    // brief and section reads go through each list. Each may be absent, or null, which they read as none.
    options: list({ optional: true, nullable: true, unreadable: true }), limitations: list({ optional: true, nullable: true, unreadable: true }),
    claims: list({ optional: true, nullable: true, unreadable: true }), reviewCauses: list({ optional: true, nullable: true, unreadable: true }) },
  // The inbox is read leniently, as a whole: a malformed thought, its ID included, is reported but the map opens.
  thought: { id: anId({ unreadable: false }), text: text(), state: oneOf(new Set(['open', 'placed', 'discarded'])) },
  // A former request (H7, folded into discussions by #365): still read, and shown as a read-only thread entry.
  assignment: { id: anId(), nodeId: anId(), requestedFor: text({ unreadable: true }), note: text({ optional: true, unreadable: true }), status: oneOf(new Set(['requested', 'taken', 'done'])),
    takenBy: rule(value => isRecord(value) && isText(value.name), { optional: true, unreadable: true }), events: list({ unreadable: true }) },
  // An idea's Markdown view reads its threads: their status, who each is for, their messages, who wrote each and when.
  thread: { id: anId(), nodeId: anId(), createdAt: text(), status: oneOf(new Set(['open', 'resolved'])), resolvedAt: text({ optional: true }),
    for: rule(value => isRecord(value) && isText(value.name), { optional: true, unreadable: true }),
    resolvedBy: rule(value => isRecord(value) && isText(value.name), { optional: true, unreadable: true }), messages: list({ unreadable: true }) },
  message: { id: anId(), at: text(), by: rule(value => isRecord(value) && isText(value.name), { optional: true, unreadable: true }), text: text({ unreadable: true }) },
  assignmentEvent: { at: text(), type: text(), by: rule(value => isRecord(value) && isText(value.name), { optional: true, unreadable: true }), to: text({ optional: true }), note: text({ optional: true }) },
  note: { text: text() },
  // `outcome` and `history` are only on maps from before #369, when Record outcome wrote them.
  hypothesis: { test: text(), outcome: oneOf(new Set(hypothesisOutcomes), { nullable: true, optional: true }), history: list({ optional: true }) },
  question: { id: anId(), text: text(), answer: text({ optional: true, nullable: true }),
    previousAnswers: list({ optional: true, nullable: true, unreadable: true }), disproveIf: text({ optional: true }),
    promptedBy: rule(isPromptedBy, { optional: true, unreadable: true }),
    copiedFrom: rule(value => isRecord(value) && isText(value.nodeId) && isText(value.questionId), { optional: true }) },
  assumption: { statement: text(), wouldChangeIf: text() },
  // Each earlier answer is shown with the day it was replaced, cut from its date.
  previousAnswer: { replacedAt: text({ optional: true, nullable: true, unreadable: true }) },
  // An option lists its pros and cons; a limitation the sources and options it names; a claim its supporting passages.
  option: { id: text(), title: text(), description: text(), fit: text(), pros: list({ unreadable: true }), cons: list({ unreadable: true }), suggestedAnswer: text({ optional: true }) },
  limitation: { id: text(), kind: text(), summary: text(), nextStep: text(), sources: list({ optional: true, nullable: true, unreadable: true }), optionIds: list({ optional: true, nullable: true, unreadable: true }) },
  claim: { id: text(), text: text(), support: list({ optional: true, nullable: true, unreadable: true }) },
  support: { source: text(), passage: text() },
  // A review cause is read leniently, field by field; only the list and its records are needed.
  reviewCause: {},
  // A review's items, and the records it read, which tell whether it is outdated (F4). Every item of an answer review
  // (Check answers, Challenge decisions) cites the answers it rests on; other kinds may cite none.
  proposal: { items: list({ unreadable: true }), included: list({ optional: true, nullable: true, unreadable: true }) },
  proposalItem: { refs: list({ optional: true, unreadable: true }) },
  answerReviewItem: { refs: list({ unreadable: true }) },
  reference: {},
  // A delivered result's sources are listed under the research and earlier results that used them, and research to
  // help answer a question (B9) shows its options the way an idea does; that research always lists its sources.
  jobResult: { sources: list({ optional: true, nullable: true, unreadable: true }), options: list({ optional: true, nullable: true, unreadable: true }) },
  researchResult: { sources: list({ unreadable: true }), options: list({ optional: true, nullable: true, unreadable: true }) },
  term: { id: anId(), term: text({ unreadable: true }), definition: text({ unreadable: true }), status: oneOf(new Set(['agreed', 'proposed'])) },
  source: { title: text({ unreadable: true }), url: rule(httpUrl, { code: 'source-url' }), stance: oneOf(new Set(Object.keys(stanceWords)), { optional: true, nullable: true }) },
  edge: { from: anId(), to: anId(), type: oneOf(edgeTypes), addedBy: oneOf(new Set(['user']), { optional: true }), note: text({ optional: true }) },
  job: { id: anId({ code: 'invalid-job-id' }, validJobId), status: oneOf(jobStates), nodeId: anId({ optional: true, nullable: true }) },
  batch: { sequence: rule(Number.isSafeInteger, { code: 'invalid-growth' }), at: text({ code: 'invalid-growth' }), nodeIds: list({ code: 'invalid-growth' }), edges: list({ code: 'invalid-growth' }) },
};
// The top-level fields validation knows; map-blocks.mjs must classify each one (CORE-5).
export const validatedMapFields = Object.keys(shapes.map);

export function validateMap(map, { folderId } = {}) {
  const errors = [], warnings = [];
  // A problem's place (`at`, such as nodes[3].title) and what it is about (`key`, such as nodes:node-ab12.title): the
  // records it is in by their IDs, not their places, so the same problem in two versions of a map has one key and a
  // merge (H4) is stopped only by problems neither version had. Each place below is [at, subject]; nothing is parsed.
  const report = (code, [at, subject], unreadable = false) => errors.push({ code, at, key: `${code} ${subject}`, message: messages[code], ...(unreadable ? { unreadable: true } : {}) });
  const top = at => [at, at];
  const field = ([at, subject], name) => [at ? `${at}.${name}` : name, subject ? `${subject}.${name}` : name];
  const keyOf = (list, record, i) => (!isRecord(record) ? `#${i}` : isText(record.id) ? record.id : list === 'edges' ? `${record.from} ${record.type} ${record.to}` : `#${i}`);
  const place = (list, i, record) => [`${list}[${i}]`, `${list}:${keyOf(list, record, i)}`];
  const inside = ([at, subject], list, i, record) => [`${at}.${list}[${i}]`, `${subject}.${list}:${keyOf(list, record, i)}`];
  // Each field of a record against its table; false when the record itself is missing.
  const check = (value, shape, where = ['', ''], { unreadable = false } = {}) => {
    if (!isRecord(value)) { report('invalid-field', where[0] ? where : top('map'), unreadable); return false; }
    for (const [key, spec] of Object.entries(shape)) {
      const item = value[key];
      if ((item === undefined && spec.optional) || (item === null && spec.nullable) || spec.test(item)) continue;
      report(spec.code, field(where, key), spec.unreadable);
    }
    return true;
  };
  if (!isRecord(map)) { report('invalid-field', top('map'), true); return { errors, warnings }; }
  if (map.schemaVersion !== 1) { report('unsupported-version', top('schemaVersion'), true); return { errors, warnings }; }
  // The oldest Explore that may write this map (#201); a map without one reads as 1. A newer Explore sets it when an
  // older one would mishandle what it wrote, and then this one opens the map as unreadable and never rewrites it.
  if (map.minReader !== undefined && !(Number.isSafeInteger(map.minReader) && map.minReader >= 1)) report('invalid-field', top('minReader'), true);
  else if (map.minReader > readerVersion) report('unsupported-version', top('minReader'), true);

  // Shapes.
  check(map, shapes.map);
  if (folderId && isText(map.id) && map.id !== folderId) report('id-mismatch', top('id'), true);
  const nodes = Array.isArray(map.nodes) ? map.nodes : [], edges = Array.isArray(map.edges) ? map.edges : [], jobs = Array.isArray(map.jobs) ? map.jobs : [];
  if (Array.isArray(map.glossary)) map.glossary.forEach((entry, i) => check(entry, shapes.term, place('glossary', i, entry), { unreadable: true }));
  if (Array.isArray(map.inbox)) map.inbox.forEach((thought, i) => check(thought, shapes.thought, place('inbox', i, thought)));
  if (isRecord(map.assignments) && newer(map.assignments)) report('unsupported-version', top('assignments.version'), true);
  const assignments = isRecord(map.assignments) && map.assignments.version === 1 && Array.isArray(map.assignments.items) ? map.assignments.items : [];
  if (isRecord(map.discussions) && newer(map.discussions)) report('unsupported-version', top('discussions.version'), true);
  if (isRecord(map.projectBrief) && newer(map.projectBrief)) report('unsupported-version', top('projectBrief.version'), true);
  const threads = isRecord(map.discussions) && map.discussions.version === 1 && Array.isArray(map.discussions.threads) ? map.discussions.threads : [];
  threads.forEach((thread, i) => {
    const where = place('discussions.threads', i, thread);
    if (check(thread, shapes.thread, where, { unreadable: true }) && Array.isArray(thread.messages)) thread.messages.forEach((message, j) => check(message, shapes.message, inside(where, 'messages', j, message), { unreadable: true }));
  });
  assignments.forEach((item, i) => {
    const where = place('assignments.items', i, item);
    if (check(item, shapes.assignment, where, { unreadable: true }) && Array.isArray(item.events)) item.events.forEach((event, j) => check(event, shapes.assignmentEvent, inside(where, 'events', j, event), { unreadable: true }));
  });
  // Each record of a list the views go through, which must be a record; `then` checks inside one that is.
  const records = (value, where, name, shape, then) => {
    if (Array.isArray(value)) value.forEach((item, j) => { const at = inside(where, name, j, item); if (check(item, shape, at, { unreadable: true })) then?.(item, at); });
  };
  nodes.forEach((node, i) => {
    const where = place('nodes', i, node);
    if (!check(node, shapes.node, where, { unreadable: true })) return;
    records(node.questions, where, 'questions', shapes.question, (question, at) => records(question.previousAnswers, at, 'previousAnswers', shapes.previousAnswer));
    records(node.sources, where, 'sources', shapes.source);
    records(node.options, where, 'options', shapes.option);
    records(node.limitations, where, 'limitations', shapes.limitation);
    records(node.claims, where, 'claims', shapes.claim, (claim, at) => records(claim.support, at, 'support', shapes.support));
    records(node.reviewCauses, where, 'reviewCauses', shapes.reviewCause);
    if (Array.isArray(node.notes)) node.notes.forEach((note, j) => check(note, shapes.note, inside(where, 'notes', j, note)));
    if (isRecord(node.hypothesis)) check(node.hypothesis, shapes.hypothesis, field(where, 'hypothesis'));
    if (Array.isArray(node.assumptions)) node.assumptions.forEach((item, j) => check(item, shapes.assumption, inside(where, 'assumptions', j, item)));
  });
  edges.forEach((edge, i) => check(edge, shapes.edge, place('edges', i, edge), { unreadable: true }));
  jobs.forEach((job, i) => {
    const where = place('jobs', i, job);
    if (!check(job, shapes.job, where, { unreadable: true }) || !isRecord(job.result)) return;
    const result = field(where, 'result');
    check(job.result, job.type === RESEARCH ? shapes.researchResult : shapes.jobResult, result);
    records(job.result.sources, result, 'sources', shapes.reference);
    records(job.result.options, result, 'options', shapes.option);
  });
  (Array.isArray(map.proposals) ? map.proposals : []).forEach((proposal, i) => {
    const where = place('proposals', i, proposal);
    if (!check(proposal, shapes.proposal, where, { unreadable: true })) return;
    records(proposal.included, where, 'included', shapes.reference);
    const item = answerReviews.has(proposal.type ?? 'check-answers') ? shapes.answerReviewItem : shapes.proposalItem;
    records(proposal.items, where, 'items', item, (entry, at) => records(entry.refs, at, 'refs', shapes.reference));
  });
  if (isGrowth(map.growth)) map.growth.batches.forEach((batch, i) => check(batch, shapes.batch, place('growth.batches', i, batch)));

  // References.
  const ids = new Map(), questionIds = new Set(), jobIds = new Set(), open = new Set();
  nodes.forEach((node, i) => {
    if (!isRecord(node) || !isText(node.id)) return;
    const where = place('nodes', i, node);
    if (ids.has(node.id)) report('duplicate-id', field(where, 'id')); else ids.set(node.id, node);
    if (Array.isArray(node.questions)) node.questions.forEach((question, j) => {
      if (!isRecord(question) || !isText(question.id)) return;
      if (questionIds.has(question.id)) report('duplicate-id', field(inside(where, 'questions', j, question), 'id')); else questionIds.add(question.id);
    });
  });
  const missing = id => isText(id) && !ids.has(id);
  if (nodes.length && missing(map.rootId)) report('missing-node', top('rootId'));
  // Whether walking up from an idea ends at the top, or goes round a loop forever (an idea on the loop, or one
  // whose parents lead into it). Each idea's answer is remembered, so the whole map takes one pass (#206).
  const endsAtTop = new Map();
  const reachesTop = start => {
    const path = [], onPath = new Set();
    let at = start, result;
    for (;;) {
      if (endsAtTop.has(at)) { result = endsAtTop.get(at); break; }
      if (onPath.has(at)) { result = false; break; }
      path.push(at); onPath.add(at);
      const parent = isText(at.parentId) ? ids.get(at.parentId) : undefined;
      if (!parent) { result = true; break; }
      at = parent;
    }
    for (const visited of path) endsAtTop.set(visited, result);
    return result;
  };
  nodes.forEach((node, i) => {
    if (!isRecord(node) || !isText(node.parentId)) return;
    const where = place('nodes', i, node);
    if (isRecord(node.alternativeOf) && isText(node.alternativeOf.nodeId) && !ids.has(node.alternativeOf.nodeId)) warnings.push({ code: 'missing-original', at: `nodes[${i}].alternativeOf`, message: messages['missing-original'] });
    if (missing(node.parentId)) { report('missing-node', field(where, 'parentId')); return; }
    // Walking up must reach the top; otherwise its parents form a loop.
    if (!reachesTop(ids.get(node.parentId))) report('parent-cycle', field(where, 'parentId'));
  });
  edges.forEach((edge, i) => {
    if (!isRecord(edge)) return;
    for (const end of ['from', 'to']) if (missing(edge[end])) report('missing-node', field(place('edges', i, edge), end));
    if (edge.type === 'contains' && ids.has(edge.to) && ids.get(edge.to).parentId !== edge.from) warnings.push({ code: 'contains-parent', at: `edges[${i}]`, message: messages['contains-parent'] });
  });
  jobs.forEach((job, i) => {
    if (!isRecord(job)) return;
    const where = place('jobs', i, job);
    if (isText(job.id)) { if (jobIds.has(job.id)) report('duplicate-id', field(where, 'id')); jobIds.add(job.id); }
    // Work covering the whole map has no idea; unknown job types belong to newer versions and are kept.
    if (missing(job.nodeId)) report('missing-node', field(where, 'nodeId'));
    if (isOpenJob(job)) { const key = openJobKey(job); if (open.has(key)) report('duplicate-open-job', where); open.add(key); }
  });
  const assignmentIds = new Set(), asked = new Set();
  assignments.forEach((item, i) => {
    if (!isRecord(item)) return;
    const where = place('assignments.items', i, item);
    if (isText(item.id)) { if (assignmentIds.has(item.id)) report('duplicate-id', field(where, 'id')); assignmentIds.add(item.id); }
    if (missing(item.nodeId)) report('missing-node', field(where, 'nodeId'));
    if (isText(item.nodeId) && (item.status === 'requested' || item.status === 'taken')) { if (asked.has(item.nodeId)) report('duplicate-open-assignment', where); asked.add(item.nodeId); }
  });
  const threadIds = new Set();
  threads.forEach((thread, i) => {
    if (!isRecord(thread)) return;
    const where = place('discussions.threads', i, thread);
    if (isText(thread.id)) { if (threadIds.has(thread.id)) report('duplicate-id', field(where, 'id')); threadIds.add(thread.id); }
    if (missing(thread.nodeId)) report('missing-node', field(where, 'nodeId'));
    const messageIds = new Set();
    (Array.isArray(thread.messages) ? thread.messages : []).forEach((message, j) => { if (isRecord(message) && isText(message.id)) { if (messageIds.has(message.id)) report('duplicate-id', field(inside(where, 'messages', j, message), 'id')); messageIds.add(message.id); } });
  });
  // Folds (Z6): a list of idea IDs; anything else is reported, and shownNodes ignores it.
  if (isRecord(map.view) && map.view.collapsed !== undefined && !(Array.isArray(map.view.collapsed) && map.view.collapsed.every(validId))) report('invalid-field', top('view.collapsed'));
  const positions = map.view?.positions;
  if (isRecord(map.view) && positions !== undefined && !isRecord(positions)) report('invalid-field', top('view.positions'));
  for (const [key, point] of Object.entries(isRecord(positions) ? positions : {})) {
    if (!validId(key)) report('invalid-id', top('view.positions'), true);
    else if (!isRecord(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) report('invalid-position', top(`view.positions.${key}`));
  }
  return { errors, warnings };
}

// Checks the bytes of a map.json: size and readability first, then the map itself.
export function checkMapFile(bytes, { folderId, maxBytes = maxMapBytes } = {}) {
  if (bytes.length > maxBytes) return { map: null, errors: [{ code: 'too-large', at: 'map.json', message: `The file is larger than ${maxBytes} bytes.`, unreadable: true }], warnings: [] };
  const { map, problem } = decodeMap(bytes);
  if (problem) return { map: null, errors: [{ code: problem, at: 'map.json', message: unreadableMessages[problem], unreadable: true }], warnings: [] };
  return { map, ...validateMap(map, { folderId }) };
}
