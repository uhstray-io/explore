// Decision records in the Store: the lightweight ADR (F5) and the full process (F6). The adr-draft map job and its review;
// the repository's own folder and template; a record of every saved ADR with its status and sources; guarded status
// changes; gap questions; and update proposals. The only place Explore writes into the user's project outside ideas/ and
// .explore/ is the ADR folder, only from the browser's ADR routes, only bytes the user previewed, and an existing file
// only when Explore created it and it still hashes to what was recorded. Explore never runs Git.
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { textField } from './fields.mjs';
import { packetBudget } from './guidance.mjs';
import { proposalOutdated, outdatedRecords, answerKey } from './map-jobs.mjs';
import { chosenRecords, recordsPacket, citedRecords, editableReview, oneLine } from './record-drafts.mjs';
import { readBriefFile } from './project-brief.mjs';
import { runtimeFolders } from './server-lock.mjs';
import { ADR_DRAFT, maxAdrRecords, adrTitleMax, adrSectionMax, adrFileMax, adrSections, adrName, renderAdr, adrFileText, adrSlug, adrToday } from '../assets/adr.js';
import { ADR_QUESTIONS, ADR_UPDATE, adrSettingsOf, adrRecordsOf, draftSections, parseAdrTemplate, withStatus, changedSources, sourcesOf } from '../assets/adr-process.js';

class AdrProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new AdrProblem(message, status); };
const fail = message => need(false, message);
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
const sectionsOf = map => draftSections(adrSettingsOf(map), adrSections);

// The packet: the chosen records (record-drafts.mjs), the title the user has in mind, the user's answers to the gap
// questions of an earlier draft (their own words, F6), and how to draft, in the template's sections.
const adrPacket = ({ map, job, budget }) => recordsPacket({ map, selection: job.input.selection, budget, tooBig: 'These answers and findings do not fit in one draft. Choose fewer.',
  fields: { ...(job.input.titleHint ? { titleHint: job.input.titleHint } : {}), ...(job.input.notes?.length ? { userNotes: job.input.notes } : {}), sections: sectionsOf(map).map(({ key, heading }) => ({ key, heading })), resultFormat: resultFormat(map), instruction } });
const resultFormat = map => ({ title: `one line, at most ${adrTitleMax} characters`, ...Object.fromEntries(sectionsOf(map).map(({ key, heading }) => [key, `Markdown for "${heading}"`])),
  refs: [{ nodeId: 'from records', questionId: 'from records, for an answer' }], limits: `each section at most ${adrSectionMax} characters, and any may be left out; at least one ref, each a record you were given` });
const instruction = 'Draft an architecture decision record from these records alone: the user\'s saved answers, the findings of explored ideas, and userNotes (the user\'s own answers to questions about gaps in an earlier draft). Do no new research. Write each section in sections, by its key, where the records give it. Where the user never gave a reason, write "Not recorded"; never invent one. Cite every record you rely on in refs. You only draft: never write the file; the user edits, accepts and saves it.';

function validateAdr(result, { map, job }) {
  const sections = sectionsOf(map), keys = sections.map(({ key }) => key);
  const extra = Object.keys(result).filter(key => !['title', ...keys, 'refs'].includes(key));
  need(!extra.length, `An ADR draft returns a title, its sections (${keys.join(', ')}) and refs; remove ${extra.join(', ')}.`);
  const title = oneLine(result.title, 'Title', adrTitleMax, fail);
  const required = new Set(sections.length === adrSections.length && sections.every((section, i) => section.key === adrSections[i][0]) ? ['context', 'decision', 'consequences'] : []);
  const fields = Object.fromEntries(sections.map(({ key, heading }) => [key, textField(result[key], heading, adrSectionMax, fail, { optional: !required.has(key) })]).filter(([, value]) => value));
  return { title, ...fields, refs: citedRecords(result.refs, job, fail) };
}

