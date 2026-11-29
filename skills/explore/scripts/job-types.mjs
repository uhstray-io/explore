// One registry for the kinds of agent work, the Store actions that need no idea,
// and the shared settings fields. Feature issues register their own entries here
// so features built in parallel share one design.
//
// Job types
//   investigate (built in): today's branch investigation. A job without `type` is one.
//     It is the only type that may change an idea's status, findings, questions,
//     completion or growth history, with one exception: a regenerate-question job's
//     store hook adds its new question to the idea. No other type changes an idea.
//   Other types are objects of these hooks (CORE-13). createRegistry refuses any other key, so a misspelt hook such as
//   `isstale` fails at start instead of being ignored. The type name is at most 32 characters (jobTypeWidth). A
//   map-level job has `nodeId: null`, and `node` is null in its contexts. "Problem" is scripts/problem.mjs.
//
//   Hook             Needed  Called by (file: function)              Given                                  Returns / means
//   label            yes     map-rules: enqueueJob; investigation:   -                                      the name events and errors use
//                            typedPacket; store: events
//   target           yes     store: action; map-jobs: request        -                                      'node' or 'map'
//   packet           yes     investigation: typedPacket              { map, job, node, store, budget }      the type's packet fields with `instruction` (below)
//   validate         yes     store: prepareDelivery                  result, { map, job, node, store }      the normalized result kept on the job, or throws a Problem
//   reason           no      map-rules: enqueueJob; packet-trust:    -                                      the packet's `reason` sentence (SEC-7), never the
//                            typedReason                                                                    stored job's; defaults to one naming `label`
//   glossary         no      investigation: typedPacket              -                                      false keeps the agreed glossary (K9) out of its packets
//   goal             no      investigation: typedPacket; guidance:   -                                      false keeps the map's goal (A1) out of its packets
//                            packetBudget
//   prepare          no      map-jobs: request-map-job;              { map, input, store }                  the job's `input`, after refusing what cannot be asked or
//                            store: previewMapJob                                                           cannot fit; a map type needs it to be requested at all
//   isStale          no      store: deliver; store: resultIsStale    { map, job, node[, signatures] }       whether a delivered result is stale
//   recheck          no      store: resultIsStale                    -                                      true asks isStale again whenever the map is shown;
//                                                                                                           `signatures` is a memo for signatureMatches (#154)
//   store            no      store: deliver                          { map, job, result, stale, makeId, at } saves the result into the map (proposals, a question)
//   release          no      map-rules: deactivateOpenWork; store:   { map, job }                           undoes what queueing reserved when work stops unfinished
//                            claim, fail, action (cancel-job)
//   beforeSave       no      store: save                             map                                    keeps the type's own invariants before every save
//   reusable         no      reuse: reusableResult; store: claim     -                                   true lets an identical earlier result be offered (Z4)
//   outdatedRecords  no      store: publicMap (proposals)            map, proposal                          the records a proposal read that changed since
//   publicView       no      store: publicMap                        map, clone                             adds what the type shows in the app's map
//   review           no      map-jobs: review-proposal               { map, proposal, item, input, actor }  applies the user's decision to one item (an edit)
//   reviewDecisions  no      map-jobs: review-proposal               -                                      the decisions allowed; default ['accepted', 'dismissed']
//   reviewRefusal    no      map-jobs: review-proposal               -                                      the message for any other decision
//   finalReview      no      map-jobs: review-proposal               -                                      true allows one decision per item
//
//   packet() details: the Store adds the identifying fields and appends searchPrivacy and untrustedUse to the
//   instruction, so write an instruction that reads well followed by them. It also lists in `untrusted` every other
//   field that carries text, as map text (packet-trust.mjs). `budget` is already reduced by the room all of that takes
//   and by the goal (packetBudget, identityReserve in guidance.mjs), so the type's own fields may use all of it.
//
// Actions: { target: 'node' | 'map', apply({ map, node, input, store, actor }), saves }
//   Every action, the core ones in core-actions.mjs included, is an entry here. Store.action skips the idea lookup
//   only for map-level actions, and saves the map after `apply` unless `saves` is false (naming a version, Run here).
//   Every action still needs `expectedRevision` and runs through the Store's serial queue.
//
// Settings fields: { default, validate(value) } stored in the shared `ideas/settings.json`.

