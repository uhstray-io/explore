// @ts-check
import { escapeHtml as esc } from './html.js';
// Requests to look at a branch (H7) from before #365 folded them into discussions: a map saved then may still carry
// `assignments`. They are read and never changed, so each is closed history whatever its status: a read-only entry
// with the resolved threads of its idea's Discussion section, never in Open discussions, and counted as a discussion
// (never an open one) where a restart or a branch restore names what it removes. A request for someone is now a
// discussion thread `for` them. Shared by the Store and the app.
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
// The map's former requests. Validation refuses a map whose requests the views cannot read; anything else is skipped.
export const formerRequestsOf = map => (Array.isArray(map?.assignments?.items) ? map.assignments.items.filter(item => isRecord(item) && Array.isArray(item.events)) : []);
export const isOpenRequest = item => item.status === 'requested' || item.status === 'taken';
// The requests on ideas `ids`: what a restart or a branch restore takes with them.
export const requestsOn = (map, ids) => formerRequestsOf(map).filter(item => ids.has(item.nodeId));
export const nodeRequests = (map, nodeId) => formerRequestsOf(map).filter(item => item.nodeId === nodeId);

// "Request for Ana, taken by Ben" (", done" once done). `name` makes each name literal where that matters (Markdown).
export const requestSummary = (item, name = String) => `Request for ${name(item.requestedFor)}${item.takenBy?.name ? `, taken by ${name(item.takenBy.name)}` : ''}${isOpenRequest(item) ? '' : ', done'}`;
// A date as the reader's own short date; in a Markdown view (committed with the map), as YYYY-MM-DD.
const day = (at, iso) => { const date = new Date(at); return Number.isNaN(date.getTime()) ? '' : ` · ${iso ? date.toISOString().slice(0, 10) : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`; };
// Each event in words: "Passed on to Cy by Ana · 4 Nov".
export function eventLine(event, { iso = false, name = String } = {}) {
  const by = event.by?.name ? ` by ${name(event.by.name)}` : '';
  const words = { requested: `Requested for ${name(event.to)}${by}`, taken: `Taken${by}`, passed: `Passed on to ${name(event.to)}${by}`, done: `Marked done${by}` };
  return `${words[event.type] ?? name(event.type)}${day(event.at, iso)}`;
}

// The read-only entry in the Discussion section: who it was for and who took it, its note and its events.
export function formerRequestHtml(item) {
  return `<article class="discussion-thread former-request resolved" data-request="${esc(item.id)}" aria-label="Earlier request for ${esc(item.requestedFor)}">`
    + `<p class="discussion-for">${esc(requestSummary(item))}</p>${item.note ? `<p class="discussion-text">${esc(item.note)}</p>` : ''}`
    + `<ol class="discussion-messages">${item.events.map(event => `<li><p class="discussion-meta">${esc(eventLine(event))}</p>${event.note ? `<p class="discussion-text">${esc(event.note)}</p>` : ''}</li>`).join('')}</ol>`
    + '<p class="form-note">An earlier request to look at this branch, kept as it was. Start a discussion for someone to ask again.</p></article>';
}
// The same in the idea's Markdown view: names escaped by `name`, and each note in a fence via `fence`.
export const formerRequestLines = (item, { name, fence }) => ['', `### ${requestSummary(item, name)}`, ...(item.note ? ['', ...fence(item.note)] : []),
  ...item.events.flatMap(event => ['', `- ${eventLine(event, { iso: true, name })}`, ...(event.note ? ['', ...fence(event.note)] : [])])];
