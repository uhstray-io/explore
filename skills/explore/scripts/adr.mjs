// Decision records in the Store: the lightweight ADR (F5) and the full process (F6). The adr-draft, adr-questions and
// adr-update map jobs, the actions on drafts and records, and their previews. Every read and write of a file goes
// through adr-files.mjs: only from the browser's ADR routes, only bytes the user previewed, and an existing file only
// when Explore created it and it still hashes to what was recorded. Explore never runs Git.
import { randomUUID } from 'node:crypto';
import { textField } from './fields.mjs';
import { packetBudget } from './guidance.mjs';
import { proposalOutdated, outdatedRecords } from './map-jobs.mjs';
import { chosenRecords, recordsPacket, citedRecords, editableReview, oneLine } from './record-drafts.mjs';
import { readBriefFile } from './project-brief.mjs';
import { sha256, adrFolder, adrFolderProblem, adrTarget, nextNumber, exists, createRecordFile, readRecord, planRewrites, rewritePreview, commitRewrites } from './adr-files.mjs';
import { ADR_DRAFT, maxAdrRecords, adrTitleMax, adrSectionMax, adrFileMax, renderAdr, adrSlug, adrToday } from '../assets/adr.js';
import { ADR_QUESTIONS, ADR_UPDATE, adrSettingsOf, adrRecordsOf, savedRecord, draftSections, parseAdrTemplate, withStatus, withoutStatusHistory, recordBytes, adrReadiness, readinessSettings, updateRetired, pendingSuccessor } from '../assets/adr-process.js';

class AdrProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new AdrProblem(message, status); };
const fail = message => need(false, message);
const templateSections = map => draftSections(adrSettingsOf(map));

// The packet: the chosen records (record-drafts.mjs), the title the user has in mind, the user's answers to the gap
// questions of an earlier draft (their own words, F6), and how to draft, in the template's sections.
const adrPacket = ({ map, job, budget }) => recordsPacket({ map, selection: job.input.selection, budget, tooBig: 'These answers and findings do not fit in one draft. Choose fewer.',
  fields: { ...(job.input.titleHint ? { titleHint: job.input.titleHint } : {}), ...(job.input.notes?.length ? { userNotes: job.input.notes } : {}), sections: templateSections(map).map(({ key, heading }) => ({ key, heading })), resultFormat: resultFormat(map), instruction } });
const resultFormat = map => ({ title: `one line, at most ${adrTitleMax} characters`, ...Object.fromEntries(templateSections(map).map(({ key, heading, required }) => [key, `Markdown for "${heading}"${required ? ', required' : ''}`])),
  refs: [{ nodeId: 'from records', questionId: 'from records, for an answer' }], limits: `each section at most ${adrSectionMax} characters; at least one ref, each a record you were given` });
const instruction = 'Draft an architecture decision record from these records alone: the user\'s saved answers, the findings of explored ideas, and userNotes (the user\'s own answers to questions about gaps in an earlier draft). Do no new research. Write each section in sections, by its key, where the records give it. Where the user never gave a reason, write "Not recorded"; never invent one. Cite every record you rely on in refs. You only draft: never write the file; the user edits, accepts and saves it.';

function validateAdr(result, { map, job }) {
  const sections = templateSections(map), keys = sections.map(({ key }) => key);
  const extra = Object.keys(result).filter(key => !['title', ...keys, 'refs'].includes(key));
  need(!extra.length, `An ADR draft returns a title, its sections (${keys.join(', ')}) and refs; remove ${extra.join(', ')}.`);
  const title = oneLine(result.title, 'Title', adrTitleMax, fail);
  const fields = Object.fromEntries(sections.map(({ key, heading, required }) => [key, textField(result[key], heading, adrSectionMax, fail, { optional: !required })]).filter(([, value]) => value));
  return { title, ...fields, refs: citedRecords(result.refs, job, fail) };
}

