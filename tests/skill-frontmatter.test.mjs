import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { skillProblems } from '../scripts/skill-frontmatter.mjs';

const skill = (fields, body = 'Body.\n') => `---\n${fields.join('\n')}\n---\n${body}`;
const good = ['name: explore', 'description: Explore ideas.'];

test('the shipped SKILL.md complies', async () => {
  assert.deepEqual(skillProblems(await readFile('skills/explore/SKILL.md', 'utf8'), 'explore'), []);
});

test('a description over 1,024 characters is refused, and 1,024 passes', () => {
  assert.match(skillProblems(skill(['name: explore', `description: ${'x'.repeat(1025)}`]), 'explore').join(' '), /1025 characters/);
  assert.deepEqual(skillProblems(skill(['name: explore', `description: ${'x'.repeat(1024)}`]), 'explore'), []);
  assert.match(skillProblems(skill(['name: explore', 'description:']), 'explore').join(' '), /non-empty description/);
});

test('a name with consecutive hyphens, a bad shape, or another folder name is refused', () => {
  assert.match(skillProblems(skill(['name: my--skill', 'description: d']), 'my--skill').join(' '), /single hyphens/);
  assert.match(skillProblems(skill(['name: -skill', 'description: d']), '-skill').join(' '), /start or end with a hyphen/);
  assert.match(skillProblems(skill(['name: Explore', 'description: d']), 'Explore').join(' '), /lowercase/);
  assert.match(skillProblems(skill(['name: other', 'description: d']), 'explore').join(' '), /must match the folder name/);
  assert.match(skillProblems(skill([`name: ${'a'.repeat(65)}`, 'description: d']), 'a'.repeat(65)).join(' '), /longer than 64/);
});

test('an unknown key is refused and the spec-allowed optional keys pass', () => {
  assert.match(skillProblems(skill([...good, 'author: me']), 'explore').join(' '), /Unknown frontmatter key: author/);
  assert.deepEqual(skillProblems(skill([...good, 'license: MIT']), 'explore'), []);
  assert.deepEqual(skillProblems(skill([...good, 'compatibility: Needs Node.js 20', 'metadata:', '  owner: me', '  tier: 2']), 'explore'), []);
  assert.match(skillProblems(skill([...good, `compatibility: ${'c'.repeat(501)}`]), 'explore').join(' '), /compatibility text is longer/);
  assert.match(skillProblems(skill([...good, 'license: MIT', '  stray: indented']), 'explore').join(' '), /indented line/);
});

test('a missing, unclosed or duplicated frontmatter and a long SKILL.md are refused', () => {
  assert.match(skillProblems('# No frontmatter\n', 'explore').join(' '), /must start with/);
  assert.match(skillProblems('---\nname: explore\n', 'explore').join(' '), /not closed/);
  assert.match(skillProblems(skill([...good, 'name: explore']), 'explore').join(' '), /Duplicate/);
  assert.deepEqual(skillProblems(skill(good, 'x\n'.repeat(495)).replace(/\n/g, '\r\n'), 'explore'), []);
  assert.match(skillProblems(skill(good, 'x\n'.repeat(500)), 'explore').join(' '), /longer than 500 lines/);
});
