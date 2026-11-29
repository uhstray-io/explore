// @ts-nocheck
// Comment threads (H6): people sharing a map through Git question a finding, ask about an answer or leave context on an
// idea, and reply. Threads are saved in the map and can be resolved and reopened. A comment is never an answer: it
// unblocks no question, changes no work state and is never sent with the agent's work. Shared by the Store and the app.
//
// A request to look at a branch is a thread `for` someone (#365, which folded H7's assignments in): replying takes it
// up, Resolve means done, and Pass on changes who it is for. Requests saved before that show as read-only entries.
import { cssQuote } from './dialog-focus.js';
import { cancelEditorHtml } from './idea-editors.js';
import { nodeRequests, formerRequestHtml } from './former-requests.js';
import { escapeHtml as esc } from './html.js';
import { clickMap } from './clicks.js';
import { plural } from './text.js';

// `passNote` leaves room in the message for "Passed on to <name>: ".
export const discussionLimits = { text: 4000, messages: 50, threads: 200, name: 80, passNote: 3900 };
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
// The map's threads. Validation refuses a map whose threads the views cannot read; anything else is skipped here.
export const threadsOf = map => (Array.isArray(map?.discussions?.threads) ? map.discussions.threads.filter(thread => isRecord(thread) && Array.isArray(thread.messages)) : []);
export const isOpenThread = thread => thread.status === 'open';
// The threads on ideas `ids`: what a restart or a branch restore takes with them.
export const threadsOn = (map, ids) => threadsOf(map).filter(thread => ids.has(thread.nodeId));
// An idea's threads: open ones first, each group oldest first.
export const nodeThreads = (map, nodeId) => { const own = threadsOf(map).filter(thread => thread.nodeId === nodeId); return [...own.filter(isOpenThread), ...own.filter(thread => !isOpenThread(thread))]; };
// Who wrote a message and when, as the card shows it: "Ana · 4 Nov, 10:00".
export const messageMeta = message => { const at = new Date(message.at); return `${message.by?.name ?? 'Someone'}${Number.isNaN(at.getTime()) ? '' : ` · ${at.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}`; };
// Who started a thread, so each one's controls can be told apart by a screen reader.
const starter = thread => thread.messages[0]?.by?.name ?? 'someone';
// Who a thread is for, if anyone, and whether they have taken it up by replying.
export const forName = thread => (isRecord(thread.for) && typeof thread.for.name === 'string' ? thread.for.name : null);
export const takenUp = thread => !!forName(thread) && thread.messages.slice(1).some(message => message.by?.name === forName(thread));
const replyKey = threadId => `discussion-reply:${threadId}`, newKey = nodeId => `discussion-new:${nodeId}`, passKey = threadId => `discussion-pass:${threadId}`;
export const headingId = nodeId => `discussion-heading-${nodeId}`;

// The idea's Discussion section, below its questions: open threads, each with its messages as literal text and a reply
// box (and Pass on, when it is for someone), then resolved ones and requests from before #365 (read-only), collapsed; and
// "Start a discussion" while `starting` (opened from the idea's ⋯ menu, #352). `me` is the user's Git name, so a
// thread for them says so. Typed text is kept as drafts through a redraw. Read-only when not `live`; nothing at all
// when the idea has nothing to show and no discussion is being started.
export function discussionHtml(map, node, { live, drafts = {}, starting = false, me = null }) {
  const threads = nodeThreads(map, node.id), open = threads.filter(isOpenThread), resolved = threads.filter(thread => !isOpenThread(thread));
  const requests = nodeRequests(map, node.id); // Closed history, whatever their status: nothing can act on them now.
  if (!threads.length && !requests.length && !(live && starting)) return '';
  const nodeId = esc(node.id);
  const forLine = thread => (forName(thread) ? `<p class="discussion-for">For ${esc(forName(thread))}${me && forName(thread) === me ? ' (you)' : ''}${takenUp(thread) ? ' · taken up' : ''}</p>` : '');
  const label = thread => `${esc(starter(thread))} started${forName(thread) ? ` for ${esc(forName(thread))}` : ''}`;
  const messages = thread => `${forLine(thread)}<ol class="discussion-messages">${thread.messages.map(message => `<li><p class="discussion-meta">${esc(messageMeta(message))}</p><p class="discussion-text">${esc(message.text)}</p></li>`).join('')}</ol>`;
  const action = (thread, kind, text) => `<button type="button" class="text-button" data-discussion-action="${kind}" data-thread="${esc(thread.id)}" data-node-id="${nodeId}" aria-label="${text} the discussion ${label(thread)}">${text}</button>`;
  const field = (thread, part, text, html) => `<label for="${part}-${esc(thread.id)}">${text}</label>${html(`id="${part}-${esc(thread.id)}" data-draft="${esc(passKey(thread.id))}-${part}"`, drafts[`${passKey(thread.id)}-${part}`] ?? '')}`;
  const pass = thread => (forName(thread) ? `<details class="discussion-pass" data-editor="pass:${esc(thread.id)}"><summary>Pass on</summary><form data-pass-thread="${esc(thread.id)}" data-node-id="${nodeId}">`
    + field(thread, 'to', 'Pass on to', (attributes, value) => `<input ${attributes} name="to" maxlength="${discussionLimits.name}" required value="${esc(value)}">`)
    + field(thread, 'note', 'Note (optional)', (attributes, value) => `<textarea ${attributes} name="note" rows="2" maxlength="${discussionLimits.passNote}">${esc(value)}</textarea>`)
    + '<button type="submit" class="secondary">Pass on</button></form></details>' : '');
  const reply = thread => (live ? `<form class="discussion-reply" data-reply-form="${esc(thread.id)}" data-node-id="${nodeId}">`
    + `<label for="reply-${esc(thread.id)}">Reply to ${esc(starter(thread))}</label>`
    + `<textarea id="reply-${esc(thread.id)}" name="text" rows="2" maxlength="${discussionLimits.text}" required data-draft="${esc(replyKey(thread.id))}">${esc(drafts[replyKey(thread.id)] ?? '')}</textarea>`
    + `<div class="detail-actions"><button type="submit" class="secondary">Reply</button>${action(thread, 'resolve', 'Resolve')}</div></form>${pass(thread)}` : '');
  const start = live && starting ? `<details data-editor="discussion" open><summary>Start a discussion</summary><form id="discussion-form" data-node-id="${nodeId}">`
    + `<p class="form-note">For people sharing this map. A comment is never an answer, and it is never sent with your agent's work.</p>`
    + `<label for="discussion-text">Comment</label><textarea id="discussion-text" name="text" rows="3" maxlength="${discussionLimits.text}" required data-draft="${esc(newKey(node.id))}">${esc(drafts[newKey(node.id)] ?? '')}</textarea>`
    + `<label for="discussion-for">For (optional)</label><input id="discussion-for" name="for" maxlength="${discussionLimits.name}" `
    + `data-draft="${esc(newKey(node.id))}-for" value="${esc(drafts[`${newKey(node.id)}-for`] ?? '')}">`
    + `<p class="form-note">Name someone to ask them to look at this branch. Their reply takes it up; Resolve means done.</p>`
    + `<div class="detail-actions"><button type="submit" class="secondary">Comment</button>${cancelEditorHtml('discussion')}</div></form></details>` : '';
  const closed = resolved.length + requests.length;
  return `<section class="discussion" aria-labelledby="${esc(headingId(node.id))}"><h3 class="section-label" id="${esc(headingId(node.id))}" tabindex="-1">Discussion</h3>`
    + open.map(thread => `<article class="discussion-thread" data-thread="${esc(thread.id)}" aria-label="Discussion ${label(thread)}">${messages(thread)}${reply(thread)}</article>`).join('')
    + (closed ? `<details class="discussion-resolved" data-editor="discussion-resolved">`
      + `<summary>${requests.length ? 'Resolved and earlier requests' : 'Resolved'} (${closed})</summary>`
      + `${resolved.map(thread => `<article class="discussion-thread resolved" data-thread="${esc(thread.id)}" aria-label="Resolved discussion ${label(thread)}">`
        + `${messages(thread)}${thread.resolvedBy?.name ? `<p class="form-note">Resolved by ${esc(thread.resolvedBy.name)}.</p>` : ''}`
        + `${live ? action(thread, 'reopen', 'Reopen') : ''}</article>`).join('')}`
      + `${requests.map(item => formerRequestHtml(item)).join('')}</details>` : '')
    + start + '</section>';
}
// The action a submitted discussion form asks for, or null for any other form.
export function discussionRequest(form, data) {
  const optional = (key, value) => (String(value ?? '').trim() ? { [key]: value } : {});
  if (form.id === 'discussion-form') return { type: 'comment', input: { text: data.text, ...optional('for', data.for) } };
  if (form.dataset?.replyForm) return { type: 'comment', input: { text: data.text, threadId: form.dataset.replyForm } };
  if (form.dataset?.passThread) return { type: 'pass-discussion', input: { threadId: form.dataset.passThread, to: data.to, ...optional('note', data.note) } };
  return null;
}
// Where focus goes once a comment is saved or a thread passed on: back into the reply box of its thread, or the heading
// of a new one.
export const discussionFocus = (input, nodeId) => (input.threadId ? `[data-reply-form="${cssQuote(input.threadId)}"] textarea` : `#${cssQuote(headingId(nodeId))}`);
// Resolve and Reopen. True when the click was one of these. Focus stays in the section: on its heading after resolving,
// in the reply box of a thread just reopened.
export async function discussionClick(event, { act, toast, renderDetail }) {
  const target = event.target.closest('[data-discussion-action]'); if (!target) return false;
  const { discussionAction: kind, thread, nodeId } = target.dataset, resolving = kind === 'resolve';
  target.disabled = true;
  if (await act(nodeId, resolving ? 'resolve-discussion' : 'reopen-discussion', { threadId: thread })) {
    toast(resolving ? 'Resolved.' : 'Reopened.'); renderDetail(true);
    document.querySelector(`#detail ${resolving ? `#${cssQuote(headingId(nodeId))}` : discussionFocus({ threadId: thread }, nodeId)}`)?.focus();
  }
  target.disabled = false;
  return true;
}
// The page's click route for Resolve and Reopen (UICODE-22).
export const discussionClicks = app => clickMap(['data-discussion-action'], async event => { if (await discussionClick(event, app)) app.closeMenus(); });
// The "Open discussions" progress filter: every idea with an open thread, and who each waits for, with those for `me`
// (the user's Git name) marked "for you". Built per map, since it reads the map's threads.
export function openDiscussionsFilter(map, { me = null } = {}) {
  const openOn = node => threadsOf(map).filter(thread => thread.nodeId === node.id && isOpenThread(thread));
  const waiting = open => { const names = [...new Set(open.map(forName).filter(Boolean))].map(name => (me && name === me ? 'you' : name)); return names.length ? `; for ${names.join(', ')}` : ''; };
  return { id: 'discussions', kind: 'progress', label: 'Open discussions', empty: 'No discussion is open.', matches: node => openOn(node).length > 0,
    lines: node => {
      const open = openOn(node);
      if (!open.length) return [];
      const latest = open.flatMap(thread => thread.messages).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1) ?? {};
      return [{ text: `${plural(open.length, 'open discussion')}${waiting(open)}; latest from ${messageMeta(latest)}` }];
    } };
}
