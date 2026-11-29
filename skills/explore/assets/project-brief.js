// @ts-nocheck
// Reviewed project brief (G2): the user picks files, the agent writes a brief separating facts (quoted from a file),
// its own inferences and what it could not tell, and the user corrects and approves it. Its rules and markup, shared by
// the Store and the app.
import { draftsOf, draftStatusHtml } from './record-drafts.js';
import { escapeHtml as esc } from './html.js';

export const PROJECT_BRIEF = 'project-brief';
// The user's own statements are numbered statement-1, statement-2…; an agent's ids may not start so, so they never clash.
export const STATEMENT = 'statement';
export const briefLimits = { files: 8, fileBytes: 256 * 1024, facts: 25, inferences: 15, unknowns: 10, statements: 15, text: 400, quote: 300, quoteMin: 10, unknownText: 300, packet: 3000 };
export const briefSections = ['purpose', 'stack', 'architecture', 'conventions', 'constraints'];
export const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
// The brief: the `draft` under review and the `approved` one in use, each null or a version holding its files, facts,
// inferences, unknowns and the user's own statements. Discarding a draft discards its edits, and approval gates them all.
export const projectBriefOf = map => ({ version: 1, draft: null, approved: null, ...(isRecord(map?.projectBrief) ? map.projectBrief : {}) });
const statusWords = { changed: 'changed', missing: 'missing' };

// A file's state as the app last asked for it (`status` from GET …/project-brief), for the path and the hash a version
// or a question kept, or null when unknown. Keyed by both, so a newer draft's baseline never hides an older change.
export const fileState = (status, file) => status?.files?.find(entry => entry.path === file?.path && entry.sha256 === file?.sha256)?.status ?? null;
// Every file the brief and the questions it prompted rest on, once each, with the hash it was read with.
export function briefFiles(map) {
  const { draft, approved } = projectBriefOf(map), files = new Map();
  const prompted = (map?.nodes ?? []).flatMap(node => node.questions ?? []).flatMap(q => (Array.isArray(q.promptedBy) ? q.promptedBy : [])).filter(item => item?.file && item.sha256).map(item => ({ path: item.file, sha256: item.sha256 }));
  for (const file of [...(approved?.files ?? []), ...(draft?.files ?? []), ...prompted]) files.set(`${file.path}\n${file.sha256}`, file);
  return [...files.values()];
}
// What prompted a question (its snapshot of approved facts and statements), with a warning when a file changed since.
export function promptedByHtml(question, { status } = {}) {
  if (!Array.isArray(question.promptedBy) || !question.promptedBy.length) return '';
  const word = item => statusWords[fileState(status, { path: item.file, sha256: item.sha256 })];
  const items = question.promptedBy.map(item => `${esc(item.text)}${item.file ? ` <span class="form-note">(${esc(item.file)}${word(item) ? `, ${word(item)} since` : ''})</span>` : ' <span class="form-note">(your statement)</span>'}`);
  const changed = question.promptedBy.some(item => item.file && word(item));
  return `<p class="prompted-by${changed ? ' warning' : ''}">Prompted by: ${items.join('; ')}${changed ? ' Check it before relying on this question.' : ''}</p>`;
}

