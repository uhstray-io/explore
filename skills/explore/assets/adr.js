// Lightweight ADR (F5): an architecture decision record drafted by the agent from chosen answers and findings, edited
// and accepted by the user, and saved by the user to docs/adr/ in the workspace (or the folder its settings name, F6). Explore renders the file from a fixed
// template: Status is always Proposed, and saving it approves nothing. Shared by the Store and the app.
import { localDay, oneLineText, recordIds } from './record-drafts.js';

export const ADR_DRAFT = 'adr-draft';
export const maxAdrRecords = 40, adrTitleMax = 120, adrSectionMax = 6000, adrFileMax = 64 * 1024;
export const adrSections = [['context', 'Context'], ['decision', 'Decision'], ['consequences', 'Consequences'], ['alternatives', 'Alternatives considered'], ['openQuestions', 'Open questions']];
const clip = oneLineText;

// The file's name, from a path in the ADR folder (`directory`, docs/adr unless the map's settings say otherwise, F6):
// four digits, then lowercase words joined by hyphens (at most 60), .md; null for anything else, so the folder is never left.
export function adrName(relative, directory = 'docs/adr') {
  if (typeof relative !== 'string' || !relative.startsWith(`${directory}/`)) return null;
  const name = /^(\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)$/.exec(relative.slice(directory.length + 1))?.[1];
  return name && name.length <= 4 + 1 + 60 + 3 ? name : null;
}
// Today in the user's own time zone, as the file's date.
export const adrToday = localDay;
// A source line: what it is, a short excerpt, and the IDs that find it again.
export function adrSourceLine(map, ref) {
  const node = map.nodes.find(item => item.id === ref.nodeId), question = ref.questionId ? node?.questions.find(item => item.id === ref.questionId) : null;
  const ids = recordIds(map, ref);
  if (ref.questionId) return `- ${clip(question?.text ?? 'A removed question', 200)}: ${clip(question?.answer ?? 'Not recorded', 200)} (${ids})`;
  return `- ${clip(node?.title ?? 'A removed idea', 120)} (findings): ${clip(node?.summary ?? 'Not recorded', 200)} (${ids})`;
}
// The draft as Explore renders it, in `sections` ({ key, heading }: F5's own, or the repository template's, F6); a
// section the agent left empty says "Not recorded". The date is the day the file is saved, filled in then.
export function renderAdr(map, draft, sections = adrSections.map(([key, heading]) => ({ key, heading }))) {
  sections = sections.map(({ key, heading }) => `## ${heading}\n\n${draft[key]?.trim() || 'Not recorded.'}\n`);
  return `# ${draft.title}\n\nStatus: Proposed\nDate: <date saved>\n\n${sections.join('\n')}\n## Sources from the exploration\n\n${draft.refs.map(ref => adrSourceLine(map, ref)).join('\n')}\n`;
}
// The exact file: the accepted text with Status set to Proposed and Date to the save date. Only the title and the
// Status and Date lines right after it are touched; every other line, blank ones included, is kept as the user wrote it.
export function adrFileText(text, date) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n'), first = lines.findIndex(line => line.trim());
  const title = first >= 0 && lines[first].startsWith('# ') ? lines[first] : null;
  let end = title === null ? 0 : first + 1;
  while (end < lines.length && !lines[end].trim()) end++;
  const seen = new Set();
  for (let field; end < lines.length && (field = /^(Status|Date):/.exec(lines[end])?.[1]) && !seen.has(field); end++) seen.add(field);
  const rest = lines.slice(end);
  while (rest.length && !rest[0].trim()) rest.shift(); // Only the spacing between the header and the text.
  return `${[...(title === null ? [] : [title, '']), 'Status: Proposed', `Date: ${date}`, ...(rest.length ? ['', ...rest] : [])].join('\n')}\n`;
}
export const adrSlug = title => String(title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'decision';
export const adrPath = (number, slug, directory = 'docs/adr') => `${directory}/${String(number).padStart(4, '0')}-${slug}.md`;
