import { treeOrder, branchComplete, branchIds } from './graph.js';
import { isBlocking, importanceLabel, highestImportance, canResearch, questionJobs, RESEARCH, answerStateLabels, effectiveAnswerState, certaintyText, hasCurrentAnswer, isOpen, isSavedForLater, importanceLevels, importanceName } from './questions.js';
import { escapeHtml as esc, sourceLinkHtml } from './html.js';
import { isInvestigationJob } from './jobs.js';
import { topicProfileLabel } from './topic-profiles.js';
import { withAlso, peopleRemovedWords } from './versions-view.js';
import { plural } from './text.js';

// One question at a time (B10). The batch is the questions from the agent's newest result (by jobId;
// a regenerated question takes its original's place). Older maps without jobId treat all open
// questions as one batch. Handled means answered, saved for later, or dismissed; a regeneration still
// on its way counts toward the total and waits at the end.
export function questionSequence(node) {
  const live = node.questions.filter(q => !q.supersededAt);
  const byId = new Map(live.map(q => [q.id, q]));
  const batchOf = q => { let current = q; for (let step = 0; current.replaces && byId.has(current.replaces) && step < 20; step++) current = byId.get(current.replaces); return current.jobId ?? null; };
  const anchor = [...live].reverse().find(isBlocking) ?? live.at(-1);
  if (!anchor) return { batch: [], current: null, index: 0, total: 0, answered: [], remaining: 0 };
  const key = batchOf(anchor);
  let batch = live.filter(q => batchOf(q) === key && !(q.replacedBy && q.replacedBy !== 'pending'));
  if (key === null) batch = batch.filter(isBlocking);
  batch = [...batch.filter(q => q.replacedBy !== 'pending'), ...batch.filter(q => q.replacedBy === 'pending')];
  const handled = q => !!q.answer || !!q.deferredAt || (!!q.dismissedAt && q.replacedBy !== 'pending');
  const current = batch.find(q => isBlocking(q) && q.replacedBy !== 'pending') ?? null;
  return { batch, current, index: current ? batch.filter(handled).length + 1 : batch.length, total: batch.length,
    answered: batch.filter(q => q.answer), remaining: batch.filter(isBlocking).length };
}

// Every filter: { id, kind, label, empty, matches(node), lines(node) as [{ text, detail? }] }, and optionally note(node)
// and context(matched): ideas the filter leaves out but keeps visible as quieter context, as IDs (impact, D4). The
// progress filters fill the bar; the others are More filters (Z9).
const summaryLine = node => (node.summary ? [{ text: node.summary }] : []);
export const overviewFilters = [
  { id: 'answer', label: 'Needs your answer', empty: 'No questions are waiting for you.', matches: node => node.status === 'awaiting-answer',
    note: node => { const label = importanceLabel(highestImportance(node.questions)); return label ? ` · ${label}` : ''; } },
  { id: 'queued', label: 'Queued', empty: 'No branches are waiting in the queue.', matches: node => node.status === 'queued' },
  { id: 'unexplored', label: 'Unexplored', empty: 'Every suggested direction has been explored or started.', matches: node => node.status === 'suggested' },
  { id: 'stale', label: 'Needs review', empty: 'No findings are flagged by a changed premise.', matches: node => Boolean(node.stale) },
].map(filter => ({ ...filter, kind: 'progress', lines: summaryLine }));
// The progress chips above the canvas (UX-2, #234): a chip with nothing in it is left out, except the three the bar
// always shows so it keeps its place, and the open filter, so its control stays.
const steadyChips = new Set(['answer', 'queued', 'unexplored']);
export const progressChips = (groups, open = null) => groups.filter(group => group.kind === 'progress' && (steadyChips.has(group.id) || group.nodes.length > 0 || group.id === open));

// More filters (Z9): how settled answers are and how much open questions matter. `lines(node)` lists that idea's
// matching questions, each { text, detail } (detail: the start of the answer).
const oneLine = (text, length) => { const flat = String(text).replace(/\s+/g, ' ').trim(); return flat.length > length ? `${flat.slice(0, length).trimEnd()}…` : flat; };
const definition = ({ questions, line, ...rest }) => ({ ...rest, matches: node => questions(node).length > 0, lines: node => questions(node).map(line) });
const asked = q => ({ text: oneLine(q.text, 200) });

