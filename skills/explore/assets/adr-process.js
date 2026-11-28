// The full ADR process (F6), on top of the lightweight record (F5): the repository's own template and folder, a record of
// every saved ADR with its status (proposed, accepted, deprecated, superseded), readiness before saving, and the sources
// each ADR rests on, so a changed answer shows. Pure rules, shared by the Store and the app.
import { ADR_DRAFT, adrSections, adrToday, adrFileText } from './adr.js';

export const ADR_QUESTIONS = 'adr-questions', ADR_UPDATE = 'adr-update';
export const adrStatuses = ['proposed', 'accepted', 'deprecated', 'superseded'];
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

// Template headings Explore recognises, by the words they start with; any other heading stays an empty section.
const fieldWords = [['context', /^(context|problem|background)/], ['drivers', /^(decision )?drivers?/], ['options', /^(considered )?(options|alternatives)/],
  ['decision', /^decision( outcome)?$|^decision\b/], ['consequences', /^consequences?/], ['status', /^status/], ['date', /^date/], ['references', /^(references|links|sources|more information)/]];
export const fieldOf = heading => fieldWords.find(([, words]) => words.test(heading.trim().toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()))?.[0] ?? null;
// A repository template, as Explore keeps it: its `#` title and its `##` headings in order, each with the field it
// stands for (or null). Example text under them is discarded and never sent to an agent.
export function parseAdrTemplate(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const title = lines.find(line => /^# \S/.test(line))?.slice(2).trim() ?? null;
  const headings = lines.filter(line => /^## \S/.test(line)).map(line => line.slice(3).trim()).map(heading => ({ heading, field: fieldOf(heading) }));
  return { title, headings };
}
// The sections a draft is written in, each with the key the agent writes it under and whether it may be empty: the
// template's, in its order, without status and date (Explore writes those in the header), where a field's first heading
// takes the field as its key and the context and decision are required; or, with no template, F5's own, where the
// context, decision and consequences are. The one rule for drafting, validating and readiness.
const templateRequired = new Set(['context', 'decision']), ownRequired = new Set(['context', 'decision', 'consequences']);
export function draftSections(settings) {
  const headings = settings?.template?.headings;
  if (!headings?.length) return adrSections.map(([key, heading]) => ({ key, heading, field: key, required: ownRequired.has(key) }));
  const taken = new Set();
  return headings.map((entry, index) => ({ entry, key: entry.field && !taken.has(entry.field) ? (taken.add(entry.field), entry.field) : `section-${index + 1}` }))
    .filter(({ entry }) => entry.field !== 'status' && entry.field !== 'date')
    .map(({ entry, key }) => ({ key, heading: entry.heading, field: entry.field, required: key === entry.field && templateRequired.has(entry.field) }));
}

// The sections readiness checks: a draft's come from the settings; an update's from its own headings, since it revises a
// file written in whatever sections it was saved in, and never used the template now set.
export function readinessSettings(map, proposal, item) {
  if (proposal.type !== ADR_UPDATE) return adrSettingsOf(map);
  const headings = parseAdrTemplate(item.text).headings;
  return { template: { sha256: item.templateSha256 ?? null }, sections: headings.length ? draftSections({ template: { headings } }) : [] };
}
// The map's ADR settings: the folder under the workspace and the template, or F5's defaults.
export const adrSettingsOf = map => ({ version: 1, directory: 'docs/adr', template: null, ...(isRecord(map?.adr) ? map.adr : {}) });
// Every saved ADR: the records, and F5 saves made before records existed, shown as Proposed (derived on read; nothing
// is written to load them). A record's `sources` are the records its draft read, as the draft kept them.
export function adrRecordsOf(map) {
  const records = Array.isArray(map?.adrs) ? map.adrs.filter(isRecord) : [];
  const known = new Set(records.map(record => record.proposalId));
  const legacy = (map?.proposals ?? []).filter(proposal => proposal.type === ADR_DRAFT && !known.has(proposal.id)).flatMap(proposal => proposal.items.filter(item => item.file).map(item => ({
    id: `legacy-${proposal.id}`, number: Number(/(\d{4})-/.exec(item.file.path)?.[1] ?? 0), title: item.title, path: item.file.path, sha256: item.file.sha256, status: 'proposed',
    statusHistory: [{ status: 'proposed', at: item.file.savedAt }], sources: proposal.included ?? [], proposalId: proposal.id, itemId: item.id, derived: true })));
  return [...records, ...legacy].sort((a, b) => a.number - b.number);
}
// The record saved from this draft or update item, if any: the one record of "saved", which neither Undo nor a merge
// can make disagree with the file on disk.
export const savedRecord = (map, proposal, item) => adrRecordsOf(map).find(record => record.proposalId === proposal.id && (record.itemId ?? item.id) === item.id) ?? null;
// An update is used once applied in place or saved as a successor. One proposed before a used update to the same record
// is retired: never applied or saved over the newer text, and no longer listed.
export const updateUsed = (map, { proposal, item }) => !!adrRecordsOf(map).find(record => record.id === item.adrId)?.updates?.includes(item.id) || !!savedRecord(map, proposal, item);
// A successor saved and still Proposed: the record's revision lives there now, so the record itself is not updated again.
export const pendingSuccessor = (map, record) => adrRecordsOf(map).find(other => other.supersedes === record?.id && other.status === 'proposed') ?? null;
export const updateRetired = (map, { proposal, item }) => (map.proposals ?? []).some(other => other.type === ADR_UPDATE && other.createdAt > proposal.createdAt
  && other.items.some(later => later.adrId === item.adrId && updateUsed(map, { proposal: other, item: later })));

// A Status line, and the status-history footer. A superseded record names its successor's number (`numberOf(id)`).
export const statusLine = (entry, numberOf = id => id) => `Status: ${entry.status === 'superseded' && entry.supersededBy ? `Superseded by ${numberOf(entry.supersededBy)}` : entry.status[0].toUpperCase() + entry.status.slice(1)}`;
// The file with its Status line set to the newest entry of `history`, and its footer listing every entry on the user's
// own day, and nothing else changed. The footer is a `## Status history` heading at the very end followed only by dated
// entries: an earlier heading of that name is the record's own text and stays.
export function withStatus(text, history, numberOf) {
  const lines = withoutStatusHistory(text).replace(/\n+$/, '').split('\n');
  const at = lines.findIndex(line => /^Status:/.test(line));
  if (at >= 0) lines[at] = statusLine(history.at(-1), numberOf);
  return `${[...lines, '', '## Status history', '', ...history.map(entry => `- ${adrToday(new Date(entry.at))}: ${statusLine(entry, numberOf).slice(8)}`)].join('\n')}\n`;
}
// The file without the footer Explore keeps, so an update or a successor never carries the history of the record it
// revises. Only a trailing heading followed by dated entries is the footer.
export function withoutStatusHistory(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  let footer = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) { if (lines[i] === '## Status history') { footer = i; break; } if (lines[i].trim() && !/^- \d{4}-\d\d-\d\d: /.test(lines[i])) break; }
  const kept = lines.slice(0, footer);
  while (kept.length && !kept.at(-1).trim()) kept.pop();
  return `${kept.join('\n')}\n`;
}

// The exact bytes a draft or update is saved as, and copied as: dated `day`, and an update without any status history
// it carried, so a successor starts its own.
export const recordBytes = ({ proposal, item }, day) => adrFileText(proposal.type === ADR_UPDATE ? withoutStatusHistory(item.text) : item.text, day);

// The text under each `##` heading of a Markdown record, by heading.
export function textByHeading(text) {
  const out = new Map(); let current = null;
  for (const line of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^## \S/.test(line)) { current = line.slice(3).trim(); out.set(current, []); } else if (current) out.get(current).push(line);
  }
  return new Map([...out].map(([heading, body]) => [heading, body.join('\n').trim()]));
}
// What stands between a draft and Save. Blockers disable Save, in the app and in the Store: a required section left
// empty, a record it rests on changed since it was written (`outdated`), or a template changed since. Advisories are
// each acknowledged in the app first: unanswered gap questions, a decision citing none of the user's answers, findings
// not accepted or flagged, and answers that are not Decided.
export function adrReadiness(map, { proposal, item }, { settings = adrSettingsOf(map), outdated = [] } = {}) {
  const blockers = [], advisories = [], sections = textByHeading(item.text);
  for (const section of (settings.sections ?? draftSections(settings)).filter(entry => entry.required)) {
    const body = sections.get(section.heading);
    if (!body || /^not recorded\.?$/i.test(body)) blockers.push({ kind: 'empty-section', text: `The ${section.heading} section is empty.` });
  }
  for (const source of outdated) {
    const node = map.nodes.find(other => other.id === source.nodeId), question = source.questionId ? node?.questions.find(other => other.id === source.questionId) : null;
    const what = source.questionId ? (question ? `Your answer to “${question.text}”` : 'An answer it rests on') : node ? `The findings of “${node.title}”` : 'An idea it rests on';
    blockers.push({ kind: 'source-changed', text: `${what} changed since this draft was written.`, nodeId: source.nodeId, ...(source.questionId ? { questionId: source.questionId } : {}) });
  }
  if ((item.templateSha256 ?? null) !== (settings.template?.sha256 ?? null)) blockers.push({ kind: 'template-changed', text: 'The ADR template changed since this draft was written. Ask for a new draft.' });
  const open = (item.gapQuestions ?? []).filter(question => !question.answer);
  if (open.length) advisories.push({ kind: 'gap-questions', text: `${open.length} question${open.length === 1 ? '' : 's'} about gaps in the reasoning ${open.length === 1 ? 'is' : 'are'} unanswered.` });
  if (!(item.refs ?? []).some(ref => ref.questionId)) advisories.push({ kind: 'no-answer', text: 'The decision cites none of your answers, only findings.' });
  for (const record of proposal.included ?? []) {
    const node = map.nodes.find(other => other.id === record.nodeId); if (!node) continue;
    const question = record.questionId ? node.questions.find(other => other.id === record.questionId) : null;
    if (!record.questionId && (node.stale || node.reviewState !== 'accepted')) advisories.push({ kind: 'findings', text: `The findings of “${node.title}” are ${node.stale ? 'flagged for review' : 'not accepted'}.`, nodeId: node.id });
    if (question?.answer && (question.answerState === 'tentative' || question.answerState === 'assumption')) advisories.push({ kind: 'certainty', text: `Your answer to “${question.text}” is ${question.answerState === 'tentative' ? 'Tentative' : 'an Assumption'}.`, nodeId: node.id, questionId: question.id });
  }
  return { blockers, advisories };
}