// The room the parts every typed packet shares take beside a job's own fields: its identity, with this map's title as
// JSON will write it, and the margin job-types.mjs keeps.
const sharedRoom = (map, type) => JSON.stringify({ mapId: map.id, mapTitle: map.title, mapRevision: 1e9, jobId: 'job-00000000', jobType: type, claimKey: 'k'.repeat(36) }).length + 800;
// Gap questions read the accepted draft whole; one too long for a packet is refused before anything is queued.
const questionsPacket = ({ map, job, budget }) => {
  const { item } = findItem(map, job.input), packet = { draft: item.text, resultFormat: { questions: 'at most 3 strings, each at most 400 characters; an empty list is fine' },
    instruction: 'Read this ADR draft. Ask at most three questions whose answers would fill real gaps in its reasoning: missing decision drivers, options never weighed, why alternatives were rejected, consequences, or when to revisit it. Ask only what the user can answer; an empty list never means the draft is ready. Never answer them yourself.' };
  need(JSON.stringify(packet).length + sharedRoom(map, ADR_QUESTIONS) <= budget, 'This draft is too long to read for gaps in one packet. Shorten it, then ask again.', 409);
  return packet;
};
// An update reads the file as it is and the records that changed; a file too long for a packet is refused by name.
const updatePacket = ({ map, job, budget }) => {
  const fields = { current: job.input.text, resultFormat: { markdown: `the whole revised record, at most ${adrFileMax} bytes`, refs: [{ nodeId: 'from records', questionId: 'for an answer' }] },
    instruction: 'This ADR rests on records that changed since it was written; they are in records. Propose the whole record revised to fit them, keeping everything still true as written. Do no new research; never invent a reason. Cite the changed records you relied on in refs.' };
  need(JSON.stringify(fields).length + sharedRoom(map, ADR_UPDATE) <= budget, `${recordOf(map, job.input.adrId).path} is too long to send for an update in one packet. Edit it by hand, or draft a successor.`, 409);
  return recordsPacket({ map, selection: job.input.selection, budget, tooBig: 'The records that changed do not fit in one update beside the file.', fields });
};

export const adrJobTypes = {
  [ADR_DRAFT]: {
    label: 'Draft an ADR', target: 'map',
    reason: 'The user asked for an architecture decision record drafted from chosen answers and findings.',
    prepare: ({ map, input }) => {
      const selection = chosenRecords(map, input.selection, { max: maxAdrRecords }), titleHint = oneLine(input.titleHint, 'Title', adrTitleMax, fail, { optional: true });
      const notes = input.fromItem === undefined ? [] : answeredGaps(map, input.fromItem), supersedes = input.supersedes === undefined ? null : recordOf(map, input.supersedes).id;
      if (supersedes) needSupersedable(map, recordOf(map, supersedes));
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
        items: [{ id: makeId('item'), title: result.title, refs: result.refs, text: renderAdr(map, result, templateSections(map)), review: 'unreviewed', ...(template ? { templateSha256: template.sha256 } : {}), ...(job.input.supersedes ? { supersedes: job.input.supersedes } : {}) }] }];
    },
    // Accept or Dismiss, once; accepting saves the user's edited text and writes nothing to the project.
    ...editableReview({ name: 'The record', max: adrFileMax, bytes: true }),
    // The app's map learns which sources of each saved ADR changed (it cannot hash answers without waiting).
    publicView: (map, view) => { const changes = adrChanges(map); if (Object.keys(changes).length) view.adrChanges = changes; },
  },
  // Gap questions (F6): on an accepted draft, the agent asks up to three questions about missing drivers, options, rejected
  // alternatives, consequences or revisit conditions. Kept on the draft, never on an idea, so no branch reopens.
  [ADR_QUESTIONS]: {
    label: 'Questions about an ADR draft', target: 'map',
    reason: 'The user asked which gaps in the reasoning of an ADR draft their answers could fill.',
    prepare: ({ map, input }) => {
      const { proposal, item } = findItem(map, input); need(item.review === 'accepted', 'Accept the draft first; the questions are about what you accepted.', 409);
      questionsPacket({ map, job: { input }, budget: packetBudget(map) });
      return { proposalId: proposal.id, itemId: item.id };
    },
    packet: questionsPacket,
    validate: result => {
      need(Object.keys(result).every(key => key === 'questions'), 'Return only questions.');
      const list = result.questions ?? [];
      need(Array.isArray(list) && list.length <= 3, 'Return at most three questions.');
      return { questions: list.map(text => oneLine(text, 'A question', 400, fail)) };
    },
    store: ({ map, job, result, makeId }) => {
      const found = itemOf(map, job.input); if (!found) return; // The draft went meanwhile.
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
      const record = recordOf(map, input.adrId);
      need(record.status === 'proposed' || record.status === 'accepted', `This record is ${record.status}, so it is not updated.`, 409);
      const { text } = await readRecord(store.workspace, record);
      need(sha256(text) === record.sha256, `${record.path} was edited outside Explore, so Explore cannot propose an update to it.`, 409);
      const changed = changedSources(map, record.sources);
      need(changed.length, 'Nothing this ADR rests on changed.', 409);
      needNoSuccessor(map, record);
      const job = { input: { adrId: record.id, text: withoutStatusHistory(text), selection: changed.map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) })).filter(ref => map.nodes.some(node => node.id === ref.nodeId)) } };
      updatePacket({ map, job, budget: packetBudget(map) }); // A file or records too long for one update are refused now.
      return job.input;
    },
    packet: updatePacket,
    validate: (result, { job }) => {
      need(Object.keys(result).every(key => key === 'markdown' || key === 'refs'), 'Return the markdown and refs.');
      return { markdown: textField(result.markdown, 'The revised record', adrFileMax, fail), refs: job.input.selection.length ? citedRecords(result.refs ?? [], job, fail) : [] };
    },
    outdatedRecords,
    store: ({ map, job, result, makeId, at }) => {
      const record = adrRecordsOf(map).find(entry => entry.id === job.input.adrId); if (!record) return;
      map.proposals = [...(map.proposals || []), { id: makeId('proposal'), jobId: job.id, type: ADR_UPDATE, createdAt: at, included: job.included || [],
        items: [{ id: makeId('item'), title: record.title, adrId: record.id, refs: result.refs, text: result.markdown, review: 'unreviewed' }] }];
    },
    ...editableReview({ name: 'The revised record', max: adrFileMax, bytes: true }),
  },
};

