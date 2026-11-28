// Lightweight ADR (F5): an architecture decision record drafted by the agent from chosen answers and findings, edited
// and accepted by the user, and saved by the user to docs/adr/ in the workspace. Explore renders the file from a fixed
// template: Status is always Proposed, and saving it approves nothing. Shared by the Store and the app.
import { draftsOf, draftStatusHtml, draftReviewHtml, draftAskHtml, readsWords, localDay, oneLineText, recordIds } from './record-drafts.js';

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
// A map's ADR drafts: `pending` (waiting or running), `failed` (the newest attempt, failed or interrupted), and every
// proposal's item, newest first.
export const adrDrafts = map => draftsOf(map, ADR_DRAFT);


// The path note under Save file: the path, and why it cannot be used yet. Updated in place as the user types.
export function adrPathNote({ number, slug, free }) {
  const path = adrPath(number, slug), valid = !!adrName(path);
  return { path, valid, text: `Path: ${path}${!valid ? ' — use four digits, then lowercase letters, digits and hyphens (at most 60).' : free === false ? ' — a file is already there; choose another number.' : ''}` };
}
// The dialog: the newest draft waiting for review, accepted records (each saved once), and a new draft's choices.
// `chosen` the records ticked; `preview` F1's job preview of them; `edits` the user's unsaved edits to a draft, by
// item; `hint` the title typed for a new draft; `save` the open save preview { itemId, proposalId, number, slug, free,
// text, sha256 }; `live` false (history) shows the records read-only.
export function adrDialogHtml({ map, esc, listening, live = true, chosen = [], preview = null, edits = {}, hint = '', save = null }) {
  const drafts = adrDrafts(map), { pending, items } = drafts;
  const status = draftStatusHtml(drafts, { esc, listening, live, prefix: 'adr', doing: 'drafting the record', failure: 'Your agent could not draft this record.', earlier: 'An earlier view of the map: return to the live map to draft, accept or save records.' });
  const draft = live ? items.find(entry => entry.item.review === 'unreviewed') : null;
  const review = draft ? draftReviewHtml({ esc, prefix: 'adr', draft, edits, heading: `Draft for review: ${esc(draft.item.title)}`, label: 'The draft, as Markdown',
    warning: draft.proposal.stale ? '<p class="state-note warning">Some of what it was drafted from changed since. Check it before you accept it.</p>' : '',
    note: 'Edit it as you like. Accepting keeps it here; nothing is written to your project until you save it.' }) : '';
  const accepted = items.filter(entry => entry.item.review === 'accepted').map(({ proposal, item }) => {
    const done = item.file ? `<p class="state-note">Saved to <code>${esc(item.file.path)}</code>.</p>` : live ? `<button type="button" class="secondary" data-adr-save="${esc(item.id)}" data-proposal="${esc(proposal.id)}">Save to docs/adr/</button>` : '';
    const body = live && save?.itemId === item.id ? saveHtml(save, esc) : `<div class="brief-actions">${done}<button type="button" class="text-button" data-adr-copy="${esc(item.id)}">Copy</button></div>`;
    return `<li class="adr-item" id="adr-item-${esc(item.id)}"><p class="adr-title"><strong>${esc(item.title)}</strong></p>${body}</li>`;
  }).join('');
  const ask = !live || pending || draft ? '' : draftAskHtml({ map, esc, prefix: 'adr', chosen, preview, heading: 'Draft a new record', intro: `Choose up to ${maxAdrRecords} answers or findings the decision rests on.`,
    after: `<label for="adr-title-hint">Title, if you have one in mind</label><input id="adr-title-hint" maxlength="${adrTitleMax}" value="${esc(hint)}">`,
    reads: shown => `<p class="form-note" id="adr-preview">Your agent will read ${readsWords(shown)}, and draft from those alone. Nothing is written to your project until you save the accepted record.</p>`,
    empty: 'Answer some questions or explore an idea first: a record is drafted from saved answers and findings.' });
  return status + review + (accepted ? `<h3 class="section-label">Accepted records</h3><ul class="adr-items">${accepted}</ul>` : '') + ask;
}
function saveHtml(save, esc) {
  const note = adrPathNote(save);
  return `<div class="adr-save" id="adr-save"><div class="adr-path"><label for="adr-number">Number</label><input id="adr-number" inputmode="numeric" maxlength="4" value="${esc(String(save.number).padStart(4, '0'))}">`
    + `<label for="adr-slug">Name</label><input id="adr-slug" maxlength="60" value="${esc(save.slug)}"></div><p class="form-note" id="adr-path" aria-live="polite">${esc(note.text)}</p>`
    + `<p class="form-note">The exact file, as Save file writes it:</p><pre class="adr-file" tabindex="0" aria-label="The exact file">${esc(save.text)}</pre>`
    + `<div class="brief-actions"><button type="button" class="primary" data-adr-write="${esc(save.itemId)}" data-proposal="${esc(save.proposalId)}"${note.valid && save.free !== false ? '' : ' disabled'}>Save file</button><button type="button" class="text-button" data-adr-save-cancel="${esc(save.itemId)}">Cancel</button></div></div>`;
}