/**
 * The Store a hook or an action receives as `store` (#172). Pure map rules (event, node, flagForReview, ...) are not
 * reached through it: import them from map-rules.mjs. Only what needs this copy's registry, queued-work ledger or files
 * goes through the Store.
 * @typedef {object} HandlerStore
 * @property {string} workspace The project folder the maps belong to; the project brief (G2) reads its files.
 * @property {(mapId: string) => Promise<object>} get Reads a map, adopting what is on disk.
 * @property {(map: object, node: object, reason: string) => object} enqueue Queues the idea's branch investigation.
 * @property {(map: object, spec: { type: string, nodeId?: string | null, subjectId?: string | null, reason?: string, input?: unknown }) => object} enqueueJob
 *   Queues work of a registered type; repeats the open job for the same type, idea and subject.
 * @property {(type: string) => object | null} jobType A registered job type's definition, or null.
 * @property {(map: object, options?: { error?: string, at?: string, runningOnly?: boolean, within?: Set<string> }) => object[]} deactivateOpenWork
 *   Stops open work and releases what it held; resolves the stopped jobs.
 * @property {object} versions The map's version history (versions.mjs: get, list, scan, record, name).
 * @property {(mapId: string, work: () => Promise<unknown>) => Promise<unknown>} withMapLock Runs `work` between that map's saves.
 * @property {{ has(mapId: string, job: object): boolean, runHere(mapId: string, job: object): Promise<void> }} queued
 *   Which queued work this copy queued (SEC-5).
 * @property {(map: object, job: object, definition: object, node: object | null, options?: { claimKey?: string, budget?: number }) => Promise<object>} typedPacket
 *   The packet typed work would be sent (investigation.mjs).
 * @property {(map: object, job: object, signatures?: Map<string, string>) => boolean} resultIsStale Whether a delivered result is stale now.
 */
/**
 * What an action's `apply` receives. `node` is null for a map-level action; `actor` is the Git contributor, if known.
 * @typedef {{ map: object, node: object | null, input: object, store: HandlerStore, actor: { name: string } | null }} ActionContext
 */
import { mapJobTypes, mapJobActions } from './map-jobs.mjs';
import { questionJobTypes, questionActions } from './question-actions.mjs';
import { restartActions } from './restart.mjs';
import { pinnedAnswerActions } from './pinned-answers.mjs';
import { glossaryActions } from './glossary.mjs';
import { foldActions } from './folds.mjs';
import { goalActions } from './guidance.mjs';
import { doneWhenActions } from './done-when.mjs';
import { branchRestoreActions } from './branch-restore.mjs';
import { libraryActions } from './library.mjs';
import { linkActions } from './links.mjs';
import { thoughtActions } from './thoughts.mjs';
import { challengeJobTypes } from './challenge.mjs';
import { handoffJobTypes } from './handoff.mjs';
import { discussionActions } from './discussions.mjs';
import { projectBriefJobTypes, projectBriefActions } from './project-brief.mjs';
import { alternativeActions } from './alternatives.mjs';
import { assumptionActions } from './assumptions.mjs';
import { listenSetting } from '../assets/listening.js';
import { jobTypeWidth } from './guidance.mjs';
import { retiredJobTypes as retiredByReading } from './retired-work.mjs';
import { INVESTIGATE } from './map-rules.mjs';
import { coreActions } from './core-actions.mjs';

// Kinds of work Explore no longer offers: no registry may reuse their names, and an old map's queued or running one
// is cancelled when the server starts, so nothing waits on it. Its finished jobs stay in the history. The kinds
// retired-work.mjs handles when a map is read are included; reconsider: Compare with my criteria (#370);
// sort-thoughts: the inbox's agent sort (#371).
export const retiredJobTypes = new Set([...retiredByReading, 'reconsider', 'sort-thoughts']);

const builtInJobTypes = { [INVESTIGATE]: { label: 'Branch investigation', target: 'node' } };
// How long an agent keeps listening for work (K1): the server reads it, so every registry has it.
const builtInSettings = { listenMinutes: listenSetting };
// Settings Explore no longer has. An older settings file may still carry them: they are ignored on read, dropped on
// the next save, and no registry may reuse their names. The research-model hint (Z5) was removed by #372.
export const retiredSettings = new Set(['researchModelHint']);
// What every registry has: the investigation, the listening window and the core actions (core-actions.mjs).
const core = { jobTypes: builtInJobTypes, actions: coreActions, settings: builtInSettings };
const targets = new Set(['node', 'map']);
// Every hook in the table at the top of this file, and nothing else.
export const knownHooks = new Set(['label', 'target', 'packet', 'validate', 'reason', 'glossary', 'goal', 'prepare', 'isStale', 'recheck', 'store',
  'release', 'beforeSave', 'reusable', 'outdatedRecords', 'publicView', 'review', 'reviewDecisions', 'reviewRefusal', 'finalReview']);