const stateFilters = [
  ...['decided', 'tentative', 'assumption'].map(state => definition({ id: `state:${state}`, kind: 'state', short: answerStateLabels[state], name: answerStateLabels[state],
    label: `Ideas with answers marked ${answerStateLabels[state]}`, empty: `No current answers are marked ${answerStateLabels[state]}.`,
    questions: node => node.questions.filter(q => hasCurrentAnswer(q) && effectiveAnswerState(q).state === state),
    // Older answers have no recorded state; they count as Tentative and say so.
    line: q => ({ ...asked(q), detail: `${oneLine(q.answer, 200)}${effectiveAnswerState(q).recorded ? '' : ` · ${certaintyText(q)}`}` }) })),
  definition({ id: 'state:later', kind: 'state', short: 'Saved for later', name: 'Saved for later', label: 'Ideas with questions saved for later',
    empty: 'No open questions are saved for later.', questions: node => node.questions.filter(isSavedForLater), line: asked }),
];
// Importance helps choose what to answer next, so only open questions on unfinished branches count.
const importanceFilters = [...importanceLevels, 'unranked'].map(level => {
  const word = importanceName(level), unranked = level === 'unranked';
  return definition({ id: `importance:${level}`, kind: 'importance', short: word, name: unranked ? 'Unranked' : `${word} importance`,
    label: unranked ? 'Ideas with unranked open questions' : `Ideas with open questions of ${word} importance`,
    empty: unranked ? 'No open questions are unranked.' : `No open questions have ${word} importance.`,
    questions: node => (branchComplete(node) ? [] : node.questions.filter(q => isOpen(q) && (unranked ? !importanceLevels.includes(q.importance) : q.importance === level))),
    line: asked });
});
export const questionFilters = [...stateFilters, ...importanceFilters];

// `filters` adds filters a feature computes for this map, such as High impact, still open (D4) on the live map.
export function mapOverview(map, { filters = [] } = {}) {
  const nodes = map?.nodes || [];
  return {
    total: nodes.length,
    explored: nodes.filter(node => node.status === 'explored').length,
    accepted: nodes.filter(node => node.reviewState === 'accepted' && !node.stale && node.status === 'explored').length,
    running: nodes.filter(node => node.status === 'running').length,
    groups: [...overviewFilters, ...questionFilters, ...filters].map(filter => {
      const matched = nodes.filter(filter.matches);
      return { ...filter, nodes: matched, ...(filter.context ? { context: filter.context(matched) } : {}) };
    }),
  };
}

// A historical selection must refer to a visible idea, never a hidden future one.
export function visibleSelection(map, selected) {
  return map.nodes.some(node => node.id === selected) ? selected : null;
}

// Why context was left out of a packet (C13), in words.
const leftOutWords = { budget: 'no room left in the packet', limit: 'past the most ideas one packet carries', path: 'on the path here, but too far up to fit' };
// What the last investigation was sent (C13): each idea with why, and what was left out, so not read. Each idea selects
// itself; one no longer on the map says so. Jobs saved before this record only the size note, and a record pulled in
// a changed shape shows only the entries it can read.
function contextSentHtml(sent, map) {
  const entries = list => (Array.isArray(list) ? list.filter(item => item && typeof item.id === 'string') : []);
  const idea = id => { const node = map?.nodes.find(n => n.id === id); return node ? `<button type="button" class="text-button" data-select="${esc(id)}">${esc(node.title)}</button>` : 'A removed idea'; };
  const words = item => (Array.isArray(item.reasons) ? item.reasons.filter(reason => typeof reason === 'string').join('; ') : '');
  const included = entries(sent.included).map(item => `<li>${idea(item.id)} <span class="form-note">${esc(words(item))}</span></li>`).join('');
  const left = entries(sent.omitted), total = Number.isSafeInteger(sent.omittedTotal) ? sent.omittedTotal : left.length;
  const omitted = left.map(item => `<li>${idea(item.id)} <span class="form-note">${esc(Object.hasOwn(leftOutWords, item.reason) ? leftOutWords[item.reason] : 'left out')}</span></li>`).join('');
  return `<details class="context-sent" data-editor="context-sent"><summary>Context sent with the last run</summary>${included ? `<ul>${included}</ul>` : '<p class="form-note">Nothing else from the map: no other idea was linked or had answers.</p>'}`
    + `${total > 0 ? `<p class="form-note">Left out, so your agent did not read them:</p><ul>${omitted}</ul>${total > left.length ? `<p class="form-note">And ${total - left.length} more.</p>` : ''}` : ''}</details>`;
}
// Under an idea's findings: how much map context its last exploration used, which guidance it followed, and what
// context it was sent.
export function runNoteHtml(job, map) {
  if (!job) return '';
  // Numbers, fixed labels and the agent's escaped report: nothing from the file reaches the page as markup.
  const characters = Number.isFinite(job.contextCharacters) ? job.contextCharacters : 0, guidance = topicProfileLabel(job.result?.topicProfile);
  const parts = [characters ? `The last exploration used ${characters.toLocaleString()} characters of map context. Only relevant context is sent.` : '', guidance ? `Guidance: ${guidance}.` : '',
    // The agent's own report of how it ran, kept on jobs from before #372 and shown only when it has the expected shape.
    typeof job.execution?.model === 'string' && typeof job.execution.delegated === 'boolean' ? `Your agent reported: ${esc(job.execution.model)}, ${job.execution.delegated ? 'delegated' : 'not delegated'}.` : ''].filter(Boolean);
  return `${parts.length ? `<p class="run-note">${parts.join(' ')}</p>` : ''}${job.contextSelection && typeof job.contextSelection === 'object' ? contextSentHtml(job.contextSelection, map) : ''}`;
}