// Drafts and update proposals, by proposal and item: `itemOf` is null when there is none, `findItem` refuses.
const itemOf = (map, input, types = [ADR_DRAFT]) => {
  const proposal = (map.proposals ?? []).find(entry => entry.id === input?.proposalId && types.includes(entry.type)), item = proposal?.items.find(entry => entry.id === input?.itemId);
  return item ? { proposal, item } : null;
};
function findItem(map, input, types) { const found = itemOf(map, input, types); need(found, 'That draft no longer exists.', 404); return found; }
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

// Which records an ADR rests on changed since it was saved: those a review of them would call outdated, and findings
// flagged for review since (a changed premise above or beside them) that were not flagged when it was saved.
export function changedSources(map, sources) {
  const outdated = new Set(outdatedRecords(map, { included: sources }));
  return (sources ?? []).filter(source => outdated.has(source) || (!source.questionId && !source.stale && !!map.nodes.find(node => node.id === source.nodeId)?.stale));
}
// The same for every saved ADR, by id, as the app shows "Sources changed".
export const adrChanges = map => Object.fromEntries(adrRecordsOf(map).map(record => [record.id, changedSources(map, record.sources).map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) }))]).filter(([, changed]) => changed.length));
// The sources an ADR rests on, from the records its draft read, noting findings already flagged for review then.
const sourcesFrom = (map, included) => (included ?? []).map(record => ({ ...record, ...(!record.questionId && map.nodes.find(node => node.id === record.nodeId)?.stale ? { stale: true } : {}) }));
// After an update, the records it read replace the same ones among the record's sources; the others stay as they were.
const sourceKey = source => `${source.nodeId}\n${source.questionId ?? ''}`;
const refreshed = (sources, fresh) => [...(sources ?? []).map(source => fresh.find(other => sourceKey(other) === sourceKey(source)) ?? source), ...fresh.filter(other => !(sources ?? []).some(source => sourceKey(source) === sourceKey(other)))];
// Readiness as the Store enforces it: no blocker may stand when a draft or update is saved or applied.
function needReady(map, proposal, item, verb = 'save') {
  const { blockers } = adrReadiness(map, { proposal, item }, { settings: readinessSettings(map, proposal, item), outdated: outdatedRecords(map, proposal) });
  need(!blockers.length, `Before you can ${verb}: ${blockers.map(blocker => blocker.text).join(' ')}`, 409);
}
function needCurrent(map, proposal, item) {
  need(!updateRetired(map, { proposal, item }), 'A newer update to this record was used since, so this one never is. Propose another if it still needs one.', 409);
  needNoSuccessor(map, recordOf(map, item.adrId));
}
// One revision of a record at a time: while a successor of it is still Proposed, revisions go to that successor.
function needNoSuccessor(map, record) {
  const successor = pendingSuccessor(map, record);
  need(!successor, `${String(successor?.number).padStart(4, '0')} already supersedes this record and is still Proposed: revise that one instead.`, 409);
}
// A drafted successor is saved only for an Accepted record, and only while no other successor of it is still Proposed.
function needSupersedable(map, record) {
  need(record.status === 'accepted', `${String(record.number).padStart(4, '0')} is ${record.status}, so it gets no successor.`, 409);
  needNoSuccessor(map, record);
}
const fileBytes = (proposal, item) => recordBytes({ proposal, item }, adrToday());
const fourDigits = (map, id) => String(adrRecordsOf(map).find(record => record.id === id)?.number ?? 0).padStart(4, '0');

