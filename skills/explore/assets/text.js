// @ts-check
// Text helpers shared by the browser and the server (UICODE-19): Markdown escaping, comparing text, plurals and file names.
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// Text of at most `limit` characters, ending in an ellipsis when it was cut (UICODE-19, #173).
export const clip = (value, limit) => { const text = String(value ?? ''); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; };
// The same on one line: runs of whitespace, line breaks included, become one space.
export const clipLine = (value, limit) => clip(String(value ?? '').replace(/\s+/g, ' ').trim(), limit);

// Text compared the way people read it: case, repeated whitespace and trailing punctuation ignored.
export const comparableText = value => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s?.!,;:…]+$/, '');
// The title of one of an idea's sources by its URL, or the URL itself when the idea no longer lists it.
export const sourceTitle = (node, url) => node.sources?.find(source => source.url === url)?.title ?? url;
// Text that reads as itself in Markdown, on one line.
// People's own words in a committed Markdown view, kept literal: a name with every ASCII punctuation mark escaped, and
// free text (a note, a comment) in a fence longer than any run of backticks inside it, so nothing in it is ever markup.
export const markdownLiteral = value => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/[!-/:-@[-`{-~]/g, '\\$&');
export function fencedText(value) {
  const text = String(value ?? ''), fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(run => run[0].length + 1)));
  return [`${fence}text`, ...text.split(/\r?\n/), fence];
}
export const markdownText = value => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}\[\]<>#|]/g, '\\$&');
// A file name made from a map's title that every system accepts, plus an ending such as `-brief.md`.
export function downloadName(title, ending) {
  const name = String(title || 'exploration').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').trim().slice(0, 100) || 'exploration';
  return `${name}${ending}`;
}
