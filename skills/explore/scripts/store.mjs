import { mkdir, readFile, readdir, writeFile, rm, access, stat, lstat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { defaultRegistry, INVESTIGATE, isInvestigation, jobTypeOf, retiredJobTypes, retiredSettings } from './job-types.mjs';
import { applyDoneWhen } from './done-when.mjs';
import { claimHashOf, claimRefusal, deliverableAfterRestart, createdByJob, idsIn, addedSince } from './job-claims.mjs';
import { normalizeDoneWhen, doneWhenMax } from '../assets/done-when.js';
import { atomicWrite, atomicJson, replaceFile, folderRefusal, readPlainFile, refusalText, removeInterruptedWrites } from './files.mjs';
import { createQueuedLedger } from './queued-ledger.mjs';
import { renderViews, isGeneratedNodeView } from './views.mjs';
import { projectForPacket, projectForClaim, projectInstruction, promptedBy } from './project-brief.mjs';
import { hasContent, mapGitStatus } from './git.mjs';
import { topicProfiles, topicProfileLabel } from '../assets/workspace-view.js';
import { Versions, presentationOnly, compareVersion, restorableHash, restorableContent, shouldRecord, snapshotOf, contentHash } from './versions.mjs';
import { answerStates, isOpen, canContinue, hasCurrentAnswer, answeredSince, laterQuestions, replaceAnswer, normalizeQuestion, answerRefusal, answerMax } from '../assets/questions.js';
import { normalizeComparison } from './options.mjs';
import { notesForPacket, notesInstruction } from './thoughts.mjs';
import { downstreamOf } from '../assets/graph.js';
import { normalizeLimitations } from './limitations.mjs';
import { normalizeClaims } from './claims.mjs';
import { addDirection, placeDirection } from './directions.mjs';
import { scenarioForPacket, scenarioInstructions } from './alternatives.mjs';
import { scenarioTag } from '../assets/alternatives.js';
import { isCompleted, hasFindings, isCompletedIn, hasFindingsIn, currentRun, jobsByNode } from './completion.mjs';
import { hypothesisTest, normalizeHypothesisResult, applyHypothesisResult, hypothesisPacket, hypothesisInstruction } from './hypotheses.mjs';
import { newHypothesis, hypothesisOf } from '../assets/hypothesis.js';
import { normalizeAssumptions, assumptionsForPacket } from './assumptions.mjs';
import { normalizeGoal, goalForPacket, goalUse, identityReserve, packetBudget, packetBudgetCharacters } from './guidance.mjs';
import { goalOf } from '../assets/guidance.js';
import { normalizeGlossaryProposals, addProposals, glossaryForPacket, glossaryInstruction, glossaryUse, glossaryRoom } from './glossary.mjs';
import { includedKey } from './map-jobs.mjs';
import { unwrapExport, mapSummary, maxImportIdeas } from './transfer.mjs';
import { questionFeedback } from './question-actions.mjs';
import { checkAgainstMap, existingChild } from './result-checks.mjs';
import { sourceList, rejectUnknownFields, textField, shortId as id, canonical, edgeKey, clipWithHint as clip } from './fields.mjs';
import { reuseKey, contentKey } from './reuse.mjs';
import { resultLimits, investigationResultFormat } from './result-format.mjs';
import { retireRemovedWork } from './retired-work.mjs';
import { searchPrivacy, untrustedUse, trustFields, trustOrdered, investigationReason, typedReason } from './packet-trust.mjs';
import { signature, signatureMatches, nearbyBrief, certaintyFields, ownFindings, sentAnswers } from './neighbourhood.mjs';
import { rankContext, admitContext, selectionKey } from './relevance.mjs';
import { packetSections } from './context.mjs';
import { Problem, need } from './problem.mjs';
import { nodeKinds, semanticRelations, mapFolderPattern, validId as isExploreId, isOpenJob, openJobKey, unreadableMessages, readProblem, readMapFile, maxMapBytes, validateMap, unreadableReasons } from './map-validation.mjs';

const now = () => new Date().toISOString();
// Built-in actions that cover the whole map rather than one idea.
const mapLevelActions = new Set(['cancel-job', 'run-here', 'restore-version', 'name-version', 'unname-version']);
export { isCompleted, hasFindings } from './completion.mjs'; // Kept here too: many modules read them from the Store.
// An idea a restart or restore deleted while work ran: a result's link to it is skipped, not refused.
const onceExisted = (map, id) => !!map.growth?.batches.some(batch => batch.nodeIds?.includes(id));
// A map file the server cannot open, as opposed to one that is missing or a request that is wrong.
const unreadable = error => error instanceof Problem && Object.hasOwn(unreadableMessages, error.code);
export { Problem } from './problem.mjs'; // Kept here too: many modules read it from the Store.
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
export { searchPrivacy } from './packet-trust.mjs'; // Kept here too: tests read it from the Store.
// The investigation instruction (AGENT-24): a short core, then only the clauses whose fields this packet carries, so
// none is a no-op. It is built before trimming, from the node, so a clause stays when its field gives way to the budget.
// It ends with the same two sentences as every packet's: search privacy, then the untrusted notice. Answers also reach
// the packet through `context[].answers` (the root's, the path's and ranked ideas'), so the answer clauses test the
// candidate context too: a fresh child under an answered root still carries Decided/Tentative or superseded answers.
function investigationInstruction(node, packet, feedback, ranked = { required: [], candidates: [] }) {
  const { selected } = packet, questions = selected.questions;
  const contextAnswers = [...ranked.required, ...ranked.candidates].flatMap(({ node: n }) => sentAnswers(n));
  const clauses = ['Explore only the selected branch. Separate evidence from inference. Ask focused questions only when needed. New directions are suggestions, never activated jobs. Return a result in resultFormat through the CLI.'];
  if (questions.some(q => q.answer) || contextAnswers.length) clauses.push('Build on Decided answers, treat Tentative ones as provisional and check Assumptions when they matter.');
  if (questions.some(q => q.supersededAt) || contextAnswers.some(q => q.supersededAt)) clauses.push('Answers marked supersededAt were given for an earlier premise; recheck whether they still apply.');
  if (questions.some(q => q.deferred)) clauses.push('Questions marked deferred are saved for later: work without them and leave them for the user, and do not ask them again.');
  if (feedback || selected.dismissedQuestions || questions.some(q => q.rating)) clauses.push('Ask more like the questions the user rated good; those rated bad and selected.dismissedQuestions show what not to ask, so ask only new questions, not close variants of those.');
  if (node.options?.length || node.limitations?.length || node.claims?.length || node.assumptions?.length) clauses.push('The result replaces selected.options, selected.limitations, selected.claims and selected.assumptions, which the packet shortens: read --section options|limitations|claims|assumptions and resend in full those that still hold.');
  if (selected.doneWhen) clauses.push('selected.doneWhen is the user\'s stopping point for this branch: aim for it, stop when it is met, and say in the summary whether it was met.');
  if (packet.glossary.length) clauses.push(glossaryInstruction);
  if (packet.goal) clauses.push(goalUse);
  if (packet.project) clauses.push(projectInstruction); // G2: the user's approved project brief.
  if (packet.scenario) clauses.push(scenarioInstructions[packet.scenario.role]); // E3: a hypothetical alternative, or the road not chosen.
  if (selected.userNotes) clauses.push(notesInstruction);
  if (selected.hypothesis) clauses.push(hypothesisInstruction);
  return [...clauses, searchPrivacy, untrustedUse].join(' ');
}
const changedOutside ='This map changed outside Explore, for example after a pull. Read the updated map, then try again; your text has been kept.';
export const fingerprintOf = bytes => createHash('sha256').update(bytes).digest('hex');
// A delivered result as received, with keys sorted, so a retry of the same result matches whatever its key order.
const resultHashOf = result => fingerprintOf(canonical(result ?? null));
// Refuses a claim that cannot deliver or fail its job, with job-claims.mjs's reason and code (AGENT-7, AGENT-8).
function checkClaim(map, job, claimKey) {
  const refusal = claimRefusal(map, job, claimKey);
  if (refusal) throw new Problem(refusal.message, refusal.status, refusal.code);
}
// Why a different result for a completed job was refused. True whatever the branch's state, so it names no action
// that state could refuse.
const alreadyCompleted = 'This job was already completed with a different result; this one was not saved.';
const keepsSavedResult = ' The saved result stays; for new scope, propose a child.';
const rejectionHintAfter = 3, maxRejectedResults = 10;
// Reading follows the validator's rules (H1): only the problems it marks unreadable stop a map from opening,
// so listing, recovery and the views can rely on what they get. Explanations never quote the file.
function parseMap(mapId, bytes) {
  const { map, problem } = readMapFile(bytes, mapId);
  need(!problem, unreadableMessages[problem], 409, problem);
  return map;
}
function object(value, field) {
  need(value && typeof value === 'object' && !Array.isArray(value), `${field} must be an object.`);
  return value;
}
// What an investigation result sets on its idea beside the findings: options (C1), limitations (C3), claims (C2) and
// the agent's interpretations (K6).
const resultOwnedFields = ['options', 'optionsLimit', 'recommendation', 'limitations', 'claims', 'assumptions'];
// The Store's text check: fields.mjs's textField, refusing with a Problem. An optional field left out is '', which
// callers store as an empty summary or body; null and '' are still refused, as before.
const text = (value, field, max = 12000, optional = false) => (optional && value === undefined ? '' : textField(value, field, max, message => need(false, message)));
function validId(value) { need(isExploreId(value), 'Invalid identifier.'); return value; }
// The generated view of one idea in a map's nodes/ folder, or null when its ID is not an Explore ID. A pulled
// map.json may carry any string as an ID, and the file must never land outside that folder (SEC-1).
function viewFile(folder, nodeId) {
  const file = path.join(folder, `${nodeId}.md`);
  return isExploreId(nodeId) && path.dirname(file) === folder ? file : null;
}
// The name of a generated idea view in nodes/: what startup sweeps temporary files for.
const viewName = /^node-[a-z0-9-]+\.md$/;
// A name any idea's view may have (an Explore ID and .md): only such a file, carrying the generated-view note, is removed
// as stale.
const isViewName = name => name.endsWith('.md') && isExploreId(name.slice(0, -3));
// Whether a view file already holds exactly this text. Only a plain file of the right size is read: a cloned view that
// is a link, a FIFO or a device (one linked to /dev/zero would never finish) counts as changed, so it is written.
async function viewOnDisk(file, text) {
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.size !== Buffer.byteLength(text)) return false;
  return readFile(file, 'utf8').then(onDisk => onDisk === text, () => false);
}
// Why a map's views could not be written, safe to show anyone: the view that failed, named by its idea, and the
// error's code. Never the error's message, which for a file can hold its absolute path (SEC-12).
function viewFailure(error) {
  if (error?.refused) return `${error.view} is ${refusalText(error.refused)}, so Explore wrote no views into it; replace it with a real folder`;
  const code = systemCode(error);
  if (error?.view) return `${error.view} could not be written${code}`;
  return code ? `a view could not be written${code}` : 'part of this map cannot be shown in its views';
}
const systemCode = error => (typeof error?.code === 'string' && /^E[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : '');
export { atomicJson } from './files.mjs';

export class Store {
  // `onSaved(map)` is told about every saved change, whatever caused it (the server restarts listening windows).
  // `workspace` is the project the maps belong to (the folder holding ideas/ unless given): the project brief (G2) reads its files.
  constructor(directory, { registry = defaultRegistry, versionLimits, onSaved = () => {}, workspace } = {}) {
    this.directory = path.resolve(directory); this.workspace = path.resolve(workspace ?? path.dirname(this.directory)); this.registry = registry; this.tail = Promise.resolve(); this.onSaved = onSaved;
    // Per map: the exact bytes Explore last wrote or adopted, the latest outside change, and a lock
    // that keeps reads and adoption from interleaving with that map's saves.
    this.adopted = new Map(); this.outside = new Map(); this.locks = new Map(); this.basis = new WeakMap();
    // How many events each loaded map had, so a save knows what changed and labels its version.
    this.eventsAtLoad = new WeakMap();
    // Loaded maps whose retired work the read cancelled or emptied (retired-work.mjs).
    this.retired = new WeakSet();
    // Maps whose views the last attempt could not write, with why (viewFailure): listed, so the app and doctor
    // can name them, until a later write succeeds.
    this.viewProblems = new Map();
    // Per map: each node view's text as this Store last wrote or found it on disk, so a save writes only the views
    // that changed (project). Dropped after an outside change, a failed write, or a restart: then the files decide.
    this.viewTexts = new Map();
    // Per map: what the map list and the search for queued work need from it, kept while its map.json is unchanged
    // (CORE-4, #195), and how many times this Store has saved it, so a summary read across a save is not kept.
    this.summaries = new Map(); this.saves = new Map();
    this.versions = new Versions(this.directory, versionLimits);
    // Which queued work this copy queued (SEC-5): only that is handed to an agent.
    this.queued = createQueuedLedger(this.workspace);
    // Results refused in a row for each running job (#167), in memory only: a restart starts the count again, and in
    // direct mode (no server running) each command builds a new Store, so there the hint and the cap never trigger.
    this.rejections = new Map();
    // A preview compares a version with the map as it is now; it writes nothing.
    this.versions.preview = async (mapId, id) => {
      const { version, map } = await this.versions.get(mapId, id);
      let current;
      try { current = await this.get(mapId); }
      catch (error) { if (unreadable(error)) return { version, map, damaged: true, problem: error.code }; throw error; }
      return { version, map, revision: current.revision, queuedCancelled: current.jobs.filter(job => job.status === 'queued').length, ...compareVersion(current, map, isCompleted) };
    };
  }
  serial(work) {
    const result = this.tail.then(work);
    this.tail = result.catch(() => {});
    return result;
  }
  withMapLock(mapId, work) {
    const result = (this.locks.get(mapId) || Promise.resolve()).then(work);
    const tail = result.catch(() => {}); this.locks.set(mapId, tail);
    tail.then(() => { if (this.locks.get(mapId) === tail) this.locks.delete(mapId); });
    return result;
  }
  file(mapId) { return path.join(this.directory, validId(mapId), 'map.json'); }
  async read(mapId) {
    await this.queued.load();
    let bytes;
    try { bytes = await readFile(this.file(mapId)); }
    catch (error) { if (error.code === 'ENOENT') throw new Problem('Map not found.', 404, 'not-found'); throw error; }
    const map = parseMap(mapId, bytes), fingerprint = fingerprintOf(bytes);
    if (retireRemovedWork(map)) this.retired.add(map); // Saved with the map's next change; start-up saves it at once.
    this.basis.set(map, fingerprint); this.eventsAtLoad.set(map, map.history.length);
    return { map, bytes, fingerprint };
  }
  // Reading adopts what is on disk: after a pull or branch switch, that version is the map.
  get(mapId) {
    return this.withMapLock(mapId, async () => { const current = await this.read(mapId); await this.adopt(mapId, current); return current.map; });
  }
  async adopt(mapId, { bytes, fingerprint }) {
    const known = this.adopted.get(mapId);
    this.adopted.set(mapId, { fingerprint, bytes });
    if (!known || known.fingerprint === fingerprint) return; // The first read after start adopts silently.
    this.viewTexts.delete(mapId); // A pull or branch switch brings its own views, so the next write compares with the files.
    if (presentationOnly(known.bytes, bytes)) return; // Pin and archive state alone is not news (I1).
    const change = { at: now(), preserved: null, inGit: false };
    this.outside.set(mapId, change);
    // Keep the version that was replaced as a version, unless version history or Git already has it,
    // so ordinary pulls add no files.
    try {
      const replaced = JSON.parse(known.bytes.toString('utf8'));
      const existing = await this.versions.findContent(mapId, replaced);
      if (existing) change.preserved = existing.id;
      else if (await hasContent(path.dirname(this.file(mapId)), known.bytes)) change.inGit = true;
      else change.preserved = await this.versions.record(replaced, { labels: ['before-outside-change'] });
    } catch {} // Keeping a copy is a courtesy; the read itself must still succeed.
  }
  // Where this map's file stands in Git (H9), from read-only Git. It works for a map that cannot be opened.
  async gitStatus(mapId) {
    const folder = path.dirname(this.file(mapId));
    need((await stat(folder).catch(() => null))?.isDirectory(), 'Map not found.', 404, 'not-found');
    return { ...await mapGitStatus(folder), checkedAt: now() };
  }
  // Copies kept by H3 before version history existed become versions labelled `preserved`.
  async importPreserved(mapId) {
    const dir = path.join(this.directory, mapId, 'preserved');
    let names;
    try { names = (await readdir(dir)).filter(name => name.endsWith('.json')); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const name of names) {
      try {
        const kept = parseMap(mapId, await readFile(path.join(dir, name)));
        const stamp = name.match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/);
        const at = stamp ? `${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}.${stamp[5]}Z` : undefined;
        if (!await this.versions.findContent(mapId, kept)) await this.versions.record(kept, { labels: ['preserved'], at, kept: true });
        if (!await this.versions.findContent(mapId, kept)) return; // Only delete what version history now holds.
      } catch { return; } // Leave the folder for the user if a copy cannot be imported.
    }
    await rm(dir, { recursive: true, force: true });
  }
  tracking(mapId) { return { fingerprint: this.adopted.get(mapId)?.fingerprint ?? null, outsideChange: this.outside.get(mapId) ?? null }; }
  // Every map folder, loaded or with the reason it could not be: one broken map never stops a reader (I1 search).
  // `adopt: false` only reads (J1 statistics): it creates no folder and keeps no version of an outside change.
  async eachMap({ adopt = true } = {}) {
    let entries = [];
    if (adopt) await mkdir(this.directory, { recursive: true });
    try { entries = await readdir(this.directory, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const out = [];
    for (const entry of entries.filter(e => e.isDirectory() && mapFolderPattern.test(e.name))) {
      try { out.push({ id: entry.name, map: adopt ? await this.get(entry.name) : (await this.read(entry.name)).map }); }
      catch (error) { if (!(error instanceof Problem && error.code === 'not-found')) out.push({ id: entry.name, error }); } // A folder left behind by a branch switch is not a map.
    }
    return out;
  }
  // Every map folder with what the list and the search for queued work need from it (`{ id, summary }`), or why it
  // could not be read (`{ id, error }`); `only` limits it to one map. A map whose map.json has the same size,
  // modification time (in nanoseconds) and inode as when it was last summarised is not read again (CORE-4, #195), so
  // an idle poll reads no file. The file is checked before it is read, and any change reads it again through get(),
  // which adopts it, so a pull is still noticed on the next read. A summary read while this Store saved that map is
  // not kept. Unreadable maps are never kept, so a fixed file opens at once.
  async summarise({ only } = {}) {
    await this.queued.load();
    await mkdir(this.directory, { recursive: true });
    let entries = [];
    try { entries = await readdir(this.directory, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const out = [];
    for (const entry of entries.filter(e => e.isDirectory() && mapFolderPattern.test(e.name) && (!only || e.name === only))) {
      const id = entry.name, saves = this.saves.get(id) ?? 0;
      const info = await stat(this.file(id), { bigint: true }).catch(() => null), key = info && `${info.size} ${info.mtimeNs} ${info.ctimeNs} ${info.ino}`;
      const kept = this.summaries.get(id);
      if (key && kept?.key === key) { out.push({ id, summary: kept.summary }); continue; }
      this.summaries.delete(id);
      try {
        const m = await this.get(id);
        const summary = { title: m.title, revision: m.revision, updatedAt: m.updatedAt, fingerprint: this.basis.get(m), count: m.nodes.length,
          needsAnswer: m.nodes.filter(node => node.status === 'awaiting-answer').length, demo: !!m.demo,
          pinned: !!m.library?.pinned, archived: !!m.library?.archived, busy: m.jobs.some(j => j.status === 'queued' || j.status === 'running'),
          changedAt: m.history.at(-1)?.at ?? m.updatedAt, queued: m.jobs.filter(j => j.status === 'queued') };
        if (key && (this.saves.get(id) ?? 0) === saves) this.summaries.set(id, { key, summary });
        out.push({ id, summary });
      } catch (error) { if (!(error instanceof Problem && error.code === 'not-found')) out.push({ id, error }); } // A folder left behind by a branch switch is not a map.
    }
    return out;
  }
  async list() {
    const maps = [], readable = [];
    for (const { id, summary, error } of await this.summarise()) {
      if (error) {
        if (unreadable(error)) { maps.push({ id, unreadable: true, problem: error.code }); continue; }
        throw error;
      }
      const { queued, ...shown } = summary;
      readable.push({ id, ...shown, pending: this.runnableOf(id, queued).length, ...(this.viewProblems.has(id) ? { viewsFailed: true, viewProblem: this.viewProblems.get(id) } : {}) });
    }
    // Pinned maps first, then the most recently changed (I1).
    return [...readable.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.changedAt.localeCompare(a.changedAt)), ...maps];
  }
  // A save writes only over the version its change was based on; otherwise someone changed the file meanwhile.
  // Each content change is recorded as a version just before map.json is replaced; moving ideas and the
  // queue's own bookkeeping are not. `actor` is the contributor who made the change, if known.
  // A map that is not on disk yet (created or imported here): its save refuses to replace any file.
  isNew(map) { this.basis.set(map, null); return map; }
  // `labels` names the change for version history when it is not an event, such as an import.
  async save(map, { actor = null, labels: named } = {}) {
    retireRemovedWork(map); // Work restored or imported from an older Explore, too.
    for (const definition of Object.values(this.registry.jobTypes)) definition.beforeSave?.(map); // Each type's own invariants.
    // Converted on every write, not on read: a restore copies jobs from version files that never pass
    // parseMap, so only this keeps a raw key out of map.json.
    for (const job of map.jobs) if (job.claimKey) { job.claimHash = claimHashOf(job.claimKey); delete job.claimKey; }
    map.revision += 1;
    map.updatedAt = now();
    const events = named ? [] : map.history.slice(this.eventsAtLoad.get(map) ?? 0);
    const labels = named ?? [...new Set(events.map(event => event.type))];
    // The ideas this change was about, so History can name them (#256).
    const nodeIds = [...new Set(events.map(event => event.nodeId).filter(id => typeof id === 'string'))];
    const bytes = Buffer.from(JSON.stringify(map, null, 2) + '\n'), fingerprint = fingerprintOf(bytes);
    if (bytes.length > maxMapBytes) { map.revision -= 1; throw new Problem('This map is too large to save (over 64 MiB). Shorten long text or move part of it into another map.', 413, 'too-large'); }
    let versionError = null;
    await this.withMapLock(map.id, async () => {
      const basis = this.basis.get(map);
      // Checked after the new file is written and synced, just before it replaces the old one.
      await atomicWrite(this.file(map.id), bytes, async () => {
        // A loaded map must still be the file it came from; a new one (null) must find no file at all.
        if (basis !== undefined) {
          let onDisk = null;
          try { onDisk = fingerprintOf(await readFile(this.file(map.id))); } catch (error) { if (error.code !== 'ENOENT') throw error; }
          if (onDisk !== basis) { map.revision -= 1; throw basis === null ? new Problem('A map with this ID already exists here.', 409, 'map-exists') : new Problem(changedOutside, 409, 'changed-outside'); }
        }
      });
      this.adopted.set(map.id, { fingerprint, bytes }); this.basis.set(map, fingerprint); this.eventsAtLoad.set(map, map.history.length);
      this.saves.set(map.id, (this.saves.get(map.id) ?? 0) + 1); this.summaries.delete(map.id);
      // After the map, so a crash between the two leaves new work waiting for Run here, never the reverse. A ledger
      // that cannot be written still holds the work in memory; after a restart it waits for Run here.
      await this.queued.settle(map).catch(() => {});
      this.onSaved(map);
      // Recorded only once the change is saved, so no version ever shows content that was not.
      // A failure to record never rolls back the map; it is reported after the save.
      if (shouldRecord(labels)) { try { await this.versions.record(map, { labels, author: actor?.name, nodeIds }); } catch (error) { versionError = error; } }
    });
    // README.md carries the revision and is written last: a crash here cannot make the views authoritative.
    const viewProblem = await this.writeViews(map);
    if (versionError) throw new Problem(`Map saved, but this version could not be recorded${versionError.refused ? `: ${versionError.message}` : systemCode(versionError)}.`, 500, 'saved');
    if (viewProblem) throw new Problem(`Map revision ${map.revision} was saved, but readable views could not be generated: ${viewProblem}. Reopen the map before retrying.`, 500, 'saved');
    return map;
  }
  // Writes a map's views (project) and returns null, or why they could not be written (viewFailure, safe to show a
  // client). A failure is remembered for list() until a later write succeeds.
  async writeViews(map) {
    let problem = null;
    try { await this.project(map); } catch (error) { problem = viewFailure(error); }
    if (problem) this.viewProblems.set(map.id, problem); else this.viewProblems.delete(map.id);
    return problem;
  }
  // A map built here rather than loaded (a merge, H4) is saved only over the file whose bytes have this fingerprint.
  // Its views are compared with the files, which a Git merge may have left with conflict markers.
  track(map, fingerprint) { this.basis.set(map, fingerprint); this.viewTexts.delete(map.id); }
  // The readable views of a map (scripts/views.mjs), with this Store's rule for a stale result.
  renderViews(map) { const signatures = new Map(); return renderViews(map, { resultIsStale: (shown, job) => this.resultIsStale(shown, job, shown === map ? signatures : undefined) }); }
  // An idea whose ID is not an Explore ID gets no view (validate reports it as invalid-id); the others still do.
  // A write that fails says which view it was (`view`), for viewFailure.
  // A node view is written only when its text changed (CORE-2), so moving one idea changes map.json and README.md
  // alone, and a Git merge conflicts only where content does. The text last written is remembered (viewTexts);
  // without it, as on the first write since start, the file on disk is compared instead, which also replaces views
  // an older Explore stamped with a revision. README.md names the revision and is written last, every time.
  // A map folder or nodes/ that is a link, which a collaborator can commit, is never written through: no view is
  // written and the map is listed with the reason (SEC-2). Each view replaces its file by a rename, so a view
  // file that is a link is replaced, not followed.
  async project(map, views = this.renderViews(map)) {
    const dir = path.dirname(this.file(map.id)), nodes = path.join(dir, 'nodes');
    const naming = view => error => { throw Object.assign(error, { view }); };
    const known = this.viewTexts.get(map.id), written = new Map();
    this.viewTexts.delete(map.id); // Until every write below succeeds, the files are the record.
    for (const [folder, view] of [[dir, 'the map folder'], [nodes, 'the nodes folder']]) {
      const refused = await folderRefusal(folder).catch(naming(view));
      if (refused) throw Object.assign(new Error(`${view} is ${refused}`), { view, refused });
    }
    await mkdir(nodes, { recursive: true }).catch(naming('the nodes folder'));
    for (const [id, text] of views.nodes) {
      const file = viewFile(nodes, id);
      if (!file) continue;
      const same = known ? known.get(id) === text : await viewOnDisk(file, text);
      if (!same) await replaceFile(file, text).catch(naming(`the view of ${id}`));
      written.set(id, text);
    }
    // Views of ideas that no longer exist, after a restart or restore, are removed; map.json is the source. Any Explore
    // ID may name one, not only node-…, but only a file that carries the generated-view note is removed (#152).
    const current = new Set(map.nodes.map(n => `${n.id}.md`));
    for (const name of await readdir(nodes)) {
      if (!isViewName(name) || current.has(name)) continue;
      const head = await readPlainFile(path.join(nodes, name), { head: 8192 });
      if (head && isGeneratedNodeView(head.toString('utf8'))) await rm(path.join(nodes, name), { force: true });
    }
    await replaceFile(path.join(dir, 'README.md'), views.readme).catch(naming('the map’s README'));
    this.viewTexts.set(map.id, written);
  }
  // Stops open work without running anything. An investigation leaves its idea interrupted; other kinds
  // release what they held, so a pending regeneration gives its question back. Returns the stopped jobs.
  // `within`, a Set of idea IDs, limits this to the work and ideas of one branch (E2).
  deactivateOpenWork(map, { error, at, runningOnly = false, within = null } = {}) {
    const inScope = id => !within || within.has(id);
    const stopped = map.jobs.filter(job => (runningOnly ? job.status === 'running' : isOpenJob(job)) && inScope(job.nodeId));
    for (const job of stopped) {
      Object.assign(job, { status: 'interrupted' }, at ? { finishedAt: at } : {}, error ? { error } : {});
      if (!isInvestigation(job)) { this.jobType(jobTypeOf(job))?.release?.({ map, job }); continue; }
      const node = map.nodes.find(n => n.id === job.nodeId);
      if (node) node.status = 'interrupted';
    }
    // Once all open work has stopped, no idea can still be waiting or running.
    if (!runningOnly) for (const node of map.nodes) if (inScope(node.id) && ['queued', 'running'].includes(node.status)) node.status = 'interrupted';
    return stopped;
  }
  event(map, type, nodeId, detail = '', extra = {}) { map.history.push({ at: now(), type, nodeId, detail, ...extra }); }
  affectedBy(map, nodeIds) { return downstreamOf(map, nodeIds); }
  flagForReview(node, { sourceId, kind }) {
    node.stale = true;
    const causes = [...(node.reviewCauses || []), { sourceId, kind, at: now() }];
    if (causes.length > 20) node.earlierCauses = true;
    node.reviewCauses = causes.slice(-20);
  }
  // Findings or a completed run that other work may rely on, and so must be flagged when what it built on changes.
  hasConclusions(map, node) { return hasFindings(map, node) || isCompleted(map, node); }
  // An idea's findings start again from `premise`; its answers and history stay.
  resetFindings(node, premise) {
    Object.assign(node, { prompt: premise, body: premise, summary: premise.slice(0, 600), sources: [], reviewState: 'unreviewed', stale: false });
    if (node.hypothesis?.proposed) node.hypothesis.proposed = null;
    for (const key of ['completedAt', ...resultOwnedFields, 'reviewCauses', 'earlierCauses', 'reaffirmedAt', 'clearedAt', 'replacedBy', 'resolvedBy', 'acceptedAt', 'acceptedBy']) delete node[key];
  }
  invalidatePremises(map, nodeId, kind = 'premise-revised') { this.invalidate(map, this.affectedBy(map, nodeId), { sourceId: nodeId, kind }); }
  // Ideas whose basis changed: findings are flagged, questions asked on the old basis are set aside, and waiting
  // for an answer ends.
  invalidate(map, ids, { sourceId, kind }) {
    const at = now();
    for (const node of map.nodes) if (ids.has(node.id)) {
      if (this.hasConclusions(map, node)) this.flagForReview(node, { sourceId, kind });
      node.contentRevision++;
      for (const question of node.questions) if (!question.supersededAt) question.supersededAt = at;
      if (node.status === 'awaiting-answer') node.status = 'interrupted';
    }
  }
  recordGrowth(map, nodes = [], edges = []) {
    if (!nodes.length && !edges.length) return;
    need(!map.growth || (map.growth.version === 1 && Array.isArray(map.growth.batches)), 'This map uses an unsupported growth history format.', 409);
    const growth = map.growth || { version: 1, batches: [] };
    const knownNodes = new Set(growth.batches.flatMap(batch => batch.nodeIds || []));
    const knownEdges = new Set(growth.batches.flatMap(batch => batch.edges || []).map(edgeKey));
    const addedNodes = nodes.filter(node => { if (knownNodes.has(node.id)) return false; knownNodes.add(node.id); return true; });
    const addedEdges = edges.filter(edge => { const key = edgeKey(edge); if (knownEdges.has(key)) return false; knownEdges.add(key); return true; });
    if (!addedNodes.length && !addedEdges.length) return;
    const at = now();
    const sequence = growth.batches.reduce((last, batch) => Number.isSafeInteger(batch.sequence) ? Math.max(last, batch.sequence) : last, 0) + 1;
    for (const node of addedNodes) node.createdAt = at;
    for (const edge of addedEdges) edge.createdAt = at;
    growth.batches.push({ sequence, at, nodeIds: addedNodes.map(node => node.id), edges: addedEdges.map(({ from, to, type }) => ({ from, to, type })) });
    map.growth = growth;
  }
  enqueue(map, node, reason) {
    need(!isCompleted(map, node), 'This branch is complete. Add a new direction instead.', 409);
    const existing = this.unlessElsewhere(map, map.jobs.find(j => j.nodeId === node.id && isInvestigation(j) && isOpenJob(j)));
    if (existing) return existing;
    const job = { id: id('job'), nodeId: node.id, status: 'queued', reason, createdAt: now() };
    // New work for the branch, such as the user's Retry, ends an interrupted run's chance to deliver (AGENT-8).
    for (const old of map.jobs) if (old.nodeId === node.id && old.interruptedBy === 'restart') { delete old.interruptedBy; delete old.claimHash; }
    map.jobs.push(job); node.status = 'queued'; this.queued.add(map.id, job);
    this.event(map, 'activated', node.id, reason);
    return job;
  }
  jobType(type) { return Object.hasOwn(this.registry.jobTypes, type) ? this.registry.jobTypes[type] : null; }
  isComplete(map, node) { return isCompleted(map, node); }
  // Queues work of a registered type other than investigate. It never changes the idea's status.
  // At most one open job per type, idea (or the whole map) and optional subject such as a question.
  enqueueJob(map, { type, nodeId = null, subjectId = null, reason, input }) {
    const definition = this.jobType(type);
    need(definition && type !== INVESTIGATE, 'Unknown kind of work.');
    need((definition.target === 'map') === (nodeId === null), definition.target === 'map' ? 'This work covers the whole map.' : 'Choose an idea for this work.');
    if (nodeId !== null) need(map.nodes.some(n => n.id === nodeId), 'Node not found.', 404);
    if (subjectId !== null) validId(subjectId);
    const existing = this.unlessElsewhere(map, map.jobs.find(j => isOpenJob(j) && openJobKey(j) === openJobKey({ type, nodeId, subjectId })));
    if (existing) return existing;
    const job = { id: id('job'), type, nodeId, ...(subjectId !== null ? { subjectId } : {}), status: 'queued', reason: text(reason || definition.reason || definition.label, 'Reason', 2000), ...(input !== undefined ? { input } : {}), createdAt: now() };
    map.jobs.push(job); this.queued.add(map.id, job);
    this.event(map, 'job-queued', nodeId, `${definition.label}. ${job.reason}`);
    return job;
  }
  // The open job a request here would repeat, or null. The same work queued in another copy (SEC-5) never stands in
  // for it: that copy's job is cancelled, and the request queues its own. Nothing is released, since the new job holds
  // what the old one did.
  unlessElsewhere(map, existing) {
    if (existing?.status !== 'queued' || this.queued.has(map.id, existing)) return existing ?? null;
    Object.assign(existing, { status: 'cancelled', finishedAt: now(), error: 'Replaced by the same work asked for in this copy.' });
    this.event(map, 'job-cancelled', existing.nodeId ?? null, `${existing.type ?? 'investigate'}; queued in another copy, replaced by the same work asked for here`);
    return null;
  }
  // A new idea, suggested. A hypothesis (K13) gets its record, with how to test it.
  node(title, body, kind = 'research', parentId = null, { test = '' } = {}) {
    return { id: id('node'), title, prompt: body, body, summary: body.slice(0, 600), kind, parentId, status: 'suggested',
      reviewState: 'unreviewed', contentRevision: 1, questions: [], sources: [], stale: false, createdAt: now(), ...(kind === 'hypothesis' ? { hypothesis: newHypothesis(test) } : {}) };
  }
  // A user statement changed what these ideas rest on: the findings of every idea below or depending on `sourceId`
  // need another look; their questions stay. Changing an answer and recording a hypothesis's outcome both do this.
  flagAffected(map, sourceId, kind) {
    for (const id of this.affectedBy(map, sourceId)) { const other = map.nodes.find(node => node.id === id); if (id !== sourceId && other && this.hasConclusions(map, other)) this.flagForReview(other, { sourceId, kind }); }
  }
  create(input) {
    return this.serial(async () => {
      object(input, 'Input');
      const title = text(input.title, 'Title', 100);
      const idea = text(input.idea, 'Idea', 16000);
      const guidance = normalizeGoal(input); // Mode, objective and success criteria (A1), all optional.
      const root = this.node(title, idea, 'idea');
      const map = { schemaVersion: 1, id: id('map'), title, rootId: root.id, revision: 0,
        originalIdea: idea, ...guidance, ...(Object.keys(guidance).length ? { guidanceUpdatedAt: now() } : {}),
        createdAt: now(), updatedAt: now(), nodes: [root], edges: [], jobs: [], history: [], view: { positions: {} } };
      this.recordGrowth(map, [root]);
      this.enqueue(map, root, 'User described a new idea. Identify useful directions and ask focused questions.');
      return this.save(this.isNew(map));
    });
  }
  demo() {
    return this.serial(async () => {
      const root = this.node('An app that works offline', 'Explore a shared field notebook that works without a connection, then synchronizes when the team is back online.', 'idea');
      root.status = 'explored'; root.summary = 'A shared field notebook, wherever the work takes you.';
      const a = this.node('When edits disagree', 'What should happen when two teammates change the same note offline?', 'question', root.id);
      a.status = 'awaiting-answer'; a.questions = [{ id: id('q'), text: 'Should conflicting edits be merged automatically, or should a person choose which version to keep?', answer: null }];
      const b = this.node('What lives on the device?', 'Explore storage, attachments, and what happens when a device runs out of space.', 'research', root.id);
      const c = this.node('The first useful version', 'A notebook that lets one person capture text offline and sync it later.', 'decision', root.id);
      c.status = 'explored'; c.reviewState = 'accepted';
      const d = this.node('A lost device', 'What information needs protection, and can the team revoke access?', 'risk', b.id);
      const nodes = [root, a, b, c, d];
      const map = { schemaVersion: 1, id: id('map'), title: 'An app that works offline', rootId: root.id, revision: 0, demo: true,
        createdAt: now(), updatedAt: now(), nodes, edges: nodes.slice(1).map(n => ({ from: n.parentId, to: n.id, type: 'contains' })),
        jobs: [], history: [], view: { positions: {} } };
      this.recordGrowth(map, nodes, map.edges);
      this.event(map, 'example-created', root.id, 'Illustrative content, not agent research.');
      return this.save(this.isNew(map));
    });
  }
  // Resolves the saved map.
  action(mapId, input, options) { return this.actionWithCreated(mapId, input, options).then(({ map }) => map); }
  // Resolves { map, created }: the map and the ideas and questions the action added (AGENT-26), against the IDs the
  // map held when the action read it.
  // `actor` is { name } from the server's own Git lookup, never from the request body.
  actionWithCreated(mapId, input, { actor = null } = {}) {
    let before = null;
    return this.serial(async () => {
      object(input, 'Input');
      // An edit made from an outdated view never overwrites a map changed outside Explore, even
      // when the revision numbers happen to match. The browser names the version it shows.
      // Whatever is on disk is adopted first, so a version replaced by a reset or pull is kept.
      const known = this.adopted.get(mapId)?.fingerprint;
      const { map, fingerprint } = await this.withMapLock(mapId, async () => { const current = await this.read(mapId); await this.adopt(mapId, current); return current; });
      before = idsIn(map);
      // A view behind Explore's own save is simply stale; only a different file is an outside change.
      need(input.expectedRevision === map.revision, 'This map changed. Refresh and try again; your text has been kept.', 409, 'revision-conflict');
      need((input.expectedFingerprint ?? known ?? fingerprint) === fingerprint, changedOutside, 409, 'changed-outside');
      const declared = Object.hasOwn(this.registry.actions, input.type) ? this.registry.actions[input.type] : null;
      const mapLevel = mapLevelActions.has(input.type) || declared?.target === 'map';
      const n = mapLevel ? null : map.nodes.find(node => node.id === input.nodeId);
      if (!mapLevel) need(n, 'Node not found.', 404);
      if (declared) { await declared.apply({ map, node: n, input, store: this, actor }); return this.save(map, { actor }); }
      // Run here (SEC-5): the user chooses to run work queued in another copy. Only this copy's ledger changes, so
      // the map is not saved; a later pull that changes the job makes it work from another copy again.
      if (input.type === 'run-here') {
        const job = map.jobs.find(j => j.id === input.jobId);
        need(job, 'Job not found.', 404);
        need(job.status === 'queued', 'Only queued work can be run here.', 409);
        need(this.jobType(jobTypeOf(job)), 'This version of Explore does not know this kind of work. Update Explore to run it.', 409);
        if (!this.queued.has(map.id, job)) await this.queued.runHere(map.id, job);
        return map;
      }
      // Naming a version changes only that version's file, so the map is not saved again.
      if (input.type === 'name-version' || input.type === 'unname-version') {
        await this.withMapLock(map.id, () => this.versions.name(map.id, input.version, input.type === 'name-version' ? input.name : null));
        return map;
      }
      switch (input.type) {
        case 'restore-version': {
          // A restore never starts research. Queued work is cancelled with today's jobs, and work that was
          // active in that version comes back interrupted. Only work already running has to finish first.
          need(!map.jobs.some(job => job.status === 'running'), 'Wait until running work finishes, or stop it, before restoring a version.', 409);
          const { map: snapshot } = await this.versions.get(map.id, input.version);
          need(!readProblem(snapshot, map.id), 'This version is damaged and cannot be restored. Choose another version.', 409);
          need(restorableHash(snapshot) !== restorableHash(map), 'The map already matches this version.', 409);
          const positions = map.view?.positions || {};
          const goalBefore = JSON.stringify(goalOf(map, Infinity));
          Object.assign(map, restorableContent(snapshot));
          if (JSON.stringify(goalOf(map, Infinity)) !== goalBefore) map.guidanceUpdatedAt = now();
          this.deactivateOpenWork(map, { at: now(), error: 'Interrupted by restoring an earlier version. Retry to continue.' });
          // Today's layout wins for ideas that still exist; the event log and growth history only grow.
          map.view = { ...map.view, positions: Object.fromEntries(map.nodes.map(node => [node.id, positions[node.id] ?? snapshot.view?.positions?.[node.id]]).filter(([, point]) => point)) };
          this.event(map, input.undo ? 'change-undone' : 'version-restored', null, input.version);
          break;
        }
        case 'cancel-job': {
          const job = map.jobs.find(j => j.id === input.jobId);
          need(job, 'Job not found.', 404);
          need(!isInvestigation(job), 'Use Stop exploration to stop a branch investigation.', 409);
          need(isOpenJob(job), 'Only queued or running work can be stopped.', 409);
          job.status = 'cancelled'; job.finishedAt = now();
          this.jobType(job.type)?.release?.({ map, job });
          this.event(map, 'job-cancelled', job.nodeId, job.type);
          break;
        }
        case 'activate':
          need(canContinue(n), 'Answer the pending questions before continuing.');
          if (input.doneWhen !== undefined) applyDoneWhen(this, map, n, input.doneWhen);
          this.enqueue(map, n, 'User activated this branch. Explore only this direction.'); break;
        case 'answer': {
          const q = n.questions.find(q => q.id === input.questionId);
          const refusal = answerRefusal({ completed: isCompleted(map, n), question: q ?? null }); // Shared with an answers file's preview (K11).
          if (refusal) throw new Problem(refusal.message, refusal.status, refusal.code);
          const answerState = input.answerState ?? 'tentative';
          need(answerStates.includes(answerState), 'Choose Tentative, Decided or Assumption.');
          q.answer = text(input.answer, 'Answer', answerMax); q.answerState = answerState; q.answeredAt = now(); delete q.deferredAt; n.contentRevision++;
          if (actor?.name) q.answeredBy = { name: actor.name };
          this.event(map, 'answered', n.id, q.id);
          if (canContinue(n)) this.enqueue(map, n, 'User answered the branch questions. Continue this investigation.');
          break;
        }
        // How sure an answer is: an annotation, so it never re-runs research, flags findings or changes content.
        case 'change-answer': {
          need(!isCompleted(map, n), 'This branch is finished, so its answers stay as they are. Try a different answer beside the original instead.', 409);
          const q = n.questions.find(q => q.id === input.questionId);
          need(q && hasCurrentAnswer(q), 'Only a saved, current answer can be changed.', 409);
          const answer = text(input.answer, 'Answer', 12000);
          if (input.answerState !== undefined) need(answerStates.includes(input.answerState), 'Choose Tentative, Decided or Assumption.');
          const answerState = input.answerState ?? q.answerState;
          need(answer !== q.answer || answerState !== q.answerState, 'Nothing changed in this answer.');
          const at = now(), since = answeredSince(q), later = laterQuestions(map, n, q);
          replaceAnswer(q, { answer, answerState, actor, at, mark: input.rerun === false ? { wordingFix: true } : {} });
          if (input.rerun === false) { this.event(map, 'answer-reworded', n.id, q.id); break; } // A wording fix flags, replaces and queues nothing.
          n.contentRevision++; // Work running on this branch, below it or depending on it now delivers a stale result.
          // Findings that relied on the old answer need another look; their questions stay.
          if (hasFindings(map, n) && (!since || map.jobs.some(j => currentRun(n, j) && j.startedAt > since))) this.flagForReview(n, { sourceId: n.id, kind: 'answer-changed' });
          this.flagAffected(map, n.id, 'answer-changed');
          // Open follow-ups asked after the old answer no longer fit it; answered ones keep their answers.
          for (const other of later) if (isOpen(other)) other.supersededAt = at;
          this.event(map, 'answer-changed', n.id, q.id);
          if (canContinue(n)) this.enqueue(map, n, `The user changed their answer to '${q.text.slice(0, 120)}'. Continue from the new answer and ask new follow-ups only where still needed.`);
          break;
        }
        case 'reaffirm': case 'clear-finding': {
          need(n.stale, 'Only a finding flagged for review can be resolved.', 409);
          n.stale = false; delete n.reviewCauses; delete n.earlierCauses;
          if (input.type === 'reaffirm') n.reaffirmedAt = now();
          else Object.assign(n, { reviewState: 'cleared', clearedAt: now() });
          if (actor?.name) n.resolvedBy = { name: actor.name };
          this.event(map, input.type === 'reaffirm' ? 'reaffirmed' : 'cleared', n.id); break;
        }
        case 'set-answer-state': {
          const q = n.questions.find(q => q.id === input.questionId);
          need(q, 'Question not found.', 404);
          need(q.answer && !q.supersededAt, 'Only a saved, current answer has a certainty.', 409);
          need(answerStates.includes(input.answerState), 'Choose Tentative, Decided or Assumption.');
          q.answerState = input.answerState;
          this.event(map, 'answer-state-set', n.id, q.id); break;
        }
        // Answer later: the question stays open and answerable but no longer pauses the branch.
        case 'answer-later': {
          need(!isCompleted(map, n), 'This branch is complete. Add a new direction instead.', 409);
          const q = n.questions.find(q => q.id === input.questionId);
          need(q, 'Question not found.', 404);
          need(isOpen(q), 'Only an open question can be saved for later.', 409);
          q.deferredAt = now();
          this.event(map, 'answer-deferred', n.id, q.id);
          if (canContinue(n)) this.enqueue(map, n, 'The user set the remaining questions aside for later. Continue without them and do not ask them again.');
          break;
        }
        case 'suggest': // A direction, or a hypothesis (K13) whose context is the claim, with how to test it.
          addDirection(this, map, n, { title: text(input.title, 'Title', 100), body: text(input.body, 'Direction', 4000), kind: input.kind, test: input.test }, { detail: 'User added a direction; not yet activated.' }); break;
        case 'cancel':
          need(!isCompleted(map, n), 'This branch is complete and cannot be restarted.', 409);
          need(['queued', 'running'].includes(n.status), 'Only queued or running work can be stopped.', 409);
          for (const j of map.jobs.filter(j => j.nodeId === n.id && isInvestigation(j) && isOpenJob(j))) { j.status = 'cancelled'; j.finishedAt = now(); }
          n.status = 'interrupted'; this.event(map, 'cancelled', n.id); break;
        case 'accept':
          need(n.status === 'explored' && !n.stale, 'Only current findings can be accepted.');
          n.reviewState = 'accepted'; n.acceptedAt = now(); n.acceptedBy = actor?.name ? { name: actor.name } : 'user'; n.contentRevision++;
          this.event(map, 'accepted', n.id); break;
        case 'revise': {
          need(!isCompleted(map, n), 'Keep the completed finding. Use fork-revision to explore a changed premise.', 409);
          const revised = text(input.body, 'Revised idea', 16000);
          this.event(map, 'previous-premise', n.id, n.prompt || n.body);
          this.invalidatePremises(map, n.id);
          this.resetFindings(n, revised);
          this.event(map, 'revised', n.id, 'Dependent conclusions need review.'); break;
        }
        case 'fork-revision': {
          // A different answer is a sibling (fork-alternative, #353); maps from before keep their revisesAnswer children.
          need(input.questionId === undefined, 'Use fork-alternative to try a different answer.');
          need(isCompleted(map, n), 'Revise unfinished work directly; only completed branches need a new investigation.', 409);
          const revised = text(input.body, 'Changed premise', 16000);
          const child = this.node(input.title ? text(input.title, 'Title', 100) : `Changed premise: ${n.title}`.slice(0, 100), revised, hypothesisOf(n) ? 'hypothesis' : 'research', n.id, { test: hypothesisOf(n)?.test ?? '' });
          child.revises = n.id;
          this.invalidatePremises(map, n.id, 'premise-forked');
          placeDirection(this, map, n, child, { event: 'revision-suggested', detail: `Changed premise for ${n.id}; original findings preserved.` });
          if (input.resolveReview === true) {
            Object.assign(n, { stale: false, reviewState: 'cleared', clearedAt: now(), replacedBy: child.id }, actor?.name ? { resolvedBy: { name: actor.name } } : {});
            delete n.reviewCauses; delete n.earlierCauses;
          }
          // The user choosing to explore it is the go-ahead (decision 6b); agents never set start.
          if (input.start === true) this.enqueue(map, child, 'The user explored a changed premise. Explore only this direction.');
          break;
        }
        case 'position':
          need(Number.isFinite(input.x) && Number.isFinite(input.y) && Math.abs(input.x) < 100000 && Math.abs(input.y) < 100000, 'Invalid position.');
          map.view.positions[n.id] = { x: input.x, y: input.y }; break;
        default: throw new Problem('Unknown action.');
      }
      return this.save(map, { actor });
    }).then(map => ({ map, created: addedSince(map, before) }));
  }
  packet(map, job, { claimKey, budget = packetBudgetCharacters, project = projectForPacket(map) } = {}) {
    const node = map.nodes.find(n => n.id === job.nodeId);
    // No file paths: IDs already address `read --map ID --node ID`, and a path costs room that context could use (AGENT-23).
    const selected = { id: node.id, title: node.title, kind: node.kind, stale: !!node.stale, premise: clip(node.prompt || node.body, 2400), summary: node.summary === node.prompt || node.summary === node.body ? '' : clip(node.summary, 700), body: clip(ownFindings(node), 4000),
      questions: node.questions.filter(q => q.answer || !q.supersededAt).slice(-8).map(q => ({ id: q.id, question: clip(q.text, 600), answer: q.answer ? clip(q.answer, 1000) : null, ...certaintyFields(q), ...(q.deferredAt ? { deferred: true } : {}), ...(q.rating ? { rating: q.rating } : {}), ...(q.dismissedAt ? { dismissed: true } : {}), ...(q.changedAt ? { changedAt: q.changedAt, previousAnswer: clip(q.previousAnswers?.at(-1)?.answer ?? '', 300) } : {}), ...(q.supersededAt ? { supersededAt: q.supersededAt } : {}) })),
      sources: node.sources.slice(0, 6),
      ...(node.doneWhen ? { doneWhen: clip(normalizeDoneWhen(node.doneWhen), doneWhenMax) } : {}) }; // The user's stopping point is never trimmed for budget.
    if (node.revisesAnswer) selected.revisesAnswer = { questionId: node.revisesAnswer.questionId, previousAnswer: clip(node.revisesAnswer.previousAnswer, 600), answer: clip(node.revisesAnswer.answer, 600) };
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
      reason: investigationReason(map, node), ...goalForPacket(map), ...project, ...scenarioForPacket(map, node), ...glossaryForPacket(map, node), selected, context: [], omittedContext: 0, questionFeedback: [], omittedFeedback: feedback.omitted,
      retrieval: `Use CLI read --map MAP --node NODE --section ${packetSections} [--query TEXT or --question ID]. Pages return nextOffset and revision; pass both on continuation. Prefer excerpts over whole Markdown files.` };
    packet.instruction = investigationInstruction(node, packet, feedback.items.length > 0, ranked);
    Object.assign(packet, trustFields({ ...packet, omitted: [] }, { provisional: true })); // Measured with the context it may admit.
    // Context is admitted in rank order, and the user's question feedback gives way to it first. The goal is never trimmed.
    Object.assign(packet, admitContext(packet, ranked, { budget, entry, feedback: feedback.items, clipRequired: item => ({ ...item, summary: clip(item.summary, 200), premise: clip(item.premise, 200), answers: item.answers.slice(-1) }),
      bareRequired: ({ id, title, reasons, status, reviewState, stale }) => ({ id, title, reasons, status, reviewState, stale }) }));
    for (const list of ['inferences', 'facts', 'statements']) while (JSON.stringify(packet).length > budget && packet.project?.[list].length) { packet.project[list].pop(); packet.project.omitted++; } // The brief gives way before the branch's own content (G2).
    while (JSON.stringify(packet).length > budget && packet.glossary.length) { packet.glossary.pop(); packet.omittedGlossaryTerms++; } // Unused terms go first.
    if (JSON.stringify(packet).length > budget) { delete selected.options; delete selected.recommendation; delete selected.limitations; delete selected.claims; delete selected.assumptions; } // Trimmed before questions.
    if (JSON.stringify(packet).length > budget) { selected.body = clip(selected.body, 1800); selected.sources = []; selected.questions = selected.questions.slice(-3); }
    while (JSON.stringify(packet).length > budget && selected.userNotes?.length) { selected.userNotes.shift(); selected.omittedNotes = (selected.omittedNotes ?? 0) + 1; } // Before questions.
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
  async typedPacket(map, job, definition, node, { claimKey, budget = packetBudgetCharacters } = {}) {
    const goal = definition.goal === false ? {} : goalForPacket(map);
    const own = packetBudget(map, { goal: definition.goal !== false, budget, reason: typedReason(definition), type: job.type });
    const content = { ...await definition.packet({ map, job, node, store: this, budget: own }), ...goal };
    need(typeof content.instruction === 'string' && content.instruction.trim(), `${definition.label} work has no instruction.`, 500);
    content.instruction = `${content.instruction.trim()}${content.goal ? ` ${goalUse}` : ''}`; // Before the glossary measures its room.
    // Typed work reads the agreed glossary too (K9), unless its type opts out. Like an investigation, the work's own
    // content comes first: the glossary gets only the room left, so it can never cut that content or fail the job.
    // The reason is the type's own sentence (SEC-7); the room counts the notice and list as if the glossary were sent.
    const identity = { mapId: map.id, mapTitle: map.title, mapRevision: map.revision, jobId: job.id, jobType: job.type, claimKey, reason: typedReason(definition) };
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
  // Queued jobs whose type this version of Explore can run; others wait for a newer version.
  // Work queued in another copy is not runnable here until the user chooses Run here (SEC-5).
  runnableQueued(map) { return this.runnableOf(map.id, map.jobs); }
  runnableOf(mapId, jobs) { return jobs.filter(j => j.status === 'queued' && this.jobType(jobTypeOf(j)) && this.queued.has(mapId, j)); }
  // Maps with work this version can run, the one whose oldest queued job was created first leading, ties by map id.
  // Not the library's order: pinning or editing a map must not move its queued work behind other maps' (CORE-11).
  // A job saved without `createdAt` counts as oldest. Unreadable maps are skipped, as `claim` skips them.
  async queuedOldestFirst() {
    const waiting = [];
    for (const { id, summary, error } of await this.summarise()) {
      if (error) { if (unreadable(error)) continue; throw error; }
      const queuedAt = this.runnableOf(id, summary.queued).map(j => j.createdAt ?? '');
      if (queuedAt.length) waiting.push({ id, oldest: queuedAt.sort()[0] }); // ISO timestamps sort as strings.
    }
    const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    return waiting.sort((a, b) => order(a.oldest, b.oldest) || order(a.id, b.id));
  }
  // A save inside claim(): a 'saved' problem means the map and any claim in it were saved and only its views or
  // version failed, so the claim goes on. Returns that problem as a packet warning, or null.
  async saveKeepingSaved(map) {
    try { await this.save(map); return null; }
    catch (error) { if (error instanceof Problem && error.code === 'saved') return { code: 'saved-with-problem', message: error.message }; throw error; }
  }
  // Looking for queued work happens outside the one queue every change waits in, and reads no map that has not
  // changed (CORE-4, #195), so an agent listening for work no longer holds up the user's actions. Only the claim
  // itself takes its turn, re-reading the chosen map. A named map that cannot be summarised is still tried there, so
  // it fails as it always did.
  async claim(worker, mapId) {
    text(worker, 'Worker', 100);
    let maps;
    if (mapId) {
      const [entry] = await this.summarise({ only: validId(mapId) });
      if (entry?.summary ? !this.runnableOf(mapId, entry.summary.queued).length : entry && unreadable(entry.error)) return null;
      maps = [{ id: mapId }];
    } else if (!(maps = await this.queuedOldestFirst()).length) return null;
    return this.serial(async () => {
      for (const item of maps) {
        let map;
        try { map = await this.get(item.id); }
        catch (error) { if (unreadable(error)) continue; throw error; }
        for (const job of this.runnableQueued(map)) {
          if (job.status !== 'queued') continue; // A completed repeat below can cancel later jobs.
          const investigation = isInvestigation(job);
          const definition = this.jobType(jobTypeOf(job)); // runnableQueued already left out work from a newer version.
          const n = job.nodeId ? map.nodes.find(node => node.id === job.nodeId) : null;
          if (definition.target === 'node' && !n) {
            Object.assign(job, { status: 'failed', finishedAt: now(), error: 'Its idea no longer exists.' });
            this.event(map, 'failed', job.nodeId, job.error); await this.saveKeepingSaved(map); continue;
          }
          if (investigation && isCompleted(map, n)) {
            this.stopCompletedRepeat(map, n); await this.saveKeepingSaved(map); continue;
          }
          const claimKey = randomUUID(); // Returned once in the packet; the map keeps only its hash.
          Object.assign(job, { status: 'running', worker, claimHash: claimHashOf(claimKey), startedAt: now(), ...(n ? { inputSignature: signature(map, n) } : {}) });
          let packet;
          try { packet = investigation ? this.packet(map, job, { claimKey, project: await projectForClaim(this, map) }) : await this.typedPacket(map, job, definition, n, { claimKey }); }
          catch (error) {
            Object.assign(job, { status: 'failed', finishedAt: now(), error: error.message }); delete job.claimHash;
            if (investigation) n.status = 'interrupted'; else definition.release?.({ map, job });
            this.event(map, 'failed', job.nodeId, job.error); await this.saveKeepingSaved(map); continue;
          }
          if (investigation) n.status = 'running';
          if (packet[includedKey]) job.included = packet[includedKey]; // What a map job read, for checking its result.
          if (packet[selectionKey]) job.contextSelection = packet[selectionKey]; // Which context an investigation was sent, and why (C13).
          if (definition.reusable && n) job.reuseKey = reuseKey(packet[contentKey]); // What it read, so asking again can reuse it (Z4).
          if (packet.goal && map.guidanceUpdatedAt) job.guidanceUpdatedAt = map.guidanceUpdatedAt; // The goal it was given (A1).
          job.contextCharacters = packet.contextCharacters;
          this.event(map, 'started', job.nodeId, `${worker}; ${investigation ? '' : `${definition.label}; `}context packet ${packet.contextCharacters} characters`);
          // 'saved': the job and its claim are saved and only its views or version failed, so the packet still goes out;
          // throwing would leave the job running with a claim no agent holds.
          try { await this.save(map); }
          catch (error) { if (!(error instanceof Problem && error.code === 'saved')) throw error; packet.warnings = [{ code: 'saved-with-problem', message: error.message }]; }
          packet.mapRevision = map.revision;
          return packet;
        }
      }
      return null;
    });
  }
  // A result may also compare options and recommend one (C1), record conflicts and evidence gaps (C3), and link its key
  // claims to passages of its sources (C2); that stays the agent's judgement.
  // Every structural problem is reported at once with the field it is in (AGENT-4), as `{ code: 'invalid-field', field,
  // message }`, and one Problem carries the list: `result --check` returns it, delivery refuses with it. Each part is
  // checked on its own; a part that rests on another (claims and limitations on the sources and options) is checked
  // only when that one passed, so one mistake is not reported twice.
  validateResult(result, map, node) {
    const errors = [], broken = Symbol('broken');
    // Runs `work` with a `fail(message, field)` that records the problem under `at` (plus the item or field it names)
    // and stops this part. A Problem a helper throws directly is recorded under `at`. Resolves the value, or `broken`.
    const part = (at, work) => {
      const fail = (message, field = '') => { errors.push({ code: 'invalid-field', field: `${at}${!field || field.startsWith('[') ? field : `.${field}`}`, message }); throw broken; };
      try { return work(fail); }
      catch (error) {
        if (error === broken) return broken;
        if (error instanceof Problem && error.status === 400 && !error.errors) { errors.push({ code: 'invalid-field', field: at, message: error.message }); return broken; }
        throw error;
      }
    };
    const fine = (...values) => values.every(value => value !== broken);
    const refuse = () => new Problem(errors.length === 1 ? errors[0].message : `This result has ${errors.length} problems. Nothing was saved; fix each listed item and send the same result command again.`, 400, 'invalid-result', errors);
    if (part('result', () => object(result, 'Result')) === broken) throw refuse();
    part('result', fail => rejectUnknownFields(result, investigationResultFields, fail));
    part('result', () => need(JSON.stringify(result).length <= 150000, 'This result is too large. Shorten the findings, the options, the limitations, the claims or the assumptions.'));
    // Each item of a list on its own, so a mistake in one does not hide one in another.
    const list = (name, label, max, item) => {
      const given = part(name, () => { const value = result[name]; if (value === undefined) return []; need(Array.isArray(value) && value.length <= max, `${label} must be an array of at most ${max} items.`); return value; });
      if (given === broken) return broken;
      const items = given.map((value, i) => part(`${name}[${i}]`, fail => item(value, fail)));
      return fine(...items) ? items : broken;
    };
    const fields = {
      summary: part('summary', () => text(result.summary, 'Summary', resultLimits.summary)), body: part('body', () => text(result.body, 'Findings', resultLimits.body)),
      questions: list('questions', 'Questions', resultLimits.questions, (q, fail) => ({ id: id('q'), ...normalizeQuestion(q, fail), ...promptedBy(map, q?.factIds, message => fail(message, 'factIds')), answer: null })),
      suggestions: list('suggestions', 'Suggestions', resultLimits.suggestions, (s, fail) => {
        object(s, 'Suggestion');
        const kind = nodeKinds.has(s.kind) ? s.kind : 'research';
        return { title: text(s.title, 'Suggestion title', resultLimits.suggestionTitle), body: text(s.body || s.summary, 'Suggestion detail', resultLimits.suggestionBody), kind, ...(kind === 'hypothesis' ? { test: hypothesisTest(s.test, message => fail(message, 'test')) } : {}) };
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
    const comparison = part('options', fail => normalizeComparison(result, fail)), glossary = part('glossary', fail => normalizeGlossaryProposals(result, fail));
    const assumptions = part('assumptions', fail => normalizeAssumptions(result, fail)), hypothesis = part('hypothesis', fail => normalizeHypothesisResult(result, node, fail));
    const checked = fine(fields.sources, comparison) ? { sources: fields.sources, ...comparison } : null;
    const limitations = checked ? part('limitations', fail => normalizeLimitations(result, checked, fail)) : broken;
    const claims = fine(fields.sources) ? part('claims', fail => normalizeClaims(result, { sources: fields.sources }, fail)) : broken;
    if (errors.length) throw refuse();
    const { topicProfile, links, ...rest } = fields;
    return { ...rest, ...topicProfile, links: links.filter(Boolean), ...comparison, ...glossary, ...assumptions, ...limitations, ...claims, ...hypothesis };
  }
  async complete(mapId, jobId, claimKey, result) { return (await this.deliver(mapId, jobId, claimKey, result)).map; }
  // Saves a result and resolves { map, warnings }. An investigation result is first checked against the
  // exploration rules (K3): errors reject it with the claim still valid; warnings are saved as codes on the job.
  deliver(mapId, jobId, claimKey, result) {
    return this.serial(async () => {
      const map = await this.get(mapId);
      const job = map.jobs.find(j => j.id === jobId);
      checkClaim(map, job, claimKey);
      // A retry of the same result must not create duplicate branches or re-run checks: it repeats the saved warning
      // codes. A different result is refused, so an agent never takes revised findings for saved ones. A job
      // completed before results were hashed cannot tell the two apart and keeps the old reply.
      const resultSha256 = resultHashOf(result);
      if (job.status === 'completed') {
        need(!job.resultSha256 || job.resultSha256 === resultSha256, alreadyCompleted + (isInvestigation(job) ? keepsSavedResult : ''), 409, 'already-completed');
        return { map, warnings: job.resultWarnings ?? [], created: createdByJob(map, job), ...(job.resultSha256 ? { repeat: true } : {}) };
      }
      // Results refused in a row (#167): a hint from the third, and none taken after the tenth, so a confused agent
      // stops resending. The job itself is neither failed nor re-queued (#273); `fail` still works.
      const refused = this.rejections.get(job.id) ?? 0;
      need(refused < maxRejectedResults, `This job's results were refused ${refused} times in a row, so no more are taken for this claim. Run fail with what prevents a valid result; the user can Retry it.`, 429, 'too-many-rejections');
      let prepared;
      try {
        prepared = await this.prepareDelivery(map, job, result);
        if (prepared.errors.length) throw new Problem('This result breaks the exploration rules. Fix the listed items and send it again with the same claim.', 400, 'result-checks', prepared.errors);
      } catch (error) {
        if (error instanceof Problem && error.status === 400) {
          this.rejections.set(job.id, refused + 1);
          if (refused + 1 >= rejectionHintAfter) error.message += ` This is refusal ${refused + 1} in a row; after ${maxRejectedResults} no more results are taken. Check the result with result --check, or run fail if the work cannot meet the rules.`;
        }
        throw error;
      }
      this.rejections.delete(job.id);
      const { definition, node: n, normalized, warnings } = prepared;
      if (!isInvestigation(job)) {
        // The result stays on the job record: only investigations change an idea, except that a
        // regenerate-question job's store hook adds its new question to the idea.
        // Like an investigation, work whose idea changed while it ran is kept but marked stale.
        const stale = definition.isStale ? !!definition.isStale({ map, job, node: n }) : !!(job.inputSignature && n && !signatureMatches(map, n, job.inputSignature));
        Object.assign(job, { status: 'completed', finishedAt: now(), result: normalized, resultSha256, stale });
        // A type may record its result for the user to review (map jobs add a proposal); only the regenerate-question
        // type adds to an idea (its new question).
        if (definition.store) definition.store({ map, job, result: job.result, stale, makeId: id, at: now() });
        this.event(map, 'job-result', job.nodeId, `${definition.label}; ${job.id}`);
        return { map: await this.save(map), warnings: [], created: createdByJob(map, job) };
      }
      const stale = !signatureMatches(map, n, job.inputSignature);
      delete job.interruptedBy; // A run interrupted by a restart that delivers anyway is simply completed (AGENT-8).
      Object.assign(job, { status: 'completed', finishedAt: now(), result: normalized, resultSha256, stale }, warnings.length ? { resultWarnings: warnings.map(({ code, field }) => ({ code, field })) } : {});
      if (stale) {
        this.flagForReview(n, { sourceId: n.id, kind: 'result-during-change' }); n.status = 'interrupted';
        this.event(map, 'stale-result', n.id, 'Result retained in job history. A premise changed during research.');
      } else {
        n.summary = normalized.summary; n.body = normalized.body; n.sources = normalized.sources;
        // These belong to the findings: a new result replaces them, and one without them clears them.
        for (const key of resultOwnedFields) { delete n[key]; if (normalized[key] !== undefined) n[key] = normalized[key]; }
        addProposals(map, normalized.glossary, { jobId: job.id, store: this }); // The agent's terms wait for the user.
        applyHypothesisResult(n, normalized, job.id, now()); // A proposed outcome, never the outcome (K13).
        n.questions.push(...normalized.questions.map(q => ({ ...q, askedAt: now(), jobId: job.id }))); n.contentRevision++; n.stale = false; n.reviewState = 'unreviewed';
        n.status = normalized.questions.length ? 'awaiting-answer' : 'explored';
        if (n.status === 'explored') n.completedAt = now();
        const addedNodes = [], addedEdges = [];
        for (const s of normalized.suggestions) {
          if (existingChild(map, n, s.title)) continue; // Reported as existing-branch.
          const child = this.node(s.title, s.body, s.kind, n.id, { test: s.test });
          const edge = { from: n.id, to: child.id, type: 'contains' };
          map.nodes.push(child); map.edges.push(edge);
          addedNodes.push(child); addedEdges.push(edge);
        }
        for (const edge of normalized.links) if (!map.edges.some(e => e.from === edge.from && e.to === edge.to && e.type === edge.type)) {
          const added = { ...edge };
          map.edges.push(added); addedEdges.push(added);
        }
        if (addedNodes.length) job.createdNodeIds = addedNodes.map(node => node.id); // So a repeated delivery names them too (AGENT-26).
        this.recordGrowth(map, addedNodes, addedEdges);
        this.event(map, 'result', n.id, job.id);
      }
      return { map: await this.save(map), warnings, created: createdByJob(map, job) };
    });
  }
  // What delivery and `result --check` share, changing nothing: the job must be running and of a known kind, the
  // result must be well formed (a malformed one throws, as on delivery), and an investigation result is checked
  // against the exploration rules. Resolves { definition, node, normalized, errors, warnings }.
  async prepareDelivery(map, job, result) {
    need(job.status === 'running' || deliverableAfterRestart(map, job), 'This work is no longer running.', 409, 'job-not-running');
    const definition = this.jobType(jobTypeOf(job));
    need(definition, 'This version of Explore does not know this kind of work.', 409);
    const node = job.nodeId ? map.nodes.find(n => n.id === job.nodeId) || null : null;
    if (!isInvestigation(job)) return { definition, node, normalized: await definition.validate(object(result, 'Result'), { map, job, node, store: this }), errors: [], warnings: [] };
    need(!isCompleted(map, node), 'This branch was already completed. Its findings cannot be replaced.', 409);
    const normalized = this.validateResult(result, map, node);
    return { definition, node, normalized, ...checkAgainstMap(normalized, map, node) };
  }
  // `result --check`: every check a delivery would run, against the current map, without saving or touching the job.
  async checkResult(mapId, jobId, claimKey, result) {
    const map = await this.get(mapId), job = map.jobs.find(j => j.id === jobId);
    checkClaim(map, job, claimKey);
    need(job.status !== 'completed', 'This job was already completed; its saved result stays.', 409, 'already-completed');
    try {
      const { errors, warnings } = await this.prepareDelivery(map, job, result);
      return { ok: !errors.length, errors, warnings };
    } catch (error) { // A malformed result is listed like a rule it breaks, never thrown (AGENT-4).
      if (error instanceof Problem && error.code === 'invalid-result') return { ok: false, errors: error.errors, warnings: [] };
      throw error;
    }
  }
  fail(mapId, jobId, claimKey, reason) {
    return this.serial(async () => {
      const map = await this.get(mapId); const j = map.jobs.find(j => j.id === jobId);
      checkClaim(map, j, claimKey);
      need(j.status !== 'completed', 'This job was already completed; its saved result stays.', 409, 'already-completed');
      j.status = 'failed'; delete j.interruptedBy; j.error = text(reason, 'Reason', 2000); j.finishedAt = now();
      this.rejections.delete(j.id);
      const node = isInvestigation(j) ? map.nodes.find(n => n.id === j.nodeId) : null;
      if (node) node.status = 'interrupted';
      if (!isInvestigation(j)) this.jobType(j.type)?.release?.({ map, job: j });
      this.event(map, 'failed', j.nodeId, j.error);
      return this.save(map);
    });
  }
  // `release` (#167): an agent that must stop before delivering hands the job back. It is queued again in this copy,
  // its claim and what the claim recorded cleared, so the next `next` takes it; nothing is marked failed. Only a running
  // job: an interrupted one stays the user's to Retry (#273). checkClaim refuses every other interrupted job, so one
  // that reaches the status check can still deliver after a restart, and is told so rather than to discard its work.
  release(mapId, jobId, claimKey) {
    return this.serial(async () => {
      const map = await this.get(mapId), job = map.jobs.find(j => j.id === jobId);
      checkClaim(map, job, claimKey);
      need(job.status !== 'completed', 'This job was already completed; its saved result stays.', 409, 'already-completed');
      need(job.status === 'running', 'This work was interrupted by a server restart, so it cannot be released, but it can still deliver: run result with its findings, or fail to stop it.', 409, 'job-interrupted');
      const worker = job.worker;
      for (const key of ['worker', 'claimHash', 'startedAt', 'inputSignature', 'reuseKey', 'included', 'contextSelection', 'contextCharacters', 'guidanceUpdatedAt']) delete job[key];
      job.status = 'queued';
      if (isInvestigation(job)) map.nodes.find(n => n.id === job.nodeId).status = 'queued';
      this.queued.add(map.id, job);
      this.rejections.delete(job.id);
      this.event(map, 'released', job.nodeId, `${worker}; ${job.id}`);
      return this.save(map);
    });
  }
  // A save stopped between writing its temporary file and renaming it into place (a killed process, a power
  // loss) leaves `<file>.<uuid>.tmp` beside the file. Called only at startup, under the server lock, so no
  // save can be in flight. Views are written the same way (replaceFile), so README.md and each node view in a
  // nodes/ that is a real folder are swept too; a nodes/ that is a link is never read (SEC-2).
  async removeInterruptedSaves() {
    await removeInterruptedWrites(this.directory, name => name === 'settings.json');
    for (const entry of await readdir(this.directory, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory() && mapFolderPattern.test(entry.name)) {
      const folder = path.join(this.directory, entry.name), nodes = path.join(folder, 'nodes');
      await removeInterruptedWrites(folder, name => name === 'map.json' || name === 'README.md');
      if (await folderRefusal(nodes).catch(() => 'unreadable') === null) await removeInterruptedWrites(nodes, name => viewName.test(name));
      await this.versions.removeInterruptedSaves(entry.name);
    }
  }
  recover() {
    return this.serial(async () => {
      // `ideas/.gitignore` keeps any later temporary files out of commits. It is created once and never changed,
      // and a failure to write it never stops startup.
      await mkdir(this.directory, { recursive: true });
      await writeFile(path.join(this.directory, '.gitignore'), '*.tmp\n', { flag: 'wx' }).catch(() => {});
      await this.removeInterruptedSaves();
      // An unreadable map is listed as such and left untouched. A map whose views cannot be written, or that
      // cannot be checked at all, is listed with viewsFailed. Neither stops the others or startup.
      for (const item of (await this.list()).filter(item => !item.unreadable)) {
        try { await this.recoverMap(item.id); }
        catch (error) {
          // 'saved': the map was saved, and writeViews has recorded any view problem.
          if (!(error instanceof Problem && error.code === 'saved')) this.viewProblems.set(item.id, `start-up could not check it, so its views and any running work were left as they were${systemCode(error)}`);
        }
      }
    });
  }
  async recoverMap(mapId) {
    await this.importPreserved(mapId);
    // Retired work the read just cancelled or emptied is saved now, so no private draft lingers in map.json.
    const map = await this.get(mapId); let changed = this.retired.has(map);
    for (const n of map.nodes) if (isCompleted(map, n) && n.status !== 'explored') {
      this.stopCompletedRepeat(map, n); changed = true;
    }
    // Work of a kind Explore no longer offers is cancelled, so nothing waits on it; its history stays.
    for (const j of map.jobs.filter(j => retiredJobTypes.has(j.type) && isOpenJob(j))) {
      Object.assign(j, { status: 'cancelled', finishedAt: now(), error: 'Explore no longer offers this kind of work.' });
      this.event(map, 'job-cancelled', j.nodeId, j.type); changed = true;
    }
    for (const j of this.deactivateOpenWork(map, { at: now(), runningOnly: true })) {
      changed = true;
      // An investigation keeps its claim and what it read, so the agent can still deliver it (AGENT-8).
      if (isInvestigation(j)) j.interruptedBy = 'restart';
      this.event(map, 'interrupted', j.nodeId, isInvestigation(j) ? 'Server restarted. The agent can still deliver this work if nothing it read changes; otherwise Retry to continue.' : 'Server restarted. Request this work again to continue.');
    }
    if (changed) await this.save(map); else await this.writeViews(map);
  }
  // Import a map (I2). The data is untrusted and never overwrites anything here: an identical map opens the
  // one already here, and a taken ID (even a folder that cannot be opened) is a conflict the user settles by
  // importing a copy. Imported work never runs until the user acts.
  importMap(data, { asCopy = false } = {}) {
    return this.serial(async () => {
      const { map: incoming, exportedAt } = unwrapExport(data, message => { throw new Problem(message); });
      need(!Array.isArray(incoming?.nodes) || incoming.nodes.length <= maxImportIdeas, `This map has more than ${maxImportIdeas} ideas, more than Explore imports.`, 413);
      const problems = validateMap(incoming).errors;
      need(!problems.length, `This map cannot be imported: ${problems.slice(0, 5).map(problem => `${problem.message.replace(/[.]$/, '')} (${problem.code} at ${problem.at})`).join('; ')}${problems.length > 5 ? '; and more' : ''}.`);
      const map = this.asImported(incoming);
      const taken = mapFolderPattern.test(map.id) && await this.taken(map.id);
      if (taken && !asCopy) {
        if (taken.map && contentHash(this.asImported(taken.map)) === contentHash(map)) return { existing: map.id };
        return { conflict: { mapId: map.id, existing: taken.map ? mapSummary(taken.map) : { unreadable: true }, incoming: mapSummary(map) } };
      }
      const saved = asCopy || !mapFolderPattern.test(map.id) ? this.asCopy(map, { suffix: ' (copy)', provenance: { importedFrom: { mapId: incoming.id, revision: incoming.revision, exportedAt } } }) : map;
      return { imported: await this.saveNew(saved, { label: 'map-imported', refusal: 'This map has parts Explore cannot show, so it was not imported.' }) };
    });
  }
  // Copy a saved version out as a new, separate map (J2), even when the map itself cannot be opened. The original
  // folder, its map.json, Markdown and history are never touched; the copy opens only when the user chooses it.
  recoverCopy(mapId, versionId) {
    return this.serial(async () => {
      need(typeof mapId === 'string' && mapFolderPattern.test(mapId), 'Map not found.', 404);
      const { version, map: saved } = await this.versions.get(mapId, versionId);
      // The rule that opens a map, as the list uses: what the list offers can be copied.
      const problem = readProblem(saved, mapId);
      need(!problem, `This version’s map ${unreadableReasons[problem]}, so it cannot be copied.`, 409);
      const map = this.asCopy(this.asImported(saved, { error: 'Recovered while queued or running. Retry to continue.' }), { suffix: ' (recovered)', provenance: { recoveredFrom: { mapId, version: version.id, revision: saved.revision } } });
      return { recovered: await this.saveNew(map, { label: 'map-recovered', refusal: 'This version has parts Explore cannot show, so it was not copied.' }) };
    });
  }
  // A map as an import would store it: without claim data, and with open work stopped but no timestamps added,
  // so the same map compares equal whether it was imported once, twice, or is the one it was exported from.
  asImported(map, { error = 'Imported while queued or running. Retry to continue.' } = {}) {
    const copy = snapshotOf(map);
    this.deactivateOpenWork(copy, { error });
    return copy;
  }
  // A separate copy of a map (I2 import as a copy, J2 recovery): a new ID, a title that says it is a copy within the
  // 100-character limit, and where it came from. Pin and archive state stay with the original.
  asCopy(map, { suffix, provenance }) {
    const { library, ...rest } = map;
    return { ...rest, id: id('map'), title: `${map.title.slice(0, 100 - suffix.length)}${suffix}`, createdAt: now(), ...provenance };
  }
  // Saves a map that is new here, refusing first if its views cannot be generated.
  async saveNew(map, { label, refusal }) {
    try { this.renderViews(map); } catch { throw new Problem(refusal); }
    await this.save(this.isNew(map), { labels: [label] });
    return map.id;
  }
  // Whether a map ID is in use here: { map } when it opens, { map: null } for a folder that exists but cannot
  // be opened, false when it is free.
  async taken(mapId) {
    try { return { map: await this.get(mapId) }; }
    catch (error) {
      if (!(error instanceof Problem)) throw error;
      if (unreadable(error)) return { map: null };
      if (error.code !== 'not-found') return false;
      return access(path.dirname(this.file(mapId))).then(() => ({ map: null }), () => false);
    }
  }
  settingsFile() { return path.join(this.directory, 'settings.json'); }
  // Shared settings live in the repo beside the maps, so everyone who opens it gets the same experience.
  // Fields saved by a newer Explore version are kept when this version saves; retired fields are ignored on read
  // and dropped on the next save.
  async readSettings() {
    const defaults = Object.fromEntries(Object.entries(this.registry.settings).map(([key, field]) => [key, field.default]));
    let raw;
    try { raw = await readFile(this.settingsFile(), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return { saved: {}, settings: { version: 1, revision: 0, ...defaults } }; throw error; }
    let saved = null;
    try { saved = JSON.parse(raw); } catch {}
    const shaped = saved && typeof saved === 'object' && !Array.isArray(saved) && Number.isSafeInteger(saved.revision) && saved.revision >= 0;
    // A newer format is shown as defaults and left alone; only that newer version may change it.
    if (shaped && Number.isSafeInteger(saved.version) && saved.version > 1) return { saved, newer: true, settings: { version: 1, revision: saved.revision, ...defaults, newer: true } };
    if (!shaped || saved.version !== 1) return { saved: {}, settings: { version: 1, revision: 0, ...defaults, unreadable: true } };
    const values = {};
    for (const [key, field] of Object.entries(this.registry.settings)) {
      try { values[key] = Object.hasOwn(saved, key) ? field.validate(saved[key]) : field.default; } catch { values[key] = field.default; }
    }
    return { saved, settings: { version: 1, revision: saved.revision, ...values } };
  }
  async getSettings() { return (await this.readSettings()).settings; }
  updateSettings(input) {
    return this.serial(async () => {
      object(input, 'Settings');
      const { saved, settings, newer } = await this.readSettings();
      need(!newer, 'These settings were saved by a newer version of Explore. Update Explore to change them.', 409);
      need(input.expectedRevision === settings.revision, 'Settings changed. Refresh and try again.', 409);
      const changes = {};
      for (const [key, value] of Object.entries(input)) {
        if (key === 'expectedRevision') continue;
        need(Object.hasOwn(this.registry.settings, key), `Unknown setting: ${key}.`);
        changes[key] = await this.registry.settings[key].validate(value);
      }
      need(Object.keys(changes).length > 0, 'Choose a setting to change.');
      const kept = Object.fromEntries(Object.entries(saved).filter(([key]) => !retiredSettings.has(key)));
      await atomicJson(this.settingsFile(), { ...kept, ...changes, version: 1, revision: settings.revision + 1 });
      return this.getSettings();
    });
  }
  // Exactly what a map job would send the agent, without starting it or any claim data.
  async previewMapJob(mapId, type, selection, options) {
    const map = await this.get(mapId), definition = this.jobType(type);
    need(definition && definition.target === 'map' && typeof definition.prepare === 'function', 'This kind of review cannot be previewed.');
    const job = { id: null, type, input: await definition.prepare({ map, input: { selection, ...(options !== undefined ? { options } : {}) }, store: this }), reason: definition.reason };
    const packet = await this.typedPacket(map, job, definition, null); // A preview is never a claim: no key.
    delete packet.jobId;
    return packet;
  }
  // The map as the browser and CLI see it. Work this version cannot run is marked so nothing waits on it.
  view(map) {
    const signatures = new Map(); // Each neighbourhood is walked once for this view, not once per job (#154).
    const clone = publicMap(map, { resultIsStale: job => this.resultIsStale(map, job, signatures), jobType: type => this.jobType(type), jobTypes: Object.values(this.registry.jobTypes) });
    const elsewhere = new Set(map.jobs.filter(job => job.status === 'queued' && !this.queued.has(map.id, job)).map(job => job.id));
    for (const job of clone.jobs) {
      if (!this.jobType(jobTypeOf(job))) job.unsupported = true;
      // Shown as "Queued in another copy", with Run here (SEC-5). The label is the type's own, never the map's text.
      if (elsewhere.has(job.id)) Object.assign(job, { queuedElsewhere: true, label: this.jobType(jobTypeOf(job))?.label ?? 'Work' });
    }
    return Object.assign(clone, this.tracking(map.id));
  }
  // Whether a delivered result is stale: marked so when it arrived, or, for a type that asks to be rechecked,
  // stale against the map as it is now. The view and the Markdown both use this. `signatures` is an optional memo
  // (see `signature`) shared across one read of this unchanged map.
  resultIsStale(map, job, signatures) {
    if (job.stale) return true;
    const definition = this.jobType(jobTypeOf(job));
    return !!(job.status === 'completed' && definition?.recheck && definition.isStale({ map, job, node: map.nodes.find(n => n.id === job.nodeId) ?? null, signatures }));
  }
  stopCompletedRepeat(map, node) {
    for (const job of map.jobs.filter(j => j.nodeId === node.id && isInvestigation(j) && isOpenJob(j))) {
      job.status = 'cancelled'; job.finishedAt = now(); job.error = 'Completed branches stay complete. Add a new direction.';
    }
    node.status = 'explored';
    this.event(map, 'repeat-stopped', node.id, 'Legacy repeat investigation stopped; saved content and job history preserved.');
  }
}

// `resultIsStale(job)` lets the Store mark results that became stale after they arrived, before the input
// signature it needs is removed.
export function publicMap(map, { resultIsStale = () => false, jobType = type => defaultRegistry.jobTypes[type], jobTypes = Object.values(defaultRegistry.jobTypes) } = {}) {
  const clone = structuredClone(map), ownJobs = jobsByNode(map);
  for (const node of clone.nodes) Object.assign(node, { completed: isCompletedIn(ownJobs(node), node), hasFindings: hasFindingsIn(ownJobs(node), node) });
  for (const job of clone.jobs) { if (resultIsStale(job)) job.stale = true; delete job.claimKey; delete job.claimHash; delete job.inputSignature; delete job.reuseKey; delete job.resultSha256; }
  for (const proposal of clone.proposals || []) { // Each type names the records it read that changed since (F4).
    const changed = jobType(proposal.type ?? 'check-answers')?.outdatedRecords?.(map, proposal);
    proposal.stale = !!proposal.stale || changed?.length > 0;
    if (changed?.length) proposal.changed = changed;
  }
  for (const definition of jobTypes) definition.publicView?.(map, clone); // What a type adds to the app's map (F6: which sources changed).
  return clone;
}
