// Field checks shared by the validators of agent results, and the small helpers every script shares (shortId, clip,
// isRecord, canonical, edgeKey, now). Each check takes `fail(message)`, which throws the caller's own refusal, so the
// Store, options and job types report problems the same way.

import { randomUUID } from 'node:crypto';
import { stanceOf } from '../assets/stance.js';

// The furthest a misspelt field may be from a known one, in edits, for the message to suggest it.
const maxGuessDistance = 2;
// Levenshtein distance between two strings.
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return previous[b.length];
}
// Fails when `value` has a key outside the Set `known`, naming each such key and, when one is within
// maxGuessDistance edits of a known key (ignoring case), the nearest one as the likely intended field.
export function rejectUnknownFields(value, known, fail) {
  const unknown = Object.keys(value).filter(key => !known.has(key));
  if (!unknown.length) return;
  const named = unknown.map(key => {
    let guess = null, guessDistance = maxGuessDistance + 1;
    for (const field of known) {
      if (Math.abs(field.length - key.length) > maxGuessDistance) continue;
      const distance = editDistance(key.toLowerCase(), field.toLowerCase());
      if (distance < guessDistance) { guess = field; guessDistance = distance; }
    }
    return `\`${key}\`${guess ? ` (did you mean \`${guess}\`?)` : ''}`;
  });
  fail(`Unknown field${unknown.length > 1 ? 's' : ''} ${named.join(', ')}. Nothing was saved; fix the result and send the same result command again.`);
}
// A short new id for a record inside a map: `prefix-` and eight hex digits.
export const shortId = prefix => `${prefix}-${randomUUID().slice(0, 8)}`;
// The small helpers every script shares (CORE-19), defined once so a change reaches every caller.
// Text of at most `limit` characters, cut with "…".
export const clip = (value, limit) => { const text = String(value ?? ''); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; };
// Text of at most `length` characters, then a line saying how to read the rest: for packet context an agent can read in full.
export const clipWithHint = (text, length) => (text.length > length ? `${text.slice(0, length)}\n[Shortened; read --node ID for detail.]` : text);
// A plain object: not null and not an array.
export const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
// The plain objects in a list, or [] for anything that is not a list.
export const listOf = value => (Array.isArray(value) ? value.filter(isRecord) : []);
// JSON with every object's keys sorted, so the same record saved with its fields in another order compares equal.
export const canonical = value => JSON.stringify(value, (key, item) => (isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item));
// A connection's identity: its two ideas and its type. IDs and types never hold spaces.
export const edgeKey = edge => `${edge.from} ${edge.type} ${edge.to}`;
// The current time as an ISO timestamp, as every saved record carries it.
export const now = () => new Date().toISOString();

// Trimmed text of at most `max` characters. An optional field that is undefined, null or '' is absent.
export function textField(value, field, max, fail, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (typeof value !== 'string' || !value.trim()) fail(`${field} is required.`);
  if (value.length > max) fail(`${field} must be at most ${max} characters.`);
  return value.trim();
}
// A record's identifier, unique among `seen`: a letter, then letters, digits, _ or -, at most 32 in all.
const idPattern = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
// `label` names this record in a message ("Claim 2"), `kind` its list ("Claim").
export function recordId(value, { label, kind, seen }, fail) {
  if (typeof value !== 'string' || !idPattern.test(value)) fail(`${label} needs an identifier that starts with a letter (letters, digits, _ or -, at most 32).`);
  if (seen.has(value)) fail(`${kind} identifiers must be unique.`);
  seen.add(value);
  return value;
}
// A source a record cites, compared and kept as the result saved it (trimmed). `urls` is a Set of saved URLs.
export function citedSource(value, urls, label, fail) {
  const url = typeof value === 'string' ? value.trim() : null;
  if (!urls.has(url)) fail(`${label} cites a source that is not in this result's sources.`);
  return url;
}
export function safeUrl(value, fail) {
  const url = textField(value, 'Source URL', 2000, fail);
  let protocol = null;
  try { protocol = new URL(url).protocol; } catch {}
  if (protocol !== 'https:' && protocol !== 'http:') fail('Source URL must be a valid HTTP or HTTPS URL.');
  return url;
}
export const maxSources = 20, sourceTitleMax = 200, sourceNoteMax = 1500;
// Up to 20 sources the agent read, each with the claim it supports or challenges. An optional `stance` (K10) says
// whether the source supports the finding, challenges it or gives context (stanceWords). Left out, null or empty is
// none, stored as nothing, as for other optional fields; any other value rejects the result. `stance` false ignores
// it: Help me answer research has no finding for a source to support.
export function sourceList(value, fail, { at = new Date().toISOString(), stance: keepStance = true } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxSources) fail(`Sources must be an array of at most ${maxSources} items.`);
  // `fail` is also told which item and field broke, for callers that report it (AGENT-4); others ignore it.
  return value.map((s, i) => {
    const failAt = field => message => fail(message, `[${i}]${field ? `.${field}` : ''}`);
    if (!s || typeof s !== 'object' || Array.isArray(s)) failAt('')('Source must be an object.');
    const given = keepStance && s.stance !== undefined && s.stance !== null && s.stance !== '';
    if (given && !stanceOf(s)) failAt('stance')('A source stance must be supports, challenges or context.');
    return { title: textField(s.title, 'Source title', sourceTitleMax, failAt('title')), url: safeUrl(s.url, failAt('url')), note: textField(s.note, 'Evidence note', sourceNoteMax, failAt('note')), ...(given ? { stance: s.stance } : {}), retrievedAt: at };
  });
}
