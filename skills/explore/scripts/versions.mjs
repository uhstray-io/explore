import { readdir, lstat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { atomicJson, folderRefusal, readPlainFile, refusalText, removeInterruptedWrites } from './files.mjs';
import { undoDependencies } from '../assets/workspace-view.js';
import { decodeMap, readProblem } from './map-validation.mjs';

// Version history (E1). Each saved change to a map is one standalone file in the map's folder,
// ideas/<map-id>/versions/<time>-<random>.json, committed with the map so anyone who pulls can
// preview, undo and restore. There is no index file: the list is derived by scanning, so two
// people's histories merge in Git as separate new files without conflicts.
export const versionLimits = { count: 50, bytes: 16 * 1024 * 1024, names: 10 };
const idPattern = /^\d{8}T\d{9}Z-[a-f0-9]{6}$/;
const isVersionFile = name => name.endsWith('.json') && idPattern.test(name.slice(0, -5));
// Saves that only move ideas or keep the queue's own books are not versions of the content.
const bookkeeping = new Set(['started', 'interrupted']);

class VersionProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new VersionProblem(message, status); };

// Fields that change without changing a map's content: the counters every save changes, and pin and archive
// state (I1). Two saved forms that differ only in these are the same map to everyone reading it.
export function presentationOnly(before, after) {
  try {
    const strip = bytes => {
      const { library, revision, updatedAt, view, ...rest } = JSON.parse(Buffer.isBuffer(bytes) ? bytes.toString('utf8') : bytes);
      const { pinnedAnswers, collapsed, ...layout } = view ?? {}; // Pinned answers (Z11) and folds (Z6) are presentation too.
      return JSON.stringify({ ...rest, view: layout });
    };
    return strip(before) === strip(after);
  } catch { return false; }
}
// The map as saved, minus claim data that only works with one machine's running server.
export function snapshotOf(map) {
  const copy = structuredClone(map);
  for (const job of copy.jobs || []) { delete job.claimKey; delete job.claimHash; delete job.inputSignature; delete job.reuseKey; delete job.resultSha256; }
  return copy;
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Identity of a version's content: everything except the counters every save changes.
export function contentHash(map) { const { revision, updatedAt, ...content } = snapshotOf(map); return hash(content); }
// What a restore replaces. The event log and growth history only grow, and today's layout is kept. A map saved
// before the glossary has an empty one. The decision record settings and records an older Explore kept (`adr`, `adrs`)
// are never rewritten, so a restore leaves them as they are.
const restorableFields = ['title', 'originalIdea', 'mode', 'objective', 'successCriteria', 'rootId', 'nodes', 'edges', 'jobs', 'glossary', 'inbox', 'proposals', 'assignments', 'discussions', 'projectBrief'];
const listFields = new Set(['glossary', 'inbox', 'proposals']); // Absent in older maps: restored as empty.
export const restorableContent = map => Object.fromEntries(restorableFields.map(key => [key, listFields.has(key) ? map[key] ?? [] : map[key]]));
export function restorableHash(map) { return hash(restorableContent(snapshotOf(map))); }
export function shouldRecord(labels) { return labels.some(label => !bookkeeping.has(label)); }
// A version file's header, or why no version can be read from it. A damaged file is left alone and never offered.
function readHeader(id, mapId, bytes, size) {
  if (!bytes) return { header: null, problem: 'unreadable' };
  const decoded = decodeMap(bytes);
  if (decoded.problem) return { header: null, problem: decoded.problem };
  const record = decoded.map;
  if (record?.format === 'explore-version' && record.mapId === mapId && record.version !== 1) return { header: null, problem: 'unsupported-version' };
  if (!(record?.format === 'explore-version' && record.version === 1 && record.mapId === mapId && typeof record.at === 'string' && Array.isArray(record.labels) && record.map && Number.isSafeInteger(record.revision)))
    return { header: null, problem: 'invalid-version' };
  const header = describe(id, record, size), problem = readProblem(record.map, mapId);
  return { header: problem ? { ...header, problem } : header, record };
}
const describe = (id, record, bytes) => ({ id, mapId: record.mapId, revision: record.revision, at: record.at, labels: record.labels,
  ...(record.author ? { author: record.author } : {}), ...(record.name ? { name: record.name } : {}), ...(record.checkpoint ? { checkpoint: true } : {}), ...(record.kept ? { kept: true } : {}), ...ideasOf(record), contentHash: record.contentHash, bytes });
// The ideas a version's change was about (#256), named from the version's own snapshot: `ideaCount`, and `ideaTitle` when
// it was one idea. A version from before nodeIds were recorded, or with a malformed list, names none.
function ideasOf(record) {
  const ids = Array.isArray(record.nodeIds) ? [...new Set(record.nodeIds.filter(id => typeof id === 'string'))] : [];
  if (!ids.length) return {};
  const title = ids.length === 1 ? (Array.isArray(record.map?.nodes) ? record.map.nodes : []).find(node => node?.id === ids[0])?.title : null;
  return { ideaCount: ids.length, ...(typeof title === 'string' && title.trim() ? { ideaTitle: title } : {}) };
}

// The versions history may let go of, newest first: unnamed, unimported, beyond the newest `keepNewest` such
// versions, and not one that anyone's Undo depends on (what it walks and what it restores), so letting go of
// them never changes what Undo does. Old contributors keep only their own few versions, not the whole history.
export function removable(versions, { keepNewest }) {
  const kept = new Set();
  for (const author of new Set([null, ...versions.map(version => version.author).filter(Boolean)]))
    for (const version of undoDependencies(versions, author)) kept.add(version.id);
  return versions.filter(version => !version.name && !version.kept).slice(keepNewest).filter(version => !kept.has(version.id));
}

export class Versions {
  // `headers` caches, per history folder, each version file's header (never its map) by path. A scan replaces its
  // folder's entry with exactly the files it found, so files removed outside Explore are let go. At most
  // `folderCap` folders are kept, least recently scanned first. A pass that scans every map in turn would miss
  // on every scan with a cap below a workspace's map count: it is set far above any realistic workspace
  // and only bounds a server left running across very many maps.
  constructor(directory, limits = {}) { this.directory = directory; this.limits = { ...versionLimits, ...limits }; this.headers = new Map(); this.folderCap = 1000; }
  folder(mapId) { return path.join(this.directory, mapId, 'versions'); }
  file(mapId, id) { need(typeof id === 'string' && idPattern.test(id), 'Version not found.', 404); return path.join(this.folder(mapId), `${id}.json`); }
  // Newest first. Files are immutable except for their name, so headers are cached by size and time.
  async scan(mapId) { return (await this.scanAll(mapId)).versions; }
  // Every version file in one pass, cached by size and time: `versions` are the readable ones, each saying whether
  // its map can be used by the rule that opens a map (J2); `rejected` are files no version can be read from, with
  // why. A history folder that is a link is never read, so nothing behind it is listed or removed.
  async scanAll(mapId) {
    let names = [];
    const directory = this.folder(mapId);
    // A missing folder, or one that is a link, has no versions; its cached headers are let go.
    if (!await this.ownFolder(mapId)) { this.headers.delete(directory); return { versions: [], rejected: [] }; }
    try { names = (await readdir(directory)).filter(isVersionFile); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const versions = [], rejected = [], previous = this.headers.get(directory), fresh = new Map();
    for (const name of names) {
      const file = path.join(directory, name), id = name.slice(0, -5);
      let info;
      try { info = await lstat(file); } catch { continue; }
      if (!info.isFile()) continue; // A link or folder is never a version.
      let cached = previous?.get(file);
      if (!cached || cached.mtimeMs !== info.mtimeMs || cached.size !== info.size) {
        // Only the header is kept: the parsed map it came from can be many megabytes and is read again when needed.
        const { header, problem } = readHeader(id, mapId, await readPlainFile(file), info.size);
        cached = { mtimeMs: info.mtimeMs, size: info.size, header, ...(problem ? { problem } : {}) };
      }
      fresh.set(file, cached);
      if (cached.header) versions.push(cached.header); else rejected.push({ id, problem: cached.problem });
    }
    this.headers.delete(directory); // Re-inserted last: the most recently scanned folder.
    if (fresh.size) this.headers.set(directory, fresh);
    for (const oldest of this.headers.keys()) { if (this.headers.size <= this.folderCap) break; this.headers.delete(oldest); }
    return { versions: versions.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)), rejected: rejected.sort((a, b) => b.id.localeCompare(a.id)) };
  }
  // Whether the map's folder and its history folder are real folders or not there yet: one that is a link is never read,
  // so nothing behind it is listed, read or removed.
  async ownFolder(mapId) {
    for (const folder of [path.dirname(this.folder(mapId)), this.folder(mapId)]) if (await folderRefusal(folder).catch(() => 'unreadable')) return false;
    return true;
  }
  // One version file's bytes, or null: read only through real folders and only as a plain file, so a linked history
  // folder or version file, which a collaborator can commit, is never read through (#147).
  async readOwn(mapId, id) { const file = this.file(mapId, id); return await this.ownFolder(mapId) ? readPlainFile(file) : null; }
  // Temporary files from version writes that never finished. Only at startup, when no write is in flight.
  async removeInterruptedSaves(mapId) {
    if (await this.ownFolder(mapId)) await removeInterruptedWrites(this.folder(mapId), isVersionFile);
  }
  async list(mapId) {
    const { versions, rejected } = await this.scanAll(mapId);
    // Versions older than the feature, or tidied away, are not listed; committed ones remain in Git history.
    return { versions: versions.map(({ contentHash, mapId: _, ...version }) => version), unusable: rejected,
      earlierMissing: !versions.length || versions.at(-1).revision > 1, limits: this.limits };
  }
  // One version by the same rule the list uses: what the list does not offer, this refuses.
  async get(mapId, id) {
    const bytes = await this.readOwn(mapId, id);
    const { header, record, problem } = readHeader(id, mapId, bytes, bytes?.length ?? 0);
    need(problem !== 'unsupported-version', 'This version was saved by a newer version of Explore. Update Explore to use it.', 409);
    need(header, 'Version not found.', 404);
    return { version: header, map: record.map };
  }
  async findContent(mapId, map) { const target = contentHash(map); return (await this.scan(mapId)).find(version => version.contentHash === target) || null; }
  // Records the map as it is about to be saved. A snapshot identical to the newest version is not written again.
  // A checkpoint (`name` with `checkpoint: true`) is a version Explore names itself before a branch restart:
  // kept like every named version, and not counted among the names people choose. When the newest
  // version already holds this content and has no name, that version is named instead of copied.
  async record(map, { labels, author, at = new Date().toISOString(), kept = false, name, checkpoint = false, nodeIds = [] } = {}) {
    const content = contentHash(map), versions = await this.scan(map.id), newest = versions[0];
    if (newest?.contentHash === content && !(name && newest.name)) {
      if (name) await this.write(map.id, newest.id, { ...await this.readRecord(map.id, newest.id), name, ...(checkpoint ? { checkpoint: true } : {}) });
      return newest.id;
    }
    const id = `${at.replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}`;
    await this.write(map.id, id, { format: 'explore-version', version: 1, mapId: map.id, revision: map.revision, at,
      ...(author ? { author } : {}), ...(kept ? { kept: true } : {}), ...(name ? { name } : {}), ...(checkpoint ? { checkpoint: true } : {}), labels, ...(nodeIds.length ? { nodeIds } : {}), contentHash: content, map: snapshotOf(map) });
    await this.prune(map.id);
    return id;
  }
  // Keeps every named or imported version, the versions Undo needs, and the newest others within the count and
  // byte limits.
  async prune(mapId) {
    const versions = await this.scan(mapId), allowed = new Set(removable(versions, { keepNewest: 1 }).map(version => version.id));
    let kept = 0, bytes = 0;
    for (const version of versions.filter(version => !version.name && !version.kept)) {
      kept += 1; bytes += version.bytes;
      if ((kept > this.limits.count || bytes > this.limits.bytes) && allowed.has(version.id)) await this.unlinkVersion(mapId, version.id).catch(() => {});
    }
  }
  // Every version file is written here. The map's folder and its versions folder must be real folders (versions/
  // may not exist yet): one that is a link, which a collaborator can commit, is never written through, so no
  // history lands wherever it points (SEC-2). The file itself is replaced by a rename, never followed.
  async write(mapId, id, record) {
    for (const [folder, name] of [[path.dirname(this.folder(mapId)), 'map folder'], [this.folder(mapId), 'versions folder']]) {
      const refused = await folderRefusal(folder);
      if (refused) throw Object.assign(new VersionProblem(`this map's ${name} is ${refusalText(refused)}, so Explore writes no versions into it`, 409), { refused });
    }
    // Compact JSON: a version is read by Explore, not diffed by people, and smaller files keep more Undo depth
    // within the byte limit (CORE-9, #200). Older pretty-printed versions read the same.
    await atomicJson(this.file(mapId, id), record, { compact: true });
  }
  // A listed version's whole record, to rewrite it; one swapped for a link since the scan is not found.
  async readRecord(mapId, id) { const bytes = await this.readOwn(mapId, id); need(bytes, 'Version not found.', 404); return JSON.parse(bytes.toString('utf8')); }
  async unlinkVersion(mapId, id) { const file = this.file(mapId, id); await unlink(file); this.headers.get(this.folder(mapId))?.delete(file); }
  async name(mapId, id, name) {
    const versions = await this.scan(mapId);
    need(versions.some(version => version.id === id), 'Version not found.', 404);
    const record = await this.readRecord(mapId, id);
    if (name === null) delete record.name;
    else {
      need(typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 120, 'A version name must be 1–120 characters.');
      name = name.trim();
      need(!versions.some(version => version.id !== id && version.name === name), 'That name is already used for another version.', 409);
      need((record.name && !record.checkpoint) || versions.filter(version => version.name && !version.checkpoint).length < this.limits.names, `A map can have at most ${this.limits.names} named versions. Remove a name first.`, 409);
      record.name = name;
    }
    delete record.checkpoint; // Once the user names or unnames it, it is theirs.
    await this.write(mapId, id, record);
  }
}