export const adrJobTypes = {
  [ADR_DRAFT]: {
    label: 'Draft an ADR', target: 'map',
    reason: 'The user asked for an architecture decision record drafted from chosen answers and findings.',
    prepare: ({ map, input }) => {
      const selection = chosenRecords(map, input.selection, { max: maxAdrRecords }), titleHint = oneLine(input.titleHint, 'Title', adrTitleMax, fail, { optional: true });
      const notes = input.fromItem === undefined ? [] : answeredGaps(map, input.fromItem), supersedes = input.supersedes === undefined ? null : recordOf(map, input.supersedes).id;
      adrPacket({ map, job: { input: { selection, titleHint, notes } }, budget: packetBudget(map) }); // Refuses a choice that cannot fit, before anything is queued.
      return { selection, ...(titleHint ? { titleHint } : {}), ...(notes.length ? { notes } : {}), ...(supersedes ? { supersedes } : {}) };
    },
    packet: adrPacket,
    validate: validateAdr,
    isStale: ({ map, job }) => proposalOutdated(map, { included: job.included }),
    outdatedRecords,
    // One editable item: the record as Explore renders it, in the template's sections, noting the template it used.
    store: ({ map, job, result, stale, makeId, at }) => {
      const template = adrSettingsOf(map).template;
      map.proposals = [...(map.proposals || []), { id: makeId('proposal'), jobId: job.id, type: ADR_DRAFT, createdAt: at, included: job.included || [], ...(stale ? { stale: true } : {}),
        items: [{ id: makeId('item'), title: result.title, refs: result.refs, text: renderAdr(map, result, sectionsOf(map)), review: 'unreviewed', ...(template ? { templateSha256: template.sha256 } : {}), ...(job.input.supersedes ? { supersedes: job.input.supersedes } : {}) }] }];
    },
    // Accept or Dismiss, once; accepting saves the user's edited text and writes nothing to the project.
    ...editableReview({ name: 'The record', max: adrFileMax, bytes: true }),
  },
  // Gap questions (F6): on an accepted draft, the agent asks up to three questions about missing drivers, options, rejected
  // alternatives, consequences or revisit conditions. Kept on the draft, never on an idea, so no branch reopens.
  [ADR_QUESTIONS]: {
    label: 'Questions about an ADR draft', target: 'map',
    reason: 'The user asked which gaps in the reasoning of an ADR draft their answers could fill.',
    prepare: ({ map, input }) => { const { proposal, item } = findItem(map, input); need(item.review === 'accepted', 'Accept the draft first; the questions are about what you accepted.', 409); return { proposalId: proposal.id, itemId: item.id }; },
    packet: ({ map, job }) => { const { item } = findItem(map, job.input); return { draft: item.text.slice(0, 12000), resultFormat: { questions: 'at most 3 strings, each at most 400 characters; an empty list is fine' },
      instruction: 'Read this ADR draft. Ask at most three questions whose answers would fill real gaps in its reasoning: missing decision drivers, options never weighed, why alternatives were rejected, consequences, or when to revisit it. Ask only what the user can answer; an empty list never means the draft is ready. Never answer them yourself.' }; },
    validate: result => {
      need(Object.keys(result).every(key => key === 'questions'), 'Return only questions.');
      const list = result.questions ?? [];
      need(Array.isArray(list) && list.length <= 3, 'Return at most three questions.');
      return { questions: list.map(text => oneLine(text, 'A question', 400, fail)) };
    },
    store: ({ map, job, result, makeId }) => {
      const found = findItem(map, job.input, { quiet: true }); if (!found) return; // The draft went meanwhile.
      found.item.gapQuestions = result.questions.map(text => ({ id: makeId('gap'), text }));
    },
  },
  // Update proposals (F6): an ADR whose sources changed gets a revision the agent proposes from the current file and the
  // changed records, as an editable item. Accepted, it updates a Proposed ADR in place (guarded) or, for an Accepted one,
  // is saved as a successor; accepted reasoning is never rewritten in place.
  [ADR_UPDATE]: {
    label: 'Propose an ADR update', target: 'map',
    reason: 'The records an ADR rests on changed, and the user asked for a proposed update.',
    prepare: async ({ map, input, store }) => {
      const record = recordOf(map, input.adrId), text = await readFile(await recordFile(store.workspace, record), 'utf8');
      need(sha256(text) === record.sha256, `${record.path} was edited outside Explore, so Explore cannot propose an update to it.`, 409);
      const changed = changedSources(map, record.sources, answerKey);
      need(changed.length, 'Nothing this ADR rests on changed.', 409);
      return { adrId: record.id, text: text.slice(0, adrFileMax), selection: changed.map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) })).filter(ref => map.nodes.some(node => node.id === ref.nodeId)) };
    },
    packet: ({ map, job, budget }) => recordsPacket({ map, selection: job.input.selection, budget, tooBig: 'The changed records do not fit in one update.',
      fields: { current: job.input.text, resultFormat: { markdown: `the whole revised record, at most ${adrFileMax} bytes`, refs: [{ nodeId: 'from records', questionId: 'for an answer' }] },
        instruction: 'This ADR rests on records that changed since it was written; they are in records. Propose the whole record revised to fit them, keeping everything still true as written. Do no new research; never invent a reason. Cite the changed records you relied on in refs.' } }),
    validate: (result, { job }) => {
      need(Object.keys(result).every(key => key === 'markdown' || key === 'refs'), 'Return the markdown and refs.');
      return { markdown: textField(result.markdown, 'The revised record', adrFileMax, fail), refs: job.input.selection.length ? citedRecords(result.refs ?? [], job, fail) : [] };
    },
    store: ({ map, job, result, makeId, at }) => {
      const record = adrRecordsOf(map).find(entry => entry.id === job.input.adrId); if (!record) return;
      map.proposals = [...(map.proposals || []), { id: makeId('proposal'), jobId: job.id, type: ADR_UPDATE, createdAt: at, included: job.included || [],
        items: [{ id: makeId('item'), title: record.title, adrId: record.id, refs: result.refs, text: result.markdown, review: 'unreviewed' }] }];
    },
    ...editableReview({ name: 'The revised record', max: adrFileMax, bytes: true }),
  },
};

