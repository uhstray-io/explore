import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The documented developer tools drive the real Store; this keeps a refactor from breaking them unnoticed (#317).
// They keep their output on purpose, so the test removes the folders it made.
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const script = name => path.join(root, 'scripts', name);
const gitStatus = () => exec('git', ['status', '--porcelain', '--', 'ideas'], { cwd: root }).then(result => result.stdout, () => null);

test('review-demo.mjs builds one valid illustrative map and leaves ideas/ alone', async t => {
  const before = await gitStatus();
  const { stdout } = await exec(process.execPath, [script('review-demo.mjs')], { cwd: root });
  const workspace = /^Review data: (.+)$/m.exec(stdout)?.[1].trim();
  assert.ok(workspace, 'it prints the Review data folder');
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const maps = await readdir(path.join(workspace, 'ideas'), { withFileTypes: true });
  const folders = maps.filter(entry => entry.isDirectory());
  assert.equal(folders.length, 1);
  const map = JSON.parse(await readFile(path.join(workspace, 'ideas', folders[0].name, 'map.json'), 'utf8'));
  assert.ok(map.nodes.length > 4 && map.history.length > 0);
  // The fixture shows the modern fields, so a visual review exercises them (#177).
  const decision = map.nodes.find(node => node.title === 'When two people edit offline');
  assert.ok(decision.options?.length > 1 && decision.sources?.length > 0 && decision.claims?.length > 0 && decision.limitations?.length > 0, 'options, sources, claims and a limitation');
  assert.ok(map.nodes.some(node => node.questions?.some(question => question.importance && question.why)), 'a rated question with its reason');
  assert.ok(map.glossary?.some(entry => entry.status === 'agreed') && map.glossary.some(entry => entry.status === 'proposed'), 'an agreed and a proposed glossary term');
  assert.ok(map.view.collapsed?.length > 0, 'a folded branch');
  assert.ok(map.nodes.some(node => node.questions?.some(question => question.gloss)), 'a question with a gloss');
  const versionsFolder = path.join(workspace, 'ideas', folders[0].name, 'versions');
  const versions = await readdir(versionsFolder).catch(() => []);
  assert.ok(versions.length > 0, 'saved versions');
  const records = await Promise.all(versions.filter(name => name.endsWith('.json')).map(async name => JSON.parse(await readFile(path.join(versionsFolder, name), 'utf8'))));
  assert.ok(records.some(record => record.name === 'After the conflict policy'), 'the named saved version');
  assert.equal(await gitStatus(), before, 'ideas/ was not modified');
});

test('measure-exploration.mjs passes its own checks, and writes under the repo wherever it is run', async t => {
  const elsewhere = await mkdtemp(path.join(tmpdir(), 'explore-measure-'));
  t.after(() => rm(elsewhere, { recursive: true, force: true, maxRetries: 5 }));
  const { stdout } = await exec(process.execPath, [script('measure-exploration.mjs')], { cwd: elsewhere, maxBuffer: 16 * 1024 * 1024 });
  const report = JSON.parse(stdout);
  t.after(() => rm(report.fixtureDirectory, { recursive: true, force: true, maxRetries: 5 }));
  assert.ok(Object.keys(report.checks).length > 0 && Object.values(report.checks).every(value => value === true));
  assert.equal(path.dirname(report.fixtureDirectory), path.join(root, '.test-output').replace(/[\\/]$/, ''));
  assert.deepEqual(await readdir(elsewhere), [], 'nothing was written in the working directory');
});
