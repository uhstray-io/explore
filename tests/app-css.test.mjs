import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { servedAssets, assetsDirectory } from '../skills/explore/scripts/asset-graph.mjs';

// The app's one stylesheet (#220), read as rules with the media query each sits in.
export function cssRules(text) {
  text = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [], media = [];
  let at = 0;
  for (const match of text.matchAll(/[{}]/g)) {
    const head = text.slice(at, match.index).trim(); at = match.index + 1;
    if (match[0] === '}') { if (!head) media.pop(); else rules.at(-1).body = head; continue; }
    const block = head.replace(/^[^{}]*;/, '').trim(); // after an @charset line
    if (block.startsWith('@media')) { media.push(block); continue; }
    if (block.startsWith('@keyframes')) { media.push(block); continue; }
    if (media.at(-1)?.startsWith('@keyframes')) { rules.push({ keyframe: true }); continue; }
    rules.push({ selector: block.replace(/\s+/g, ' '), media: media.join(' ') });
  }
  return rules.filter(rule => !rule.keyframe);
}
const stylesheet = () => readFile(path.join(assetsDirectory, 'app.css'), 'utf8');

test('the page loads one stylesheet, app.css, and no line in it is longer than 300 characters', async () => {
  const html = await readFile(path.join(assetsDirectory, 'index.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/rel="stylesheet" href="\/([\w.-]+)"/g)].map(match => match[1]), ['app.css']);
  for (const [index, line] of (await stylesheet()).split('\n').entries()) assert.ok(line.length <= 300, `app.css line ${index + 1} is ${line.length} characters`);
});

// A selector may still appear twice under one media query when a rule between the two relies on their order (77
// such pairs came from folding style.css into constellation.css); a rule repeated word for word never may.
test('every class and id the stylesheet names is used by a served file, and no rule is repeated word for word', async () => {
  let used = '';
  for (const file of servedAssets()) if (/\.(js|html)$/.test(file)) used += await readFile(path.join(assetsDirectory, file), 'utf8');
  const words = new Set(used.match(/[A-Za-z_][\w-]*/g));
  const rules = cssRules(await stylesheet()), unused = new Set(), seen = new Set(), repeated = [];
  for (const rule of rules) {
    for (const [, name] of rule.selector.replace(/\[[^\]]*\]/g, '').matchAll(/[.#]([A-Za-z_][\w-]*)/g)) if (!words.has(name)) unused.add(name);
    const key = `${rule.media} ${rule.selector}{${rule.body}}`;
    if (seen.has(key)) repeated.push(key); seen.add(key);
  }
  assert.deepEqual([...unused], [], 'classes or ids no served file names');
  assert.deepEqual(repeated, [], 'rules repeated word for word');
});

test('the parser sees media queries and repeated selectors', () => {
  const rules = cssRules('@charset "UTF-8";\na{color:red}\n@media(max-width:700px){\n  a{color:blue}\n}\n@keyframes x{0%{opacity:0}to{opacity:1}}\nb{x:y}');
  assert.deepEqual(rules.map(rule => `${rule.media}|${rule.selector}`), ['|a', '@media(max-width:700px)|a', '|b']);
});