// Importance on an open question (B2): a text label, and a Why? disclosure with the agent's reason and, when the
// question uses a term the user may not know, its plain-words gloss written when it was asked (#364).
export function importanceHtml(question) {
  const label = importanceLabel(question.importance) ? `<span>${importanceLabel(question.importance)}</span>` : '';
  if (!question.why && !question.gloss) return label ? `<p class="question-importance">${label}</p>` : '';
  const why = question.why ? `<p>${esc(question.why)}</p>` : '', gloss = question.gloss ? `<p class="question-gloss">${esc(question.gloss)}</p>` : '';
  // data-editor: a poll keeps it open or closed as the user left it (#153).
  return `<details class="question-importance question-why" data-editor="why-${esc(question.id)}"><summary>${label ? `${label} · ` : ''}<span class="why-link">Why?</span></summary>${why}${gloss}</details>`;
}

// Options the agent compared (C1), as compact cards. Only the recommended one is labelled, and the
// whole section says it is the agent's view: the user still decides. `extra(option)` adds to a card (C3's notes).
// `lead` is shown first, above the cards: a reconsideration the user adopted (C9), after which the comparison's own
// recommendation reads as the original.
export function optionsHtml(node, extra = () => '', lead = '') {
  if (!node.options?.length) return '';
  return `<h3 class="section-label">Options</h3><p class="form-note">Your agent's comparison, not a decision. You choose.</p>${lead}${optionCardsHtml(node, extra, { original: !!lead })}`;
}
// The cards and the recommendation for any comparison; `extra(option)` adds controls to a card.
function optionCardsHtml(comparison, extra = () => '', { original = false } = {}) {
  const r = comparison.recommendation, list = (label, items) => items?.length ? `<p class="option-list"><strong>${label}</strong> ${items.map(esc).join(' · ')}</p>` : '';
  const cards = comparison.options.map(option => `<article class="option-card${r?.optionId === option.id ? ' recommended' : ''}">`
    + `<h4>${esc(option.title)}${r?.optionId === option.id ? ` <span class="option-badge">${original ? 'Originally recommended' : 'Recommended'}</span>` : ''}</h4>`
    + `<p>${esc(option.description)}</p><p class="option-fit"><strong>Fits when</strong> ${esc(option.fit)}</p>${list('Pros', option.pros)}${list('Cons', option.cons)}${extra(option)}</article>`).join('');
  return `${comparison.optionsLimit ? `<p class="state-note">Only one real option: ${esc(comparison.optionsLimit)}</p>` : ''}${cards}<div class="option-advice">${original ? '<p class="option-original">Original recommendation</p>' : ''}${adviceHtml(comparison.options, r)}</div>`;
}
// A recommendation's advice: why, the main trade-off and what would change it, or what is missing. Shared with the
// reconsideration (C9), whose `options` are the `{ id, title }` it was asked about.
export function adviceHtml(options, r) {
  const chosen = options.find(option => option.id === r?.optionId);
  return chosen
    ? `<p><strong>Why ${esc(chosen.title)}:</strong> ${esc(r.rationale)}</p><p><strong>Main trade-off:</strong> ${esc(r.mainTradeoff)}</p>${r.reconsiderIf ? `<p><strong>Reconsider if:</strong> ${esc(r.reconsiderIf)}</p>` : ''}`
    : `<p><strong>No recommendation yet.</strong> ${esc(r?.missing ?? '')}</p>`;
}
// A suggested answer is added after the user's own draft, never replacing it.
export function appendSuggestion(draft, suggestion) {
  const own = String(draft ?? '').trimEnd();
  return own ? `${own}\n\n${suggestion}` : suggestion;
}