// How many entries of the list `field` differ between two records, added or removed (an edit counts both ways):
// glossary terms, thoughts, requests and discussion threads.
function entryDifference(a, b, field) {
  const entries = map => new Set((map[field] ?? []).map(entry => JSON.stringify(entry)));
  const left = entries(a), right = entries(b);
  return [...right].filter(entry => !left.has(entry)).length + [...left].filter(entry => !right.has(entry)).length;
}
// What restoring `snapshot` would change in `current`, and which finished branches it would reopen.
export function compareVersion(current, snapshot, isCompleted) {
  const index = nodes => new Map(nodes.map(node => [node.id, node]));
  const now = index(current.nodes), then = index(snapshot.nodes);
  const edgeKey = edge => JSON.stringify([edge.from, edge.to, edge.type]);
  const nowEdges = new Set(current.edges.map(edgeKey)), thenEdges = new Set(snapshot.edges.map(edgeKey));
  return {
    counts: {
      nodesAdded: [...then.keys()].filter(id => !now.has(id)).length,
      nodesRemoved: [...now.keys()].filter(id => !then.has(id)).length,
      nodesChanged: [...then.keys()].filter(id => now.has(id) && JSON.stringify(now.get(id)) !== JSON.stringify(then.get(id))).length,
      linksAdded: [...thenEdges].filter(key => !nowEdges.has(key)).length,
      linksRemoved: [...nowEdges].filter(key => !thenEdges.has(key)).length,
      termsChanged: entryDifference(current, snapshot, 'glossary'),
      thoughtsChanged: entryDifference(current, snapshot, 'inbox'), // The inbox (K8), the same way.
      assignmentsChanged: entryDifference(current.assignments ?? {}, snapshot.assignments ?? {}, 'items'), // Requests to look at a branch (H7).
      briefChanged: JSON.stringify(current.projectBrief ?? null) !== JSON.stringify(snapshot.projectBrief ?? null), // The project brief (G2).
      discussionsChanged: entryDifference(current.discussions ?? {}, snapshot.discussions ?? {}, 'threads'), // Comment threads (H6).
      reviewsChanged: entryDifference(current, snapshot, 'proposals'), // Agents' suggestions and the user's reviews of them.
      guidanceChanged: ['mode', 'objective', 'successCriteria'].some(field => (current[field] ?? null) !== (snapshot[field] ?? null)),
    },
    reopened: [...then.keys()].filter(id => now.has(id) && isCompleted(current, now.get(id)) && !isCompleted(snapshot, then.get(id))),
  };
}