// Drafts and update proposals, by proposal and item.
function findItem(map, input, { quiet = false, types = [ADR_DRAFT] } = {}) {
  const proposal = (map.proposals ?? []).find(entry => entry.id === input.proposalId && types.includes(entry.type)), item = proposal?.items.find(entry => entry.id === input.itemId);
  if (!item && quiet) return null;
  need(item, 'That draft no longer exists.', 404);
  return { proposal, item };
}
// The user's answers to an earlier draft's gap questions, for the next draft.
function answeredGaps(map, input) {
  const { item } = findItem(map, input ?? {});
  return (item.gapQuestions ?? []).filter(question => question.answer).map(question => ({ question: question.text, answer: question.answer }));
}
function recordOf(map, adrId) {
  const record = adrRecordsOf(map).find(entry => entry.id === adrId);
  need(record, 'That ADR is not recorded in this map.', 404);
  return record;
}
// The record kept, made real for an F5 save that had none (derived on read until now).
function keptRecord(map, record) {
  if (!record.derived) return map.adrs.find(entry => entry.id === record.id);
  const { derived, ...real } = record;
  map.adrs = [...(map.adrs ?? []), real];
  return real;
}

// The ADR folder (docs/adr unless the settings name another), plain folders all the way: never through a link.
const plainKinds = (workspace, directory) => { const parts = directory.split('/'); return Promise.all(parts.map((part, i) => lstat(path.join(workspace, ...parts.slice(0, i + 1))).then(info => (info.isDirectory() && !info.isSymbolicLink() ? 'plain' : 'other'), () => 'missing'))); };
async function adrFolder(workspace, directory) {
  need((await plainKinds(workspace, directory)).every(kind => kind !== 'other'), `${directory}/ must be a plain folder in this workspace, not a link or a file.`);
  return path.join(workspace, ...directory.split('/'));
}
// The file: only its name comes from the request, and it lands directly in the folder.
function adrTarget(folder, relative, directory) {
  const name = adrName(relative, directory);
  need(name, `Save under ${directory}/ as NNNN-name.md: four digits, then lowercase letters, digits and hyphens, at most 60.`);
  const target = path.join(folder, name);
  need(path.dirname(target) === folder, `Save under ${directory}/ only.`);
  return target;
}
async function nextNumber(folder) {
  const names = await readdir(folder).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  return Math.min(9999, Math.max(0, ...names.map(name => /^(\d{4})-/.exec(name)?.[1]).filter(Boolean).map(Number)) + 1);
}
const exists = file => lstat(file).then(() => true, () => false);
// A folder an ADR may live in: relative, inside the workspace, never Explore's runtime (under either name), Git's folder
// or ideas/, however their names are cased or end.
const plainFolder = value => /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(value) && !value.split('/').some(part => part === '.' || part === '..');
const neverHere = new Set([...runtimeFolders, '.git']);
const ownFolder = value => value.split('/').some((part, i) => { const name = part.toLowerCase().replace(/[. ]+$/, ''); return neverHere.has(name) || (i === 0 && name === 'ideas'); });
function directoryOf(value) {
  const directory = oneLine(value ?? 'docs/adr', 'The ADR folder', 120, fail).replace(/\\/g, '/').replace(/\/+$/, '');
  need(plainFolder(directory), 'Name a folder inside the workspace, such as docs/adr.');
  need(!ownFolder(directory), 'Decision records live outside Explore\'s own folders and Git\'s.');
  return directory;
}
// A recorded ADR's file. Its path comes from map.json, which a collaborator may have written, so it is checked as a save
// is: NNNN-name.md directly in a folder an ADR may live in, through plain folders, and a plain file. Resolves its full path.
async function recordFile(workspace, record) {
  const directory = typeof record.path === 'string' ? record.path.split('/').slice(0, -1).join('/') : '';
  const name = plainFolder(directory) && !ownFolder(directory) ? adrName(record.path, directory) : null;
  need(name, `${String(record.path).slice(0, 120)} is not where Explore saves decision records, so it is never read or changed.`, 409);
  const full = path.join(await adrFolder(workspace, directory), name), info = await lstat(full).catch(() => null);
  need(info?.isFile() && !info.isSymbolicLink(), `${record.path} is not there any more; nothing was written.`, 409);
  return full;
}
// A guarded write over a file Explore created: only while it still hashes to `expected`, and only the given bytes.
async function guardedWrite(workspace, record, expected, bytes) {
  const file = await recordFile(workspace, record), current = await readFile(file, 'utf8');
  need(sha256(current) === expected, `${record.path} was edited outside Explore; nothing was written. Both versions are shown: decide what to keep there yourself.`, 409);
  await writeFile(file, bytes, 'utf8');
}