// The dialog's body: the files' state, progress, the draft under review, the approved brief, and the request form.
// `editing` the item being rewritten and `editText` what is typed there; `adding` the statement being typed;
// `errors` per-path refusals of the last request; `paths` the typed paths.
export function projectBriefHtml({ map, listening, live = true, status = null, editing = null, editText = null, adding = null, errors = [], paths = null }) {
  const brief = projectBriefOf(map), shown = brief.draft ?? brief.approved, drafts = draftsOf(map, PROJECT_BRIEF);
  const stale = (shown?.files ?? []).map(file => ({ path: file.path, word: statusWords[fileState(status, file)] })).filter(file => file.word);
  const banner = stale.length ? `<div class="state-note warning" id="project-brief-files" tabindex="-1">`
    + `<p>${stale.map(file => `${esc(file.path)} is ${file.word}`).join('; ')} since the project context was written. `
    + `Facts from ${stale.length === 1 ? 'it' : 'them'} are unverified until you refresh it.</p></div>` : '';
  const check = shown && live ? '<button type="button" class="text-button" data-brief-check>Check files</button>' : '';
  const progress = draftStatusHtml(drafts, { listening, live, prefix: 'project-brief', doing: 'writing the project context', failure: 'The project context was not written.', earlier: 'An earlier view of the map: return to the live map to change the project context.' });
  const from = (version, fact) => {
    const word = statusWords[fileState(status, version.files.find(file => file.path === fact.file))];
    return `<details class="brief-quote"><summary>From ${esc(fact.file)}${word ? ` <span class="warning">(${word} since)</span>` : ''}</summary>`
      + `<blockquote>${esc(fact.quote)}</blockquote></details>`;
  };
  const editor = (id, text) => `<div class="brief-edit"><label for="brief-edit-${esc(id)}" class="visually-hidden">Your wording</label>`
    + `<textarea id="brief-edit-${esc(id)}" rows="2" maxlength="${briefLimits.text}" data-brief-text>${esc(editText ?? text)}</textarea>`
    + `<div class="brief-actions"><button type="button" class="primary" data-brief-save="${esc(id)}">Save as your statement</button>`
    + `<button type="button" class="text-button" data-brief-cancel>Cancel</button></div></div>`;
  const controls = (kind, id, canEdit) => (live && brief.draft
    ? `<div class="brief-actions">${canEdit ? `<button type="button" class="text-button" data-brief-edit="${esc(id)}">Edit</button>` : ''}`
      + `<button type="button" class="text-button" data-brief-remove="${esc(`${kind}:${id}`)}">Remove</button></div>`
    : '');
  const item = (label, section, body, extra = '') => `<li class="pb-item"><p class="brief-meta"><span class="brief-label">${label}</span>${section ? ` · ${esc(section)}` : ''}</p><p>${body}</p>${extra}</li>`;
  const list = version => !version ? '' : `<ul class="pb-items">`
    + version.statements.map(entry => item('Your statement', null, esc(entry.text), editing === entry.id ? editor(entry.id, entry.text) : controls('statements', entry.id, true))).join('')
    + version.facts.map(fact => item('Fact', fact.section, esc(fact.text), from(version, fact) + (editing === fact.id ? editor(fact.id, fact.text) : controls('facts', fact.id, true)))).join('')
    + version.inferences.map(entry => item('Agent inference', entry.section, `${esc(entry.text)}${entry.basedOn.length ? ` <span class="form-note">(from ${entry.basedOn.map(esc).join(', ')})</span>` : ''}`, controls('inferences', entry.id, false))).join('')
    + version.unknowns.map((entry, i) => item('Not found in these files', entry.section, esc(entry.text), controls('unknowns', i, false))).join('') + '</ul>';
  const add = live && brief.draft ? `<div class="brief-add"><label for="brief-statement">Add a statement of your own</label>`
    + `<textarea id="brief-statement" rows="2" maxlength="${briefLimits.text}">${esc(adding ?? '')}</textarea>`
    + `<button type="button" class="secondary" data-brief-add>Add</button></div>` : '';
  const review = brief.draft ? `<h3 class="section-label" id="project-brief-draft" tabindex="-1">Draft for review</h3>`
    + `<p class="form-note">Remove what is wrong, rewrite a fact as your own statement, or add one. `
    + `Your agent's research keeps using ${brief.approved ? 'the approved project context' : 'no project context'} until you approve this.</p>${list(brief.draft)}${add}`
    + (live ? '<div class="brief-actions"><button type="button" class="primary" data-brief-approve>Approve</button><button type="button" class="text-button" data-brief-discard>Discard draft</button></div>' : '') : '';
  const approved = !brief.draft && brief.approved ? `<h3 class="section-label" id="project-brief-approved" tabindex="-1">Approved project context</h3><p class="form-note">Your agent's research receives this, with what changed in its files.</p>${list(brief.approved)}`
    + (live ? '<div class="brief-actions"><button type="button" class="secondary" data-brief-start-edit>Edit</button><button type="button" class="secondary" data-brief-refresh>Refresh from files</button><button type="button" class="text-button" data-brief-clear>Clear</button></div>' : '') : '';
  const files = paths ?? (shown?.files ?? []).map(file => file.path).join('\n');
  const refused = errors.length ? `<ul class="state-note warning" id="project-brief-errors" role="alert">${errors.map(error => `<li><code>${esc(error.path)}</code>: ${esc(error.message)}</li>`).join('')}</ul>` : '';
  const ask = live && !drafts.pending && !brief.draft ? `<h3 class="section-label">${brief.approved ? 'Ask for new project context' : 'Ask for project context'}</h3><label for="project-brief-paths">Files in this workspace, one path per line (up to ${briefLimits.files})</label>`
    + `<textarea id="project-brief-paths" rows="4" placeholder="README.md&#10;package.json">${esc(files)}</textarea>${refused}`
    + `<p class="form-note">Never your secrets: Explore refuses .env files, keys, anything named like a password or token, `
    + `any file whose text looks like a key, token or password, and anything outside the workspace.</p>`
    + `<button type="button" class="primary" data-brief-ask>Ask your agent</button>` : '';
  return banner + check + progress + review + approved + ask;
}
