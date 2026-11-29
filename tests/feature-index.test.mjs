import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { defaultRegistry } from '../skills/explore/scripts/job-types.mjs';
import { INVESTIGATE } from '../skills/explore/scripts/map-rules.mjs';
import { repoRoot, skillDirectory } from './helpers/paths.mjs';

// docs/features.md is a cache of where each feature lives. It stays true only if something fails when it drifts.
const columns = ['feature', 'issue', 'names', 'server', 'ui', 'tests', 'reference'];
const text = await readFile(path.join(repoRoot, 'docs', 'features.md'), 'utf8');
const rows = text.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| ---') && !line.startsWith('| Feature '))
  .map(line => Object.fromEntries(line.replace(/^\| | \|$/g, '').split(' | ').map((cell, i) => [columns[i], cell.trim()])));
const ticked = cell => [...cell.matchAll(/`([^`]+)`/g)].map(match => match[1]);
const exists = async file => {
  // `tests/...` and repository scripts live at the root; everything else is inside the skill.
  for (const base of [skillDirectory, repoRoot]) { try { await access(path.join(base, file)); return true; } catch { /* try the next base */ } }
  return false;
};

test('every row has all seven columns and an issue', () => {
  assert.ok(rows.length > 50, 'the index lists the features');
  for (const row of rows) {
    assert.equal(Object.keys(row).length, columns.length, `${row.feature}: seven columns`);
    assert.match(row.issue, /#\d+/, `${row.feature}: names an issue`);
  }
});

test('every listed path exists', async () => {
  const missing = [];
  for (const row of rows) for (const column of ['server', 'ui', 'tests', 'reference'])
    for (const file of ticked(row[column])) if (!(await exists(file))) missing.push(`${row.feature} -> ${file}`);
  assert.deepEqual(missing, [], 'a listed path was removed or renamed: update its row in docs/features.md');
});

test('every registered job type and action appears in a row', () => {
  const listed = new Set(rows.flatMap(row => ticked(row.names)));
  const unlisted = [...Object.keys(defaultRegistry.jobTypes), ...Object.keys(defaultRegistry.actions)].filter(name => name !== INVESTIGATE && !listed.has(name));
  assert.deepEqual(unlisted, [], 'add the missing job type or action to the "Job types / actions" column of docs/features.md');
  assert.ok(listed.has(INVESTIGATE));
});

test('the Help me answer row names its four files', () => {
  const row = rows.find(candidate => candidate.feature === 'Help me answer');
  const files = new Set(['server', 'ui', 'tests'].flatMap(column => ticked(row[column])));
  for (const file of ['assets/questions.js', 'scripts/question-actions.mjs', 'assets/workspace-view.js', 'tests/question-research.test.mjs']) assert.ok(files.has(file), file);
});