export const adrActions = {
  // The folder and the template, read from the workspace through the one safe reader; its example text is never kept.
  'set-adr-settings': { target: 'map', apply: async ({ map, input, store }) => {
    const directory = directoryOf(input.directory);
    let template = null;
    if (input.templatePath) {
      const file = await readBriefFile(store.workspace, input.templatePath).catch(error => fail(`The template cannot be used: ${error.message}`));
      const parsed = parseAdrTemplate(file.text);
      need(parsed.headings.length, 'The template has no ## headings, so there are no sections to fill.');
      template = { path: file.path, sha256: file.sha256, headings: parsed.headings };
    }
    map.adr = { version: 1, directory, template };
    store.event(map, 'adr-settings-changed', map.rootId, template ? `${directory}, template ${template.path}` : directory);
  } },
  // An answer to one of a draft's gap questions: the user's own text, kept on the draft, never on an idea.
  'answer-adr-question': { target: 'map', apply: ({ map, input, store }) => {
    const { item } = findItem(map, input), question = (item.gapQuestions ?? []).find(entry => entry.id === input.questionId);
    need(question, 'That question no longer exists.', 404);
    question.answer = textField(input.answer, 'Your answer', 4000, fail);
    store.event(map, 'adr-question-answered', null, question.id);
  } },
  // Save an accepted draft (or an accepted update to an accepted ADR, as its successor) to the ADR folder: only from the
  // browser's Save file, only the previewed bytes, only to a new file. Records the ADR with the sources it rests on.
  'adr-save': { target: 'map', apply: async ({ map, input, store, file }) => {
    need(file?.workspace, 'Only Save file in the browser writes a decision record.', 403);
    const { proposal, item } = findItem(map, input, { types: [ADR_DRAFT, ADR_UPDATE] });
    need(item.review === 'accepted', 'Accept the draft before saving it.', 409);
    need(!item.file, `This record was already saved to ${item.file?.path}.`, 409);
    const supersedes = item.supersedes ?? (proposal.type === ADR_UPDATE ? item.adrId : null);
    if (proposal.type === ADR_UPDATE) need(recordOf(map, item.adrId).status === 'accepted', 'A Proposed ADR is updated in place, not saved as a new one.', 409);
    const { directory } = adrSettingsOf(map), folder = await adrFolder(file.workspace, directory), target = adrTarget(folder, input.path, directory), bytes = adrFileText(item.text, adrToday());
    need(Buffer.byteLength(bytes, 'utf8') <= adrFileMax, 'The record must be at most 64 KiB.');
    need(input.sha256 === sha256(bytes), 'The record changed since you previewed it. Preview it again, then save.', 409);
    await mkdir(folder, { recursive: true }); // Created only on a confirmed save.
    let handle;
    try { handle = await open(target, 'wx'); }
    catch (error) { need(error.code !== 'EEXIST', `A file is already at ${input.path}; nothing was written. Choose another number.`, 409); fail(`The file could not be written (${error.code ?? 'error'}). Nothing was saved.`); }
    let made = null;
    const takeBack = async () => { const now = await lstat(target, { bigint: true }).catch(() => null); if (made && now?.isFile() && now.ino === made.ino && now.dev === made.dev) await unlink(target).catch(() => {}); };
    try {
      made = await handle.stat({ bigint: true });
      await handle.writeFile(bytes, 'utf8'); await handle.close();
      need((await plainKinds(file.workspace, directory)).every(kind => kind === 'plain'), `${directory}/ changed while saving; nothing was saved.`);
    } catch (error) { await handle.close().catch(() => {}); await takeBack(); throw error; }
    const at = new Date().toISOString();
    item.file = { path: input.path, sha256: input.sha256, savedAt: at };
    map.adrs = [...(map.adrs ?? []), { id: `adr-${proposal.id.slice(9)}-${item.id.slice(5)}`, number: Number(/(\d{4})-[^/]*\.md$/.exec(input.path)[1]), title: item.title, path: input.path, sha256: input.sha256, status: 'proposed',
      statusHistory: [{ status: 'proposed', at }], sources: sourcesOf(proposal.included),
      proposalId: proposal.id, ...(supersedes ? { supersedes } : {}) }];
    store.event(map, 'adr-saved', null, input.path);
    return takeBack;
  } },
  // Accept or deprecate an ADR: only its Status line and status history change, in a file Explore created whose bytes
  // still hash to the record. Accepting a successor marks what it supersedes "Superseded by NNNN", the same way. A record
  // deprecated before it was accepted is never accepted later.
  'adr-status': { target: 'map', apply: async ({ map, input, store, file }) => {
    need(file?.workspace, 'Only the browser changes a decision record\'s status.', 403);
    need(input.status === 'accepted' || input.status === 'deprecated', 'Accept or deprecate a record.');
    const record = recordOf(map, input.adrId);
    need(record.status !== 'superseded', 'This record was superseded; it stays as it is.', 409);
    need(record.status !== input.status, `This record is already ${input.status}.`, 409);
    need(!(input.status === 'accepted' && record.status === 'deprecated'), 'A record deprecated before it was accepted is never accepted later.', 409);
    const at = new Date().toISOString(), changes = [{ record, status: input.status, extra: {} }];
    if (input.status === 'accepted' && record.supersedes) {
      const earlier = recordOf(map, record.supersedes);
      if (earlier.status !== 'superseded') changes.push({ record: earlier, status: 'superseded', extra: { supersededBy: String(record.number).padStart(4, '0') } });
    }
    // Every file is checked before any is written, so a refusal writes nothing.
    const planned = [];
    for (const change of changes) {
      const current = await readFile(await recordFile(file.workspace, change.record), 'utf8');
      need(sha256(current) === change.record.sha256, `${change.record.path} was edited outside Explore; nothing was written. Both versions are shown: decide what to keep there yourself.`, 409);
      const history = [...(change.record.statusHistory ?? []), { status: change.status, at, ...change.extra }];
      planned.push({ ...change, history, bytes: withStatus(current, change.status, history, change.extra) });
    }
    need(!input.sha256 || input.sha256 === sha256(planned[0].bytes), 'The record changed since you previewed it. Preview it again.', 409);
    for (const change of planned) {
      await guardedWrite(file.workspace, change.record, change.record.sha256, change.bytes);
      Object.assign(keptRecord(map, change.record), { status: change.status, statusHistory: change.history, sha256: sha256(change.bytes), ...(change.extra.supersededBy ? { supersededBy: record.id } : {}) });
      store.event(map, `adr-${change.status}`, null, change.record.path);
    }
  } },
  // Apply an accepted update to a Proposed ADR in place: the whole file, after the user saw both versions; guarded.
  'adr-apply-update': { target: 'map', apply: async ({ map, input, store, file }) => {
    need(file?.workspace, 'Only the browser applies an update to a decision record.', 403);
    const { item } = findItem(map, input, { types: [ADR_UPDATE] }), record = recordOf(map, item.adrId);
    need(item.review === 'accepted', 'Accept the update before applying it.', 409);
    need(record.status === 'proposed', 'Only a Proposed ADR is updated in place; save the update as a successor instead.', 409);
    const bytes = adrFileText(item.text, adrToday());
    need(input.sha256 === sha256(bytes), 'The update changed since you previewed it. Preview it again.', 409);
    await guardedWrite(file.workspace, record, record.sha256, bytes);
    Object.assign(keptRecord(map, record), { sha256: sha256(bytes), sources: sourcesOf(map.proposals.find(proposal => proposal.items.includes(item))?.included) });
    item.file = { path: record.path, sha256: sha256(bytes), savedAt: new Date().toISOString() };
    store.event(map, 'adr-updated', null, record.path);
  } },
};

