import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { minimumNode } from '../skills/explore/scripts/doctor.mjs';

// One Node floor everywhere (#309): package.json engines, doctor's threshold, the CI matrix's oldest line and every
// "Node N" statement a user or agent reads.
const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('package.json engines, doctor and the CI matrix share one Node floor', async () => {
  assert.equal(JSON.parse(await read('package.json')).engines.node, `>=${minimumNode}`);
  const matrix = (await read('.github/workflows/checks.yml')).match(/^\s*node: \[([\d, ]+)\]/m);
  assert.ok(matrix, 'checks.yml has a node matrix');
  assert.equal(Math.min(...matrix[1].split(',').map(Number)), minimumNode, 'the matrix tests the floor');
});

test('every statement of the Node requirement names the same floor', async () => {
  const statements = {
    'README.md': /Requires Node\.js (\d+) or later\./,
    'AGENTS.md': /Windows with Node (\d+), /,
    'skills/explore/SKILL.md': /Requires Node\.js (\d+)\+/,
    'skills/explore/references/bridge.md': /Requires Node (\d+)\+\./,
    'skills/explore/scripts/cli.mjs': /Explore agent bridge \(Node (\d+)\+\)/,
    'skills/explore/scripts/install.mjs': /Requires Node\.js (\d+)\+\./,
  };
  for (const [file, pattern] of Object.entries(statements)) {
    const found = (await read(file)).match(pattern);
    assert.ok(found, `${file} states the Node requirement`);
    assert.equal(Number(found[1]), minimumNode, `${file} names Node ${minimumNode}`);
  }
});
