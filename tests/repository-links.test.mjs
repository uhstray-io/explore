import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { brokenReferenceLinks, brokenRepositoryLinks } from '../scripts/reference-links.mjs';

// A fixture repository: the check lists files through Git, so each fixture is its own work tree.
const temp = async () => {
  await mkdir('.test-output', { recursive: true });
  const root = await mkdtemp(path.resolve('.test-output/repository-links-'));
  execFileSync('git', ['init', '-q', root]);
  return root;
};

test('repository links may point anywhere inside the repository, and broken ones are named', async () => {
  const root = await temp();
  await mkdir(path.join(root, 'docs'), { recursive: true }); await mkdir(path.join(root, 'ideas/map-1'), { recursive: true }); await mkdir(path.join(root, 'node_modules/x'), { recursive: true });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n');
  await writeFile(path.join(root, 'README.md'), '[ok](docs/guide.md) [anchor](#top) [web](https://example.org/a.md)\n');
  await writeFile(path.join(root, 'docs/guide.md'), '[up](../README.md) [missing](../.scratch/old/issue.md) [case](../readme.md)\n\n`[code](nope.md)`\n');
  await writeFile(path.join(root, 'ideas/map-1/README.md'), '[generated](gone.md)\n');
  await writeFile(path.join(root, 'node_modules/x/README.md'), '[vendored](gone.md)\n');
  assert.deepEqual(await brokenRepositoryLinks(root), ['docs/guide.md → ../.scratch/old/issue.md', 'docs/guide.md → ../readme.md']);
  await writeFile(path.join(root, 'docs/guide.md'), '[up](../README.md)\n');
  assert.deepEqual(await brokenRepositoryLinks(root), []);
});

test('the package check still rejects a link that leaves the skill folder', async () => {
  const root = await temp(); const skill = path.join(root, 'explore');
  await mkdir(path.join(skill, 'references'), { recursive: true });
  await writeFile(path.join(root, 'AGENTS.md'), 'rules\n');
  await writeFile(path.join(skill, 'SKILL.md'), '[outside](../AGENTS.md)\n');
  assert.deepEqual(await brokenReferenceLinks(skill), ['SKILL.md → ../AGENTS.md']);
  assert.deepEqual(await brokenRepositoryLinks(root), []);
});