// A status change: the record's Status line and history, and on accepting a successor, its predecessor's too.
function statusChanges(map, { adrId, status }) {
  need(status === 'accepted' || status === 'deprecated', 'Accept or deprecate a record.');
  const record = recordOf(map, adrId);
  need(record.status !== 'superseded', 'This record was superseded; it stays as it is.', 409);
  need(record.status !== status, `This record is already ${status}.`, 409);
  need(!(status === 'accepted' && record.status === 'deprecated'), 'A record deprecated before it was accepted is never accepted later.', 409);
  const at = new Date().toISOString(), changes = [{ record, entry: { status, at } }];
  if (status === 'accepted' && record.supersedes) { const earlier = recordOf(map, record.supersedes); if (earlier.status !== 'superseded') changes.push({ record: earlier, entry: { status: 'superseded', at, supersededBy: record.id } }); }
  return changes.map(change => ({ ...change, history: [...(change.record.statusHistory ?? []), change.entry], after: text => withStatus(text, [...(change.record.statusHistory ?? []), change.entry], id => fourDigits(map, id)) }));
}
// An accepted update applied in place to a Proposed record: the whole file, once.
function updateChange(map, input) {
  const { proposal, item } = findItem(map, input, [ADR_UPDATE]), record = recordOf(map, item.adrId);
  need(item.review === 'accepted', 'Accept the update before applying it.', 409);
  need(!(record.updates ?? []).includes(item.id), 'This update was already applied.', 409);
  need(record.status === 'proposed', 'Only a Proposed ADR is updated in place; save the update as a successor instead.', 409);
  needCurrent(map, proposal, item);
  needReady(map, proposal, item, 'apply it');
  return { proposal, item, record, after: () => fileBytes(proposal, item) };
}

