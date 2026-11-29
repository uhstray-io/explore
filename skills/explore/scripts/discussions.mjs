// Comment threads (H6) in the Store: comment (start a thread, perhaps for someone, or reply), pass on, resolve and
// reopen. Each changes only the discussions and adds a history event: never an idea's work or review state, its
// questions, answers or revision, its jobs or its growth. A comment is never an answer. A thread `for` someone is a
// request to look at the branch (#365): their reply takes it up, Resolve means done, and Pass on changes who it is for.
import { textField, shortId as id } from './fields.mjs';
import { markdownLiteral, fencedText } from '../assets/workspace-view.js';
import { discussionLimits, threadsOf, threadsOn, nodeThreads, isOpenThread, forName } from '../assets/discussions.js';
import { nodeRequests, formerRequestLines, requestSummary, eventLine } from '../assets/former-requests.js';

class DiscussionProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new DiscussionProblem(message, status); };
const fail = message => need(false, message);
const by = (actor, key = 'by') => (actor?.name ? { [key]: { name: actor.name } } : {});
// Who a thread is for: a free-text name, one line, not checked against anything (Explore knows only Git names).
const personField = (value, label) => { const text = textField(value, label, discussionLimits.name, fail); need(!/[\r\n]/.test(text), `${label} is one line.`); return text; };
const threadOf = (map, node, input) => {
  const thread = threadsOf(map).find(entry => entry.id === input.threadId && entry.nodeId === node.id);
  need(thread, 'That discussion no longer exists.', 404);
  return thread;
};
const roomFor = thread => need(thread.messages.length < discussionLimits.messages, `A discussion holds at most ${discussionLimits.messages} messages. Start a new one.`, 409);

export const discussionActions = {
  // Start a thread (`for` someone, optionally), or reply to an open one (`threadId`).
  comment: { target: 'node', apply: ({ map, node, input, store, actor }) => {
    const text = textField(input.text, 'Comment', discussionLimits.text, fail), at = new Date().toISOString();
    const message = { id: id('message'), at, ...by(actor), text };
    if (input.threadId !== undefined) {
      need(input.for === undefined, 'Who a discussion is for is set when it starts. Pass it on to change it.');
      const thread = threadOf(map, node, input);
      need(isOpenThread(thread), 'This discussion is resolved. Reopen it to reply.', 409);
      roomFor(thread);
      thread.messages.push(message);
      store.event(map, 'commented', node.id, thread.id);
      return;
    }
    const person = input.for === undefined ? null : personField(input.for, 'For');
    need(threadsOf(map).length < discussionLimits.threads, `A map holds at most ${discussionLimits.threads} discussions. Reply in one that is already there.`, 409);
    map.discussions ??= { version: 1, threads: [] }; // A map that has them already passed validation, so they are kept as they are.
    const thread = { id: id('thread'), nodeId: node.id, createdAt: at, status: 'open', ...(person ? { for: { name: person } } : {}), messages: [message] };
    map.discussions.threads.push(thread);
    store.event(map, 'commented', node.id, thread.id);
  } },
  // Pass an open thread on to someone else: it is for them now, and a message says so, with the note if there is one.
  'pass-discussion': { target: 'node', apply: ({ map, node, input, store, actor }) => {
    const thread = threadOf(map, node, input), to = personField(input.to, 'Pass on to');
    const note = textField(input.note, 'Note', discussionLimits.passNote, fail, { optional: true });
    need(isOpenThread(thread), 'This discussion is resolved. Reopen it to pass it on.', 409);
    roomFor(thread);
    thread.for = { name: to };
    thread.messages.push({ id: id('message'), at: new Date().toISOString(), ...by(actor), text: note ? `Passed on to ${to}: ${note}` : `Passed on to ${to}.` });
    store.event(map, 'discussion-passed', node.id, thread.id);
  } },
  'resolve-discussion': { target: 'node', apply: ({ map, node, input, store, actor }) => {
    const thread = threadOf(map, node, input);
    need(isOpenThread(thread), 'This discussion is already resolved.', 409);
    Object.assign(thread, { status: 'resolved', resolvedAt: new Date().toISOString(), ...by(actor, 'resolvedBy') });
    store.event(map, 'discussion-resolved', node.id, thread.id);
  } },
  'reopen-discussion': { target: 'node', apply: ({ map, node, input, store }) => {
    const thread = threadOf(map, node, input);
    need(!isOpenThread(thread), 'This discussion is already open.', 409);
    thread.status = 'open'; delete thread.resolvedAt; delete thread.resolvedBy;
    store.event(map, 'discussion-reopened', node.id, thread.id);
  } },
};

// Discussions on ideas a restart or a branch restore removes go with them; the version kept before still has them.
export const openThreadsOn = (map, ids) => threadsOn(map, ids).filter(isOpenThread).length;
export function dropThreadsOn(map, ids) {
  if (threadsOn(map, ids).length) map.discussions.threads = map.discussions.threads.filter(thread => !ids.has(thread.nodeId));
}
// The `discussion` section of `read --node`: every thread, open first, each labelled as people talking, not an answer,
// then requests from before #365.
export const discussionRecords = (map, node) => [
  ...nodeThreads(map, node.id).map(thread => [`## ${thread.id} (${isOpenThread(thread) ? 'open' : 'resolved'}${forName(thread) ? `, for ${forName(thread)}` : ''})`,
    'Discussion between people, not an answer.', ...thread.messages.map(message => `${message.by?.name ?? 'Someone'}, ${message.at}: ${message.text}`)].join('\n')),
  ...nodeRequests(map, node.id).map(item => [`## ${item.id} (earlier request)`, `${requestSummary(item)}. Between people, not an answer.`, ...(item.note ? [item.note] : []),
    ...item.events.map(event => `${eventLine(event, { iso: true })}${event.note ? `: ${event.note}` : ''}`)].join('\n'))];
// The idea's Markdown view (committed with the map), after everything else: "Discussion (not answers)", each author
// escaped and each message in a fence, so nothing anyone wrote is ever markup. Requests from before #365 come last.
export function discussionLines(map, node) {
  const threads = nodeThreads(map, node.id), requests = nodeRequests(map, node.id);
  if (!threads.length && !requests.length) return [];
  const day = at => (Number.isNaN(new Date(at).getTime()) ? 'an unknown date' : new Date(at).toISOString().slice(0, 10));
  return ['', '## Discussion (not answers)', ...threads.flatMap(thread => ['', `### ${isOpenThread(thread) ? 'Open' : 'Resolved'}${forName(thread) ? `, for ${markdownLiteral(forName(thread))}` : ''}, started ${day(thread.createdAt)}`,
    ...thread.messages.flatMap(message => ['', `**${markdownLiteral(message.by?.name ?? 'Someone')}**, ${day(message.at)}:`, '', ...fencedText(message.text)])]),
  ...requests.flatMap(item => formerRequestLines(item, { name: markdownLiteral, fence: fencedText }))];
}
