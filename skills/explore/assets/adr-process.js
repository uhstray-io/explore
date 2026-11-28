// The full ADR process (F6), on top of the lightweight record (F5): the repository's own template and folder, a record of
// every saved ADR with its status (proposed, accepted, deprecated, superseded), readiness before saving, and the sources
// each ADR rests on, so a changed answer shows. Pure rules, shared by the Store and the app.
import { ADR_DRAFT } from './adr.js';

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
// The sections a draft is written in: the template's, without status and date (Explore writes those in the header), or
// F5's own when there is no template.
export const draftSections = (settings, fallback) => (settings?.template?.headings?.length
  ? settings.template.headings.map((entry, index) => ({ key: entry.field ?? `section-${index + 1}`, heading: entry.heading, field: entry.field })).filter(entry => entry.field !== 'status' && entry.field !== 'date') // Keys follow the template's own order.
  : fallback.map(([key, heading]) => ({ key, heading, field: key })));
// Sections that may not be empty when saving: the context and the decision.
export const requiredFields = new Set(['context', 'decision']);

// The map's ADR settings: the folder under the workspace and the template, or F5's defaults.
export const adrSettingsOf = map => ({ version: 1, directory: 'docs/adr', template: null, ...(isRecord(map?.adr) ? map.adr : {}) });
// The sources an ADR rests on, from the records its draft read: each idea's revision, and an answer's fingerprint.
export const sourcesOf = included => (included ?? []).map(({ nodeId, questionId, contentRevision, answer }) => ({ nodeId, ...(questionId ? { questionId } : {}), contentRevision, ...(answer ? { fingerprint: answer } : {}) }));
// Every saved ADR: the records, and F5 saves made before records existed, shown as Proposed (derived on read; nothing
// is written to load them).
export function adrRecordsOf(map) {
  const records = Array.isArray(map?.adrs) ? map.adrs.filter(isRecord) : [];
  const known = new Set(records.map(record => record.proposalId));
  const legacy = (map?.proposals ?? []).filter(proposal => proposal.type === ADR_DRAFT && !known.has(proposal.id)).flatMap(proposal => proposal.items.filter(item => item.file).map(item => ({
    id: `legacy-${proposal.id}`, number: Number(/(\d{4})-/.exec(item.file.path)?.[1] ?? 0), title: item.title, path: item.file.path, sha256: item.file.sha256, status: 'proposed',
    statusHistory: [{ status: 'proposed', at: item.file.savedAt }], sources: sourcesOf(proposal.included), proposalId: proposal.id, derived: true })));
  return [...records, ...legacy].sort((a, b) => a.number - b.number);
}
// The words a record's status reads as in its file, and the footer that keeps its history.
export const statusLine = (status, { supersededBy } = {}) => `Status: ${status === 'superseded' && supersededBy ? `Superseded by ${supersededBy}` : status[0].toUpperCase() + status.slice(1)}`;
// The file with its Status line and its status-history footer replaced, and nothing else: the guarded update.
export function withStatus(text, status, history, extra = {}) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  const at = lines.findIndex(line => /^Status:/.test(line));
  if (at >= 0) lines[at] = statusLine(status, extra);
  const footer = lines.findIndex(line => line === '## Status history');
  const kept = footer >= 0 ? lines.slice(0, footer) : lines;
  while (kept.length && !kept.at(-1).trim()) kept.pop();
  return `${[...kept, '', '## Status history', '', ...history.map(entry => `- ${entry.at.slice(0, 10)}: ${statusLine(entry.status, entry).slice(8)}`)].join('\n')}\n`;
}

// Whether the records an ADR rests on still are as they were: a source is changed when its idea's revision moved or it
// was flagged for review (a premise changed, fork-revision), its
// answer is no longer the one recorded (`fingerprint`), or its question was superseded or removed.
export function changedSources(map, sources, fingerprintOf) {
  return (sources ?? []).filter(source => {
    const node = map.nodes.find(other => other.id === source.nodeId);
    if (!node) return true;
    if (!source.questionId) return node.contentRevision !== source.contentRevision || !!node.stale; // Flagged by a changed premise above or beside it.
    const question = node.questions.find(other => other.id === source.questionId);
    return !question || !!question.supersededAt || (source.fingerprint ? fingerprintOf(question) !== source.fingerprint : node.contentRevision !== source.contentRevision);
  });
}
// The text under each `##` heading of a Markdown record, by heading.
export function sectionsOf(text) {
  const out = new Map(); let current = null;
  for (const line of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^## \S/.test(line)) { current = line.slice(3).trim(); out.set(current, []); } else if (current) out.get(current).push(line);
  }
  return new Map([...out].map(([heading, body]) => [heading, body.join('\n').trim()]));
}
// What stands between a draft and Save. Blockers disable Save: an empty required section, a source that changed since
// the draft, or a template changed since the draft. Advisories can be acknowledged: unanswered gap questions, a Decision
// that cites no answer of the user's, unreviewed or stale findings, and answers that are not Decided.
export function adrReadiness(map, { proposal, item }, { settings = adrSettingsOf(map), outdated = [] } = {}) {
  const blockers = [], advisories = [], sections = sectionsOf(item.text);
  const fields = draftSections(settings, []).filter(section => requiredFields.has(section.field));
  for (const section of fields.length ? fields : [{ heading: 'Context' }, { heading: 'Decision' }]) {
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
