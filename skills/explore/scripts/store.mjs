import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultRegistry } from './job-types.mjs';
import { claimHashOf, claimRefusal, deliverableAfterRestart, createdByJob, idsIn, addedSince } from './job-claims.mjs';
import { atomicWrite, fingerprintOf } from './files.mjs';
import { createQueuedLedger } from './queued-ledger.mjs';
import { renderViews } from './views.mjs';
import { writeViewFiles, viewFailure, systemCode } from './view-files.mjs';
import { recover } from './startup.mjs';
import { getSettings, updateSettings } from './settings.mjs';
import { projectForClaim } from './project-brief.mjs';
import { hasContent, mapGitStatus } from './git.mjs';
import { Versions, presentationOnly, shouldRecord } from './versions.mjs';
import { isCompleted, isCompletedIn, hasFindingsIn, jobsByNode } from './completion.mjs';
import { normalizeGoal } from './guidance.mjs';
import { includedKey } from './map-jobs.mjs';
import { importMap, recoverCopy, taken } from './transfer.mjs';
import { checkAgainstMap } from './result-checks.mjs';
import { shortId as id, canonical, now } from './fields.mjs';
import { reuseKey, contentKey } from './reuse.mjs';
import { retireRemovedWork } from './retired-work.mjs';
import { signature, signatureMatches } from './neighbourhood.mjs';
import { selectionKey } from './relevance.mjs';
import { Problem, need } from './problem.mjs';
import { mapFolderPattern, maxMapBytes, parseMap, isUnreadable as unreadable } from './map-validation.mjs';
import * as rules from './map-rules.mjs';
import { isInvestigation, jobTypeOf, object, text, validId } from './map-rules.mjs';
import { investigationPacket, typedPacket, validateResult, applyInvestigationResult } from './investigation.mjs';

const changedOutside ='This map changed outside Explore, for example after a pull. Read the updated map, then try again; your text has been kept.';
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
    this.versions = new Versions(this.directory, versionLimits, { currentMap: mapId => this.get(mapId) });
    // Which queued work this copy queued (SEC-5): only that is handed to an agent.
    this.queued = createQueuedLedger(this.workspace);
    // Results refused in a row for each running job (#167), in memory only: a restart starts the count again, and in
    // direct mode (no server running) each command builds a new Store, so there the hint and the cap never trigger.
    this.rejections = new Map();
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
          if (onDisk !== basis) {
            map.revision -= 1;
            throw basis === null ? new Problem('A map with this ID already exists here.', 409, 'map-exists') : new Problem(changedOutside, 409, 'changed-outside');
          }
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
  // Writes the views into the map folder (view-files.mjs). The text last written is remembered (viewTexts), so the next
  // save compares with it; until every write succeeds, the files are the record.
  async project(map, views = this.renderViews(map)) {
    const known = this.viewTexts.get(map.id);
    this.viewTexts.delete(map.id);
    this.viewTexts.set(map.id, await writeViewFiles(path.dirname(this.file(map.id)), map, views, known));
  }
  // The map rules (map-rules.mjs), as Store methods for callers that hold a Store. The rules that release work or
  // queue it use this Store's registry and ledger.
  deactivateOpenWork(map, options) { return rules.deactivateOpenWork(this.registry, map, options); }
  event(map, type, nodeId, detail, extra) { rules.event(map, type, nodeId, detail, extra); }
  affectedBy(map, nodeIds) { return rules.affectedBy(map, nodeIds); }
  flagForReview(node, cause) { rules.flagForReview(node, cause); }
  hasConclusions(map, node) { return rules.hasConclusions(map, node); }
  resetFindings(node, premise) { rules.resetFindings(node, premise); }
  invalidatePremises(map, nodeId, kind) { rules.invalidatePremises(map, nodeId, kind); }
  invalidate(map, ids, cause) { rules.invalidate(map, ids, cause); }
  recordGrowth(map, nodes, edges) { rules.recordGrowth(map, nodes, edges); }
  enqueue(map, node, reason) { return rules.enqueue(this.queued, map, node, reason); }
  jobType(type) { return rules.jobTypeIn(this.registry, type); }
  isComplete(map, node) { return isCompleted(map, node); }
  enqueueJob(map, spec) { return rules.enqueueJob(this, map, spec); }
  node(title, body, kind, parentId, options) { return rules.node(title, body, kind, parentId, options); }
  flagAffected(map, sourceId, kind) { rules.flagAffected(map, sourceId, kind); }
  stopCompletedRepeat(map, node) { rules.stopCompletedRepeat(map, node); }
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
      // Every action, core (core-actions.mjs) or a feature's, is a registry entry: only a map-level one needs no idea.
      const declared = Object.hasOwn(this.registry.actions, input.type) ? this.registry.actions[input.type] : null;
      const mapLevel = declared?.target === 'map';
      const n = mapLevel ? null : map.nodes.find(node => node.id === input.nodeId);
      if (!mapLevel) need(n, 'Node not found.', 404);
      need(declared, 'Unknown action.');
      await declared.apply({ map, node: n, input, store: this, actor });
      return declared.saves === false ? map : this.save(map, { actor });
    }).then(map => ({ map, created: addedSince(map, before) }));
  }
  // The investigation and typed-work packets (investigation.mjs).
  packet(map, job, options) { return investigationPacket(map, job, options); }
  typedPacket(map, job, definition, node, options) { return typedPacket(this, map, job, definition, node, options); }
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
  validateResult(result, map, node) { return validateResult(result, map, node); }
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
      applyInvestigationResult(map, job, n, normalized, { resultSha256, warnings });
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
      need(job.status === 'running',
        'This work was interrupted by a server restart, so it cannot be released, but it can still deliver: run result with its findings, or fail to stop it.',
        409, 'job-interrupted');
      const worker = job.worker;
      const claimed = ['worker', 'claimHash', 'startedAt', 'inputSignature', 'reuseKey', 'included', 'contextSelection', 'contextCharacters', 'guidanceUpdatedAt'];
      for (const key of claimed) delete job[key];
      job.status = 'queued';
      if (isInvestigation(job)) map.nodes.find(n => n.id === job.nodeId).status = 'queued';
      this.queued.add(map.id, job);
      this.rejections.delete(job.id);
      rules.event(map, 'released', job.nodeId, `${worker}; ${job.id}`);
      return this.save(map);
    });
  }
  // Startup: interrupted writes, preserved copies and work a stopped server left running (startup.mjs).
  recover() { return recover(this); }
  // Import (I2), recovery copies (J2) and whether a map ID is in use (transfer.mjs).
  importMap(data, options) { return importMap(this, data, options); }
  recoverCopy(mapId, versionId) { return recoverCopy(this, mapId, versionId); }
  taken(mapId) { return taken(this, mapId); }
  // Shared settings in ideas/settings.json (settings.mjs); a change waits its turn like any other.
  getSettings() { return getSettings(this.directory, this.registry); }
  updateSettings(input) { return this.serial(() => updateSettings(this.directory, this.registry, input)); }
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