// Which records each ADR rests on changed since it was saved, by ADR id, for the app's "Sources changed".
export const adrChanges = map => Object.fromEntries(adrRecordsOf(map).map(record => [record.id, changedSources(map, record.sources, answerKey).map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) }))]).filter(([, changed]) => changed.length));

// What Save file would write: the suggested path (or the one asked about), whether it is free, the exact bytes and their
// SHA-256. Read-only; the folder is not created.
// An accepted update to a Proposed record is applied in place instead: the file now, the file after, and whether it was
// edited outside Explore (then nothing can be written to it).
export async function adrFilePreview(store, workspace, mapId, { proposalId, itemId, path: asked }) {
  const map = await store.get(mapId), { item } = findItem(map, { proposalId, itemId }, { types: [ADR_DRAFT, ADR_UPDATE] });
  need(item.review === 'accepted', 'Accept the draft before saving it.', 409);
  const text = adrFileText(item.text, adrToday()), record = item.adrId ? recordOf(map, item.adrId) : null;
  if (record?.status === 'proposed') { const before = await readFile(await recordFile(workspace, record), 'utf8'); return { path: record.path, inPlace: true, before, edited: sha256(before) !== record.sha256, text, sha256: sha256(text), bytes: Buffer.byteLength(text, 'utf8') }; }
  const { directory } = adrSettingsOf(map), folder = await adrFolder(workspace, directory);
  const suggested = `${directory}/${String(await nextNumber(folder)).padStart(4, '0')}-${adrSlug(item.title)}.md`, chosen = asked ?? suggested;
  return { path: chosen, suggested, free: !(await exists(adrTarget(folder, chosen, directory))), text, sha256: sha256(text), bytes: Buffer.byteLength(text, 'utf8'), ...(item.file ? { saved: item.file } : {}) };
}
// What a status change would write: the file before and after, and the after bytes' SHA-256. Read-only. A file edited
// outside Explore is reported with both versions, and nothing can be written to it.
export async function adrStatusPreview(store, workspace, mapId, { adrId, status }) {
  const map = await store.get(mapId), record = recordOf(map, adrId);
  const before = await readFile(await recordFile(workspace, record), 'utf8');
  const history = [...(record.statusHistory ?? []), { status, at: new Date().toISOString() }], after = withStatus(before, status, history);
  return { path: record.path, before, after, sha256: sha256(after), edited: sha256(before) !== record.sha256 };
}
