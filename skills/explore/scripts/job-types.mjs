// One registry for the kinds of agent work, the Store actions that need no idea,
// and the shared settings fields. Feature issues register their own entries here
// so features built in parallel share one design.
//
// Job types
//   investigate (built in): today's branch investigation. A job without `type` is one.
//     It is the only type that may change an idea's status, findings, questions,
//     completion or growth history, with one exception: a regenerate-question job's
//     store hook adds its new question to the idea. No other type changes an idea.
//   Other types: { label, target: 'node' | 'map', reason, packet(context), validate(result, context) }
//     reason  the sentence the packet gives as its `reason` (SEC-7): Explore's own words, never the stored job's.
//     glossary: false keeps the map's agreed glossary (K9) out of this type's packets; every other type gets it.
//     goal: false keeps the map's goal (A1: mode, objective, success criteria) out too; every other type gets it,
//             and its packet() gets a `budget` already reduced by its size (packetBudget).
//     packet  returns the type-specific fields of the work packet, including `instruction`. The Store adds the
//             identifying fields and appends searchPrivacy and untrustedUse to the instruction, so write an instruction
//             that reads well followed by them. It also lists in `untrusted` every other field that carries text, as
//             map text (packet-trust.mjs). `budget` is already reduced by the room all of that takes (packetBudget,
//             identityReserve in guidance.mjs), so the type's own fields may use all of it.
//     validate returns the normalized result kept on the job record, or throws a Problem.
//     context is { map, job, node } (node is null for map-level jobs).
//     isStale(context), optional, decides whether a result is stale when it arrives. With `recheck: true` it is
//     asked again whenever the map is shown, so a delivered result can become stale later; that context also has
//     `signatures`, a memo to pass to signatureMatches for the one read (#154).
//     A map-level job has `nodeId: null`.
//     Optional: release({ map, job }) when work stops without a result, and beforeSave(map) to keep the type's own
//     invariants before every save.
//
// Actions: { target: 'node' | 'map', apply({ map, node, input, store }) }
//   Store.action skips the idea lookup only for map-level actions. Every action still
//   needs `expectedRevision` and runs through the Store's serial queue.
//
// Settings fields: { default, validate(value) } stored in the shared `ideas/settings.json`.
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

// Kinds of work Explore no longer offers: no registry may reuse their names, and an old map's queued or running one
// is cancelled when the server starts, so nothing waits on it. Its finished jobs stay in the history. The kinds
// retired-work.mjs handles when a map is read are included; reconsider: Compare with my criteria (#370);
// sort-thoughts: the inbox's agent sort (#371).
export const retiredJobTypes = new Set([...retiredByReading, 'reconsider', 'sort-thoughts']);

export const INVESTIGATE = 'investigate';

const builtInJobTypes = { [INVESTIGATE]: { label: 'Branch investigation', target: 'node' } };
// How long an agent keeps listening for work (K1): the server reads it, so every registry has it.
const builtInSettings = { listenMinutes: listenSetting };
// Settings Explore no longer has. An older settings file may still carry them: they are ignored on read, dropped on
// the next save, and no registry may reuse their names. The research-model hint (Z5) was removed by #372.
export const retiredSettings = new Set(['researchModelHint']);
// Store.action handles these itself; a registry entry may not replace them. The list has drifted from the
// switch in Store.action: 'set-answer-state' and 'answer-later' are handled there but missing here (#197).
const builtInActions = new Set(['activate', 'answer', 'suggest', 'cancel', 'cancel-job', 'accept', 'revise', 'fork-revision', 'position', 'restore-version', 'name-version', 'unname-version', 'change-answer', 'reaffirm', 'clear-finding']);
const targets = new Set(['node', 'map']);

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

export function createRegistry({ jobTypes = {}, actions = {}, settings = {} } = {}) {
  for (const [type, definition] of Object.entries(jobTypes)) {
    if (type === INVESTIGATE) throw new Error('The investigate job type is built in.');
    if (type.length > jobTypeWidth) throw new Error(`Job type ${type} is longer than ${jobTypeWidth} characters, the width its packet's identity is measured at.`);
    if (retiredJobTypes.has(type)) throw new Error(`The ${type} job type was removed; older maps still hold its jobs, so its name may not be reused.`);
    if (!targets.has(definition.target) || typeof definition.packet !== 'function' || typeof definition.validate !== 'function' || !definition.label)
      throw new Error(`Job type ${type} needs a label, a target of node or map, and packet and validate functions.`);
  }
  for (const [type, definition] of Object.entries(actions)) {
    if (builtInActions.has(type)) throw new Error(`The ${type} action is built in.`);
    if (!targets.has(definition.target) || typeof definition.apply !== 'function') throw new Error(`Action ${type} needs a target of node or map and an apply function.`);
  }
  for (const [key, field] of Object.entries(settings)) {
    if (Object.hasOwn(builtInSettings, key)) throw new Error(`The ${key} setting is built in.`);
    if (['version', 'revision', 'expectedRevision', 'unreadable'].includes(key) || retiredSettings.has(key) || typeof field.validate !== 'function' || !('default' in field))
      throw new Error(`Setting ${key} needs a default and a validate function, and may not reuse a reserved name.`);
  }
  return { jobTypes: { ...builtInJobTypes, ...jobTypes }, actions: { ...actions }, settings: { ...builtInSettings, ...settings } };
}

// Map-wide reviews such as Check answers are part of every default registry.
export const defaultRegistry = createRegistry({ jobTypes: { ...mapJobTypes, ...questionJobTypes, ...challengeJobTypes, ...handoffJobTypes, ...projectBriefJobTypes }, actions: { ...mapJobActions, ...questionActions, ...restartActions, ...doneWhenActions, ...pinnedAnswerActions, ...glossaryActions, ...foldActions, ...goalActions, ...branchRestoreActions, ...linkActions, ...libraryActions, ...assumptionActions, ...thoughtActions, ...discussionActions, ...projectBriefActions, ...alternativeActions } });

export function jobTypeOf(job) { return job.type || INVESTIGATE; }
export function isInvestigation(job) { return jobTypeOf(job) === INVESTIGATE; }
