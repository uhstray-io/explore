import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

// UX-25 (#249): the words CONTEXT.md retired must not come back in what a person reads. Each pattern is specific
// enough not to match code: "node" is retired only in phrases a sentence would use, and `activate` stays the action's
// name. Comments are skipped; strings and HTML are not.
export const retiredWords = [
  [/\bConstellation\b/, 'Constellation (say map, or Map canvas)'],
  [/\b(?:a|an|the|each|every|this|focused) nodes?\b|\bDrag nodes\b/, 'node (say idea)'],
  [/\bNeeds you\b(?!r)/, 'Needs you (say Needs your answer)'],
  [/\bactivated branch|\bactivation\b/i, 'activated, activation (say Explore this branch)'],
  [/\b(?:New|Your|Saved|Create) explorations?\b|\bthis exploration\b/, 'exploration for a map (say map)'],
  [/\b[Mm]ind map\b/, 'mind map (say map)'],
  [/\bProject brief\b|\bproject brief\b/, 'Project brief (say Project context)'],
  [/\bToday[’']s brief\b/, "Today's brief (say Map brief for today)"],
  [/\bcommand bridge\b/, 'command bridge (say your agent)'],
  [/\bA possible direction\b|\bsuggested branch\b/i, 'suggested branch (say suggested idea)'],
  [/\bCheck answers\b|\bChallenge decisions\b/, 'Check answers, Challenge decisions (say Review my answers)'],
  // Case-sensitive, so identifiers such as isInvestigationJob still pass.
  [/\binvestigations?\b/, 'investigation (say exploration)'],
];

// A JavaScript source without its comments: whole-line `//` comments, trailing ` // ` comments and block comments.
// A string holding " // " would lose its end, which only hides words from the check, never adds them.
export const withoutComments = source => source.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(line => (/^\s*\/\//.test(line) ? '' : line.replace(/\s\/\/\s.*$/, ''))).join('\n');

// Problems as "file:line: word" for each retired word in `text`.
export function retiredWordProblems(file, text) {
  const lines = (file.endsWith('.js') ? withoutComments(text) : text).split('\n'), problems = [];
  lines.forEach((line, index) => { for (const [pattern, word] of retiredWords) if (pattern.test(line)) problems.push(`${file}:${index + 1}: ${word}`); });
  return problems;
}

// Every file the browser shows text from: the page and its modules.
export async function vocabularyProblems(assets) {
  const files = (await readdir(assets)).filter(name => name.endsWith('.js') || name.endsWith('.html')).sort();
  const found = await Promise.all(files.map(async name => retiredWordProblems(path.posix.join('assets', name), await readFile(path.join(assets, name), 'utf8'))));
  return found.flat();
}