export const adrActions = {
  // The folder and the template, read from the workspace through the one safe reader; its example text is never kept.
  'set-adr-settings': { target: 'map', apply: async ({ map, input, store }) => {
    const directory = oneLine(input.directory ?? 'docs/adr', 'The ADR folder', 120, fail).replace(/\\/g, '/').replace(/\/+$/, ''), problem = adrFolderProblem(directory);
    need(!problem, problem);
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
  // browser's Save file, only with no blocker standing, only the previewed bytes, only to a new file, and only once.
  // Records the ADR with the sources it rests on, the one record of its having been saved.
  'adr-save': { target: 'map', apply: async ({ map, input, store, file }) => {
    need(file?.workspace, 'Only Save file in the browser writes a decision record.', 403);
    const { proposal, item } = findItem(map, input, [ADR_DRAFT, ADR_UPDATE]);
    need(item.review === 'accepted', 'Accept the draft before saving it.', 409);
    const saved = savedRecord(map, proposal, item);
    need(!saved, `This record was already saved to ${saved?.path}.`, 409);
    const earlier = proposal.type === ADR_UPDATE ? recordOf(map, item.adrId) : null, supersedes = item.supersedes ?? earlier?.id ?? null;
    if (earlier) { need(earlier.status === 'accepted', 'A Proposed ADR is updated in place, not saved as a new one.', 409); needCurrent(map, proposal, item); }
    else if (supersedes) needSupersedable(map, recordOf(map, supersedes));
    const { directory } = adrSettingsOf(map), bytes = fileBytes(proposal, item);
    await adrFolder(file.workspace, directory); // The folder's own refusal first: it is the same for every draft.
    need(Buffer.byteLength(bytes, 'utf8') <= adrFileMax, 'The record must be at most 64 KiB.');
    needReady(map, proposal, item);
    need(input.sha256 === sha256(bytes), 'The record changed since you previewed it. Preview it again, then save.', 409);
    const takeBack = await createRecordFile(file.workspace, directory, input.path, bytes), at = new Date().toISOString(), fresh = sourcesFrom(map, proposal.included);
    item.file = { path: input.path, sha256: input.sha256, savedAt: at }; // As F5 kept it, for readers of the draft.
    map.adrs = [...(map.adrs ?? []), { id: `adr-${randomUUID().slice(0, 8)}`, number: Number(/(\d{4})-[^/]*\.md$/.exec(input.path)[1]), title: item.title, path: input.path, sha256: input.sha256, status: 'proposed',
      statusHistory: [{ status: 'proposed', at }], sources: earlier ? refreshed(earlier.sources, fresh) : fresh, proposalId: proposal.id, itemId: item.id, ...(supersedes ? { supersedes } : {}) }];
    store.event(map, 'adr-saved', null, input.path);
    return takeBack;
  } },
  // Accept or deprecate an ADR: only its Status line and status history change, in a file Explore created whose bytes
  // still hash to the record, exactly as previewed. Accepting a successor marks what it supersedes "Superseded by NNNN"
  // the same way, both checked before either is written. The files are put back if the map cannot be saved.
  'adr-status': { target: 'map', apply: async ({ map, input, store, file }) => {
    need(file?.workspace, 'Only the browser changes a decision record\'s status.', 403);
    need(typeof input.sha256 === 'string', 'Preview the change first.');
    const changes = statusChanges(map, input), plan = await planRewrites(file.workspace, changes);
    const undo = await commitRewrites(file.workspace, plan, input.sha256);
    changes.forEach((change, i) => {
      Object.assign(keptRecord(map, change.record), { status: change.entry.status, statusHistory: change.history, sha256: sha256(plan.files[i].after), ...(change.entry.supersededBy ? { supersededBy: change.entry.supersededBy } : {}) });
      store.event(map, `adr-${change.entry.status}`, null, change.record.path);
    });
    return undo;
  } },
  // Apply an accepted update to a Proposed ADR in place, after the user saw both versions; guarded like a status change.
  // The records it read replace the same ones among the record's sources.
  'adr-apply-update': { target: 'map', apply: async ({ map, input, store, file }) => {
    need(file?.workspace, 'Only the browser applies an update to a decision record.', 403);
    need(typeof input.sha256 === 'string', 'Preview the update first.');
    const change = updateChange(map, input), plan = await planRewrites(file.workspace, [change]);
    const undo = await commitRewrites(file.workspace, plan, input.sha256);
    Object.assign(keptRecord(map, change.record), { sha256: sha256(plan.files[0].after), sources: refreshed(change.record.sources, sourcesFrom(map, change.proposal.included)), updates: [...(change.record.updates ?? []), change.item.id] });
    store.event(map, 'adr-updated', null, change.record.path);
    return undo;
  } },
};

// What Save file would write: the suggested path (or the one asked about), whether it is free, the exact bytes and their
// SHA-256, refused while a blocker stands. An accepted update to a Proposed record is applied in place instead: the
// file now and after, as a status change previews it. Read-only; the folder is not created.
export async function adrFilePreview(store, workspace, mapId, { proposalId, itemId, path: asked }) {
  const map = await store.get(mapId), { proposal, item } = findItem(map, { proposalId, itemId }, [ADR_DRAFT, ADR_UPDATE]);
  need(item.review === 'accepted', 'Accept the draft before saving it.', 409);
  if (item.adrId && recordOf(map, item.adrId).status === 'proposed') return rewritePreview(await planRewrites(workspace, [updateChange(map, { proposalId, itemId })]));
  if (proposal.type === ADR_UPDATE) needCurrent(map, proposal, item);
  else if (item.supersedes) needSupersedable(map, recordOf(map, item.supersedes));
  needReady(map, proposal, item);
  const { directory } = adrSettingsOf(map), folder = await adrFolder(workspace, directory), text = fileBytes(proposal, item);
  const suggested = `${directory}/${String(await nextNumber(folder)).padStart(4, '0')}-${adrSlug(item.title)}.md`, chosen = asked ?? suggested;
  return { path: chosen, suggested, free: !(await exists(adrTarget(folder, chosen, directory))), text, sha256: sha256(text), bytes: Buffer.byteLength(text, 'utf8') };
}
// What a status change would write: each file before and after (the predecessor's too, when a successor is accepted),
// and whether one was edited outside Explore, when nothing can be written. Read-only.
export async function adrStatusPreview(store, workspace, mapId, { adrId, status }) {
  const map = await store.get(mapId);
  return rewritePreview(await planRewrites(workspace, statusChanges(map, { adrId, status })));
}
