import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicJson } from './files.mjs';
import { ensureRuntime, runtimePath } from './server-lock.mjs';

// The work queued in this copy (SEC-5): `.explore/queued.json`, local like claims, so it never travels with a map.
// Only work recorded here is handed to an agent. A queued job that arrives in a pulled, merged or hand-edited map.json
// waits as "Queued in another copy" until the user chooses Run here, because a collaborator's commit must not choose
// what this agent researches or which files it reads. A fresh clone starts empty, and so does a file that cannot be
// read: the user's own work then waits for Run here too, which is safe.
// Each entry keeps a hash of what the job asks for, so a pulled change to a job queued here (its type, idea,
// subject, reason or input) makes it work from another copy again.
const fingerprint = job => createHash('sha256').update(JSON.stringify([job.type ?? null, job.nodeId ?? null, job.subjectId ?? null, job.reason ?? null, job.input ?? null])).digest('hex');
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

export function createQueuedLedger(workspace) {
  const file = path.join(runtimePath(workspace), 'queued.json');
  // Map ID → job ID → fingerprint. Work queued before the file is read is kept beside what the file holds.
  const maps = new Map();
  let loading = null, writing = Promise.resolve(), runtimeReady = null;
  const added = new Set(); // Maps with work recorded since the file was last written.
  const read = async () => {
    let saved = null;
    try { saved = JSON.parse(await readFile(file, 'utf8')); } catch {} // Missing or unreadable: nothing is queued here.
    if (isRecord(saved) && saved.version === 1 && isRecord(saved.maps)) {
      for (const [mapId, jobs] of Object.entries(saved.maps)) {
        if (!isRecord(jobs)) continue;
        const kept = Object.entries(jobs).filter(([, hash]) => typeof hash === 'string');
        if (kept.length) maps.set(mapId, new Map([...kept, ...(maps.get(mapId) ?? [])]));
      }
    }
  };
  const persist = () => {
    const snapshot = { version: 1, maps: Object.fromEntries([...maps].map(([mapId, jobs]) => [mapId, Object.fromEntries(jobs)])) };
    writing = writing.catch(() => {}).then(async () => {
      runtimeReady ??= ensureRuntime(workspace); // The folder ignores itself in Git before anything is written there.
      await runtimeReady;
      await atomicJson(file, snapshot);
    });
    return writing;
  };
  return {
    // Reads the file once; every other call works on what it read.
    load() { loading ??= read(); return loading; },
    // Whether this copy queued `job`, as it is now. Entries from the file count once load() has finished.
    has(mapId, job) { return job?.status === 'queued' && maps.get(mapId)?.get(job.id) === fingerprint(job); },
    // Records a job queued here. It reaches the file with the map's next save (settle).
    add(mapId, job) {
      if (!maps.has(mapId)) maps.set(mapId, new Map());
      maps.get(mapId).set(job.id, fingerprint(job)); added.add(mapId);
    },
    // Keeps only this map's entries for work still queued as recorded, and writes the file when that changed.
    // Called just before the map is saved, so the file never keeps work that has started, finished or been stopped.
    async settle(map) {
      await this.load();
      const jobs = maps.get(map.id);
      if (!jobs) return;
      let changed = added.delete(map.id);
      for (const [jobId, hash] of jobs) {
        const job = map.jobs.find(entry => entry.id === jobId);
        if (job?.status !== 'queued' || fingerprint(job) !== hash) { jobs.delete(jobId); changed = true; }
      }
      if (!jobs.size) maps.delete(map.id);
      if (changed) await persist();
    },
    // Records a job queued elsewhere that the user chose to run here, and writes the file at once.
    async runHere(mapId, job) { await this.load(); this.add(mapId, job); await persist(); },
  };
}