// The one ⋯ menu shape shared by questions and ideas; app.js opens, closes and steers every `.item-menu`.
export function menuHtml(id, label, items) {
  return `<div class="item-more-wrap"><button type="button" class="item-more" aria-haspopup="menu" aria-expanded="false" aria-controls="menu-${id}" data-menu="${id}" aria-label="${label}">⋯</button>`
    + `<div class="item-menu" role="menu" id="menu-${id}" aria-label="${label}" hidden>${items.join('')}</div></div>`;
}
// The question ⋯ menu (B7). Items keep one fixed order so later features slot in predictably:
// Help me answer, Answer later, Regenerate,
// Dismiss, Change answer, extra `items` (Pin answer), Good question / Bad question. `kind` is 'open', 'waiting' (saved
// for later), 'answered' or 'superseded' (an answer from an earlier premise: only the extra items);
// `completed` says the branch is finished, where nothing but the rating, Change answer and the extra items apply. A question
// saved for later offers only what leaves a queued or running branch alone: research and a rating.
export function questionMenuHtml(question, { nodeId, kind, completed = false, lastBlocking = false, items: extra = [] } = {}) {
  const id = esc(question.id), node = esc(nodeId);
  if (kind === 'superseded') return extra.length ? menuHtml(id, 'More for this answer', extra) : ''; // Only Pin answer applies.
  const item = (label, attributes) => `<button type="button" role="menuitem" tabindex="-1" ${attributes} data-question-id="${id}" data-node-id="${node}">${label}</button>`;
  const items = [
    ...(canResearch(question, { completed }) ? [item('Help me answer', 'data-q-research')] : []),
    ...(kind === 'open' ? [item('Answer later', `data-answer-later="${id}"`), item('Regenerate', 'data-q-reason="regenerate"'), item(lastBlocking ? 'Dismiss and continue' : 'Dismiss', 'data-q-dismiss')] : []),
    ...(kind === 'answered' ? [item('Change answer', 'data-q-change')] : []),
    ...extra,
    item('Good question', 'data-q-rate="good"'), item('Bad question', 'data-q-reason="bad"'),
  ];
  const rated = question.rating ? `<p class="question-rated">You rated this ${question.rating === 'good' ? 'a good question' : 'a bad question'}${question.ratingReason ? `: ${esc(question.ratingReason)}` : ''} · `
    + `<button type="button" class="text-button" data-q-rate="" data-question-id="${id}" data-node-id="${node}">Undo</button></p>` : '';
  return menuHtml(id, 'More for this question', items)
    + `<div class="question-reason" data-reason-for="${id}" hidden><label class="visually-hidden" for="reason-${id}">What was wrong? (optional)</label>`
    + `<input id="reason-${id}" maxlength="600" data-draft="reason-${id}" placeholder="What was wrong? (optional)">`
    + `<button type="button" class="secondary" data-send-reason="${id}" data-node-id="${node}">Send</button></div>${rated}`;
}
// A result's quiet footer (Z4): asking from the menu again opens a current result while nothing it read has changed;
// Ask again always queues new work, for earlier research too.
const askAgainHtml = (job, { question }) => `<p class="reuse-again"><button type="button" class="text-button" data-reuse-again="research" data-node-id="${esc(job.nodeId)}" data-question-id="${esc(question.id)}" aria-label="Ask again for research">Ask again</button></p>`;
const finishedOn = job => (job.finishedAt ? new Date(job.finishedAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
const dated = job => (job.finishedAt ? ` · ${finishedOn(job)}` : '');
// An explanation from Explain this question, which Explore no longer offers (#364: a question now carries its own
// gloss). An old map's latest current one stays under its question, read-only: it is never an answer, opens the
// first time it appears and stays collapsed once seen.
const earlierExplanation = 'question-help';
export function earlierExplanationHtml({ question, jobs, seen }) {
  const help = (jobs || []).filter(job => job.type === earlierExplanation && job.subjectId === question.id && job.status === 'completed' && typeof job.result?.help === 'string').at(-1);
  return help && !help.stale ? `<details class="question-help" data-help="${esc(help.id)}" data-editor="help-${esc(help.id)}"${seen.has(help.id) ? '' : ' open'}>`
    + `<summary>Help from your agent, not an answer${esc(dated(help))}</summary><p class="question-help-text">${esc(help.result.help)}</p></details>` : '';
}
// How long a running job has been claimed, and by which worker (#167), so a job whose agent went silent is visible.
// Only shown: nothing is re-queued, and Stop and Retry stay the user's. Empty for a job that is not running.
export function claimedWords(job, { at = Date.now() } = {}) {
  const minutes = job?.status === 'running' && typeof job.startedAt === 'string' ? Math.floor((at - Date.parse(job.startedAt)) / 60000) : NaN;
  if (!Number.isFinite(minutes)) return '';
  const span = minutes < 1 ? 'less than a minute' : minutes < 120 ? plural(minutes, 'minute') : minutes < 2880 ? plural(Math.floor(minutes / 60), 'hour') : plural(Math.floor(minutes / 1440), 'day');
  return `Claimed by ${esc(typeof job.worker === 'string' && job.worker ? job.worker : 'an agent')} for ${span}.`;
}
// What a queued or running question job is doing, promising nothing while no agent is listening.
export const waitingWords = (job, listening, doing) => job.status === 'running' ? `Your agent is ${doing}. ${claimedWords(job)}`.trim() : listening ? 'Your agent will pick this up next.' : 'Queued for your agent.';
// Help me answer (B9): what the agent is doing about it, or its latest research, under the question. Research
// is never an answer: an option's suggested answer is only copied into the user's draft when they ask, and
// research from before the question or its context changed stays visible as earlier research, without copy.
export function questionResearchHtml({ question, jobs, listening, seen }) {
  const { pending, latest: job } = questionJobs(jobs, RESEARCH, question.id);
  if (pending) return `<p class="question-help-status">${waitingWords(pending, listening, 'researching this question')} <button type="button" class="text-button" data-stop-job="${esc(pending.id)}">Stop</button></p>`;
  if (!job) return '';
  const { summary, sources = [] } = job.result;
  const copy = option => option.suggestedAnswer ? `<button type="button" class="text-button" data-copy-answer="${esc(option.id)}" data-research-job="${esc(job.id)}" data-question-id="${esc(question.id)}"${
    job.stale ? ' disabled title="The question or its context changed since this research."' : ''}>Copy to my answer</button>` : '';
  const cited = sources.length ? `<ul class="research-sources">${sources.map(s => `<li>${sourceLinkHtml(s.url, esc(s.title))} · ${esc(s.note)}</li>`).join('')}</ul>` : '';
  return `<details class="question-help question-research" data-help="${esc(job.id)}" data-editor="help-${esc(job.id)}"${seen.has(job.id) ? '' : ' open'}>`
    + `<summary>${job.stale ? 'Earlier research' : 'Research from your agent, not your answer'}${esc(dated(job))}</summary>`
    + `${job.stale ? '<p class="form-note">The question or its context changed since. Ask again for current research.</p>' : ''}${summary ? `<p class="question-help-text">${esc(summary)}</p>` : ''}`
    + `${optionCardsHtml(job.result, copy)}${cited}${askAgainHtml(job, { question })}</details>`;
}
// The suggested answer to copy from one option of current research, or null.
export function researchSuggestion(jobs, jobId, optionId) {
  const job = (jobs || []).find(item => item.id === jobId && item.type === RESEARCH && item.status === 'completed' && !item.stale);
  return job?.result?.options?.find(option => option.id === optionId)?.suggestedAnswer ?? null;
}
// How a connection reads from one idea's side (D1): "Depends on X" from the dependent, "Needed by X" from the other.
export const outgoing = { depends_on: 'Depends on', supports: 'Supports', contradicts: 'Contradicts', related_to: 'Related to' };
const incoming = { depends_on: 'Needed by', supports: 'Supported by', contradicts: 'Contradicted by', related_to: 'Related to' };
export const connectionLabel = (edge, nodeId) => (edge.from === nodeId ? outgoing : incoming)[edge.type];
// Connected thinking: each link with its direction; one the user added shows its note and, while live, Remove.
// Nothing at all when the idea has no links.
export function connectionsHtml(node, map, { live } = {}) {
  const html = map.edges.filter(edge => edge.type !== 'contains' && (edge.from === node.id || edge.to === node.id)).map(edge => {
    const other = map.nodes.find(item => item.id === (edge.from === node.id ? edge.to : edge.from)); if (!other) return '';
    const remove = live && edge.addedBy === 'user' ? `<button type="button" class="text-button" data-unlink data-from="${esc(edge.from)}" data-to="${esc(edge.to)}" data-relation="${esc(edge.type)}">Remove</button>` : '';
    return `<div class="connection"><button class="relationship" data-select="${esc(other.id)}">${connectionLabel(edge, node.id)}<strong>${esc(other.title)}</strong></button>${edge.addedBy === 'user' && edge.note ? `<p class="form-note">${esc(edge.note)}</p>` : ''}${remove}</div>`;
  }).join('');
  return html ? `<h3 class="section-label">Connected thinking</h3>${html}` : '';
}
// Add a connection: what kind, to which idea (any other in the map), and an optional note. It is opened from the
// idea's ⋯ menu (`shown`), keeps what the user typed across re-renders (`drafts`), and warns while any branch
// investigation is running, since work that reads either idea would then come back for review.
export function linkEditorHtml(node, map, { drafts = {}, shown = false } = {}) {
  const working = map.jobs.some(job => job.status === 'running' && isInvestigationJob(job));
  const others = map.nodes.filter(item => item.id !== node.id).sort((a, b) => a.title.localeCompare(b.title));
  const id = esc(node.id), draft = key => drafts[`${key}-${node.id}`];
  const option = (value, label, chosen) => `<option value="${esc(value)}"${chosen === value ? ' selected' : ''}>${label}</option>`;
  return `<details data-editor="link"${shown ? ' open' : ' hidden'}><summary>Add a connection</summary><form id="link-form" data-node-id="${id}">`
    + `<label for="link-relation-${id}">This idea</label><select id="link-relation-${id}" name="relation" data-draft="link-relation-${id}">`
    + `${Object.entries(outgoing).map(([value, label]) => option(value, label.toLowerCase(), draft('link-relation') ?? 'depends_on')).join('')}</select>`
    + `<label for="link-to-${id}">Which idea</label><select id="link-to-${id}" name="to" data-draft="link-to-${id}" required><option value="">Choose an idea…</option>`
    + `${others.map(other => option(other.id, esc(other.title), draft('link-to'))).join('')}</select>`
    + `<label for="link-note-${id}">Why (optional)</label><textarea id="link-note-${id}" name="note" rows="2" maxlength="1000" data-draft="link-note-${id}">${esc(draft('link-note') ?? '')}</textarea>`
    + `${working ? '<p class="form-note">Your agent is exploring a branch now. If that work reads either idea, its result will come back for review instead of being applied.</p>' : ''}`
    + `<button class="secondary" type="submit">Add connection</button></form></details>`;
}
// The idea ⋯ menu (H2): Copy link.
// `items`: more menu items from features that own them, such as "Set when it’s done" (K4).
export function nodeMenuHtml(node, { live = false, items = [] } = {}) {
  const id = esc(node.id);
  return menuHtml(id, 'More for this idea', [`<button type="button" role="menuitem" tabindex="-1" data-copy-link="${id}">Copy link</button>`, ...(live ? [`<button type="button" role="menuitem" tabindex="-1" data-link-open>Add a connection</button>`] : []), ...items.filter(Boolean)]);
}

// Which ideas a view shows (Z6). Every idea except those below an effective fold. With branch `focus`, only the
// starting idea, the path down to the focused idea and its subtree; folds on that path (`locked`) are ignored, so
// folds apply only inside the subtree. The starting idea is never hidden; ideas outside the tree (a missing parent or a
// loop of parents) stay shown unless a branch is focused. Unknown or malformed IDs are ignored.
// Returns { shown: Set, hiddenBelow: Map of a folded idea's ID → { total, needsAnswer, needsReview, working },
// folded: Set of the folds in effect, locked: Set of path ideas that cannot fold here, focus: ID or null }.
export function shownNodes(map, { folded = [], focus = null } = {}) {
  const byId = new Map(map.nodes.map(node => [node.id, node]));
  const folds = new Set((Array.isArray(folded) ? folded : []).filter(id => typeof id === 'string' && byId.has(id)));
  let allowed = null;
  const locked = new Set(), centre = focus && byId.has(focus) ? focus : null;
  if (centre) {
    allowed = new Set([map.rootId, ...branchIds(map, centre)]);
    locked.add(map.rootId);
    for (let at = byId.get(byId.get(centre).parentId); at && !locked.has(at.id) && at.id !== centre; at = byId.get(at.parentId)) { allowed.add(at.id); locked.add(at.id); }
  }
  const ok = id => !allowed || allowed.has(id);
  const active = new Set([...folds].filter(id => ok(id) && !locked.has(id))), below = id => [...branchIds(map, id)].filter(other => other !== id && ok(other));
  const hidden = new Set();
  for (const id of active) for (const other of below(id)) hidden.add(other);
  const shown = new Set(map.nodes.map(node => node.id).filter(id => ok(id) && !hidden.has(id))), hiddenBelow = new Map();
  for (const id of active) {
    const under = shown.has(id) ? below(id).map(other => byId.get(other)) : [];
    if (under.length) hiddenBelow.set(id, { total: under.length, needsAnswer: under.filter(node => node.status === 'awaiting-answer').length,
      needsReview: under.filter(node => node.stale).length, working: under.filter(node => node.status === 'queued' || node.status === 'running').length });
  }
  return { shown, hiddenBelow, folded: active, locked, focus: centre };
}

// Arrow keys move through a menu and wrap around; Home and End jump to its ends.
export function menuFocusIndex(index, key, count) {
  if (key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return index;
}

// Review flagged findings (D3): flagged ideas in tree order from the root, then any outside the tree.
export function reviewQueue(map) {
  return treeOrder(map).filter(({ node }) => node.stale).map(({ node }) => node.id);
}
const shortDate = at => at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
// One step of the review: what changed upstream, then Still holds, Re-explore or No longer relevant.
export function reviewStepHtml({ map, nodeId, index, total }) {
  const node = map.nodes.find(n => n.id === nodeId);
  if (!node) return '';
  const title = id => map.nodes.find(n => n.id === id)?.title ?? 'A removed idea';
  const source = id => `<button type="button" class="text-button" data-select="${esc(id)}">${esc(title(id))}</button>`;
  const more = (before, after) => before || after ? `<details class="review-more"><summary>Show what changed</summary>${before ? `<p><strong>Before:</strong> ${esc(before)}</p>` : ''}${after ? `<p><strong>Now:</strong> ${esc(after)}</p>` : ''}</details>` : '';
  const cause = c => {
    const from = map.nodes.find(n => n.id === c.sourceId);
    if (c.kind === 'premise-revised') return `${source(c.sourceId)}: its premise was revised${c.at ? ` on ${esc(shortDate(c.at))}` : ''}.${more(map.history?.filter(e => e.type === 'previous-premise' && e.nodeId === c.sourceId).at(-1)?.detail, from?.prompt)}`;
    if (c.kind === 'premise-forked') return `${source(c.sourceId)} was explored with a changed premise${c.at ? ` on ${esc(shortDate(c.at))}` : ''}.${more(from?.prompt, map.nodes.filter(n => n.revises === c.sourceId).at(-1)?.prompt)}`;
    if (c.kind === 'answer-changed') { const q = from?.questions.filter(x => x.previousAnswers?.length).at(-1); return `An answer on ${source(c.sourceId)} changed${c.at ? ` on ${esc(shortDate(c.at))}` : ''}.${more(q?.previousAnswers.at(-1)?.answer, q?.answer)}`; }
    if (c.kind === 'branch-restarted') {
      const q = from?.questions.filter(x => x.previousAnswers?.some(p => p.restart)).at(-1);
      return `${source(c.sourceId)} was restarted from a changed answer${c.at ? ` on ${esc(shortDate(c.at))}` : ''}; the ideas below it were removed and are kept in a checkpoint version.${
        more(q?.previousAnswers.filter(p => p.restart).at(-1)?.answer, q?.answer)}`;
    }
    if (c.kind === 'branch-restored') return `${source(c.sourceId)} was restored from an earlier version${c.at ? ` on ${esc(shortDate(c.at))}` : ''}.`;
    if (c.kind === 'restored-context-changed') return `This idea was restored from an earlier version, and ${source(c.sourceId)}, which it relied on, has changed since${c.at ? ` (${esc(shortDate(c.at))})` : ''}.`;
    if (c.kind === 'merged') return `${source(c.sourceId)} changed on another branch, and a merge from Git brought the change in${c.at ? ` on ${esc(shortDate(c.at))}` : ''}.`;
    if (c.kind === 'result-during-change') return `A result arrived while this idea's premise was changing${c.at ? ` (${esc(shortDate(c.at))})` : ''}. It is kept in history, not applied.`;
    return `${source(c.sourceId)} changed.`;
  };
  // Each Show what changed keeps its open state across redraws (#153).
  const causeItem = (c, i) => `<li>${cause(c).replace('<details class="review-more">', `<details class="review-more" data-editor="review-more-${i}">`)}</li>`;
  const causes = node.reviewCauses?.length ? `<ul class="review-causes">${node.reviewCauses.map(causeItem).join('')}</ul>${node.earlierCauses ? '<p class="form-note">Earlier causes are not shown.</p>' : ''}`
    : '<p class="form-note">Flagged before causes were recorded.</p>';
  const id = esc(node.id);
  return `<section class="review-step" aria-label="Review flagged findings"><div class="review-step-head"><strong aria-live="polite">Item ${index + 1} of ${total}</strong><span class="review-nav">`
    + `<button type="button" class="text-button" data-review-prev${index === 0 ? ' disabled' : ''}>Previous</button>`
    + `<button type="button" class="text-button" data-review-next${index >= total - 1 ? ' disabled' : ''}>Next</button><button type="button" class="text-button" data-review-exit>Done</button></span></div>`
    + `<p class="form-note">Something this finding relied on changed. Check whether it still holds.</p>${causes}`
    + `<div class="review-resolve"><button type="button" class="primary" data-resolve="reaffirm" data-node-id="${id}">Still holds</button>`
    + `<button type="button" class="secondary" data-resolve="reexplore" data-node-id="${id}">Re-explore</button>`
    + `<button type="button" class="text-button" data-resolve="clear" data-node-id="${id}">No longer relevant</button></div>`
    + `<div class="review-reexplore" data-reexplore-for="${id}" hidden><label for="reexplore-${id}">The premise to explore (edit it if you like)</label>`
    + `<textarea id="reexplore-${id}" rows="3" maxlength="16000" data-draft="reexplore-${id}">${esc(node.prompt || node.body)}</textarea>`
    + `<button type="button" class="primary" data-reexplore-confirm="${id}">Re-explore</button></div></section>`;
}

// Restart preview (Z2): what restarting a finished branch deletes, sets aside and flags, the checkpoint
// saved first, and the confirm button. Shown inside the Change answer editor; nothing is saved until confirmed.
export function restartPreviewHtml(preview, { expanded = false } = {}) {
  const ideas = preview.deleteCount;
  const lead = ideas
    ? `<p><strong>Restarting deletes ${plural(ideas, 'idea')} below this branch${withAlso([preview.linksRemoved && plural(preview.linksRemoved, 'link'), ...peopleRemovedWords(preview.peopleRemoved)])}.</strong> This branch keeps its premise and answers and explores again from your new answer.</p>`
    : '<p><strong>Nothing below this branch is deleted.</strong> Its findings are cleared and it explores again from your new answer.</p>';
  const list = ideas ? `<details class="restart-list"${expanded ? ' open' : ''}><summary>Ideas to delete (${ideas})</summary><ul>${preview.deleted.map(node => `<li>${esc(node.title)}</li>`).join('')}</ul>`
    + `${preview.nextOffset != null ? `<button type="button" class="text-button" data-restart-more="${preview.nextOffset}">Show more</button>` : ''}</details>` : '';
  const setAside = preview.superseded.length ? `<p>${preview.superseded.length === 1 ? '1 later question on this branch is' : `${preview.superseded.length} later questions on this branch are`} set aside; their answers are kept.</p>` : '';
  const flagged = preview.flagged.length ? `<p>Flagged for review: ${preview.flagged.map(node => esc(node.title)).join(', ')}.</p>` : '';
  return `<div class="state-note warning restart-preview" role="group" aria-label="Restart preview" tabindex="-1">${lead}${list}${setAside}${flagged}`
    + `<p class="form-note">A checkpoint named “${esc(preview.checkpointName)}” is saved first. Restore it from History to bring everything back.</p>`
    + `<div class="question-actions"><button type="button" class="primary" data-restart-confirm>${ideas ? `Delete ${plural(ideas, 'idea')} and restart` : 'Restart this branch'}</button><button type="button" class="text-button" data-restart-cancel>Cancel</button></div></div>`;
}
