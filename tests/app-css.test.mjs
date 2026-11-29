import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { servedAssets, assetsDirectory } from '../skills/explore/scripts/asset-graph.mjs';
import { typeScaleProblems } from '../scripts/type-scale.mjs';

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

// Each selector has one rule per media query, except these, where a rule of another selector between the two
// competes for the same property at the same specificity, so folding them would change which one wins.
const orderedRepeats = ['.canvas-heading', '.node.selected', '.canvas-toolbar', '.detail', '.edge.semantic',
  '@media(max-width:700px) .canvas-toolbar', '@media(max-width:700px) .canvas-heading'];
test('every class and id the stylesheet names is used by a served file, and a selector has one rule per media query', async () => {
  let used = '';
  for (const file of servedAssets()) if (/\.(js|html)$/.test(file)) used += await readFile(path.join(assetsDirectory, file), 'utf8');
  const words = new Set(used.match(/[A-Za-z_][\w-]*/g));
  const rules = cssRules(await stylesheet()), unused = new Set(), seen = new Set(), repeated = new Set();
  for (const rule of rules) {
    for (const [, name] of rule.selector.replace(/\[[^\]]*\]/g, '').matchAll(/[.#]([A-Za-z_][\w-]*)/g)) if (!words.has(name)) unused.add(name);
    const key = `${rule.media} ${rule.selector}`.trim();
    if (seen.has(key)) repeated.add(key); seen.add(key);
  }
  assert.deepEqual([...unused], [], 'classes or ids no served file names');
  assert.deepEqual([...repeated].sort(), [...orderedRepeats].sort(), 'selectors with more than one rule under one media query');
});

// Phones up to 700 px, tablets up to 1100 px (#220), and a wider inspector from 1600 px.
test('the stylesheet uses only the 700 px, 1100 px and 1600 px width breakpoints', async () => {
  const widths = new Set([...(await stylesheet()).matchAll(/\((?:min|max)-width:(\d+)px\)/g)].map(match => Number(match[1])));
  assert.deepEqual([...widths].sort((a, b) => a - b), [700, 701, 1100, 1101, 1600]);
});

test('text is sized in rem and is never smaller than 12 px (#244)', async () => {
  assert.deepEqual(typeScaleProblems(await stylesheet()), []);
  const sample = ':root{--text-xs:.75rem;--text-tiny:.6rem}\na{font-size:11px}\nb{font:bold 10px/1 serif}\nc{font-size:var(--text-tiny)}\nd{font:calc(.5rem / var(--s,1)) serif}\ne{font:600 var(--text-xs)/14px x;font-size:clamp(2rem,3vw,3rem)}\nf{font:inherit}\ng{font-size:clamp(.5rem,1vw,1rem)}\nh{font-size:.6em;font-size:smaller;font-size:80%;font-size:var(--gap)}';
  assert.deepEqual(typeScaleProblems(sample), [
    'line 2: font-size:11px is not in rem', 'line 3: font:bold 10px/1 serif is not in rem',
    'line 4: font-size:var(--text-tiny) is below 0.75rem (12 px)', 'line 5: font:calc(.5rem / var(--s,1)) serif is below 0.75rem (12 px)',
    'line 8: font-size:clamp(.5rem,1vw,1rem) is below 0.75rem (12 px)',
    'line 9: cannot read the size in font-size:.6em', 'line 9: cannot read the size in font-size:smaller',
    'line 9: cannot read the size in font-size:80%', 'line 9: cannot read the size in font-size:var(--gap)',
  ]);
});

test('the parser sees media queries and repeated selectors', () => {
  const rules = cssRules('@charset "UTF-8";\na{color:red}\n@media(max-width:700px){\n  a{color:blue}\n}\n@keyframes x{0%{opacity:0}to{opacity:1}}\nb{x:y}');
  assert.deepEqual(rules.map(rule => `${rule.media}|${rule.selector}`), ['|a', '@media(max-width:700px)|a', '|b']);
});

// The body of the rule for `selector` outside any media query.
const ruleBody = async selector => cssRules(await stylesheet()).find(rule => rule.selector === selector && !rule.media)?.body ?? '';
test('workspace tool buttons keep their label on one line at every width (#157)', async () => {
  assert.match(await ruleBody('.workspace-tools>.secondary'), /white-space:nowrap/);
});

// #156: one bar under the canvas, a disabled button that does not look busy, and each brief keeping its own items.
test('the canvas has one footer bar, with Focus selected beside the zoom', async () => {
  const html = await readFile(path.join(assetsDirectory, 'index.html'), 'utf8');
  const toolbar = html.split('\n').find(line => line.includes('<div class="canvas-toolbar">')) ?? '';
  assert.match(toolbar, /<div class="canvas-key"><div class="legend">[\s\S]*<div id="canvas-instruction" class="canvas-instruction">/);
  assert.match(toolbar, /<div class="zoom-controls"><button id="focus-selected" aria-label="Focus selected idea"[^>]*data-command-label="Focus selected idea \(F\)">/);
  assert.equal(html.match(/id="canvas-instruction"/g).length, 1);
});
test('a disabled button shows not-allowed, and the Project brief and Map brief style their items apart', async () => {
  assert.match(await ruleBody('button:disabled'), /cursor:not-allowed/);
  const rules = cssRules(await stylesheet()).filter(rule => /(^|[\s,])\.brief-item(\s|$|,)/.test(rule.selector));
  assert.ok(rules.every(rule => !/border/.test(rule.body)), 'the Map brief item is not boxed like the Project brief one');
  const projectBrief = await readFile(path.join(assetsDirectory, 'project-brief.js'), 'utf8');
  assert.match(projectBrief, /<li class="pb-item">/); assert.doesNotMatch(projectBrief, /brief-item/);
});