// The only actions an agent takes (PRODUCT-20, #357): every other action is the user's, in the browser. The CLI's
// `act` refuses the rest, and the server refuses them from the agent's token (#145). `fork-revision` is the agent's
// only without `start` and `resolveReview`, which only the browser sends: the user choosing to explore is the go-ahead.
export const agentActions = new Set(['suggest', 'fork-revision', 'cancel', 'cancel-job', 'position']);
export const userOnlyMessage = "This action is the user's; ask them to do it in Explore in the browser.";
export function isAgentAction(input) {
  if (typeof input !== 'object' || input === null) return false;
  if (!agentActions.has(input?.type)) return false;
  return input.type !== 'fork-revision' || (input.start !== true && input.resolveReview !== true);
}

function checkJobType(type, definition) {
  if (type.length > jobTypeWidth) throw new Error(`Job type ${type} is longer than ${jobTypeWidth} characters, the width its packet's identity is measured at.`);
  if (retiredJobTypes.has(type)) throw new Error(`The ${type} job type was removed; older maps still hold its jobs, so its name may not be reused.`);
  const unknown = Object.keys(definition).filter(key => !knownHooks.has(key));
  if (unknown.length) throw new Error(`Job type ${type} has keys that are not hooks: ${unknown.join(', ')}. The hooks are listed at the top of job-types.mjs.`);
  if (!targets.has(definition.target) || typeof definition.packet !== 'function' || typeof definition.validate !== 'function' || !definition.label)
    throw new Error(`Job type ${type} needs a label, a target of node or map, and packet and validate functions.`);
}
function checkAction(type, definition) {
  if (!targets.has(definition.target) || typeof definition.apply !== 'function') throw new Error(`Action ${type} needs a target of node or map and an apply function.`);
}
function checkSetting(key, field) {
  if (['version', 'revision', 'expectedRevision', 'unreadable'].includes(key) || retiredSettings.has(key) || typeof field.validate !== 'function' || !('default' in field))
    throw new Error(`Setting ${key} needs a default and a validate function, and may not reuse a reserved name.`);
}
const kinds = [['jobTypes', 'job type', checkJobType], ['actions', 'action', checkAction], ['settings', 'setting', checkSetting]];

// One registry from feature modules, each `{ jobTypes, actions, settings }`, after the core entries. A name defined
// twice is refused, whichever modules define it, so no feature silently replaces another's or a core entry.
export function composeRegistry(modules) {
  const registry = { jobTypes: {}, actions: {}, settings: {} };
  for (const module of [core, ...modules]) for (const [part, noun, check] of kinds) {
    for (const [name, definition] of Object.entries(module[part] ?? {})) {
      if (Object.hasOwn(core[part], name) && module !== core) throw new Error(`The ${name} ${noun} is built in.`);
      if (Object.hasOwn(registry[part], name)) throw new Error(`Two modules define the ${name} ${noun}.`);
      if (module !== core) check(name, definition);
      registry[part][name] = definition;
    }
  }
  return registry;
}
export function createRegistry({ jobTypes = {}, actions = {}, settings = {} } = {}) { return composeRegistry([{ jobTypes, actions, settings }]); }

// Map-wide reviews such as Check answers are part of every default registry.
export const defaultRegistry = composeRegistry([
  { jobTypes: mapJobTypes, actions: mapJobActions }, { jobTypes: questionJobTypes, actions: questionActions }, { jobTypes: challengeJobTypes },
  { jobTypes: handoffJobTypes }, { jobTypes: projectBriefJobTypes, actions: projectBriefActions }, { actions: restartActions }, { actions: doneWhenActions },
  { actions: pinnedAnswerActions }, { actions: glossaryActions }, { actions: foldActions }, { actions: goalActions }, { actions: branchRestoreActions },
  { actions: linkActions }, { actions: libraryActions }, { actions: assumptionActions }, { actions: thoughtActions }, { actions: discussionActions },
  { actions: alternativeActions },
]);
