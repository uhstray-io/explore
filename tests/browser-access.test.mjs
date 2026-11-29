import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createBrowserAccess, launchCodeMinutes, keptTokens, connectedSeconds, sameSecret } from '../skills/explore/scripts/browser-access.mjs';
import { testRoot } from './helpers/temp.mjs';

// SEC-9 (#186): the launch code and the browser tokens, with a clock the test moves.
const runtime = async () => { const root = testRoot; await mkdir(root, { recursive: true }); return mkdtemp(path.join(root, 'browser-access-')); };

test('a launch code works once and only until it expires; asking again gives the same unused code', async () => {
  let clock = 1_000_000; const now = () => clock;
  const access = await createBrowserAccess(await runtime(), { now });
  const expiring = access.mint();
  assert.equal(access.mint(), expiring, 'an unused, unexpired code is given again');
  clock += launchCodeMinutes * 60_000 + 1;
  assert.equal(await access.exchange(expiring), null, 'an unused code expires');
  const code = access.mint();
  assert.notEqual(code, expiring, 'an expired code is replaced');
  const token = await access.exchange(code);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(await access.exchange(code), null, 'a used code stops working');
  assert.notEqual(access.mint(), code, 'a used code is replaced');
  for (const wrong of [undefined, 42, '', code.toUpperCase()]) assert.equal(await access.exchange(wrong), null);
});

test('a browser counts as connected only while it keeps calling, and its token survives a new start', async () => {
  let clock = 0; const now = () => clock, dir = await runtime();
  const access = await createBrowserAccess(dir, { now });
  assert.equal(access.connected(), false);
  const token = await access.exchange(access.mint());
  assert.equal(access.connected(), true);
  clock += connectedSeconds * 1000;
  assert.equal(access.connected(), false, 'a closed tab stops counting');
  const again = await createBrowserAccess(dir, { now });
  assert.equal(again.accepts(token), true); assert.equal(again.connected(), true);
  assert.equal(again.accepts('0'.repeat(64)), false); assert.equal(again.accepts(undefined), false);
  assert.doesNotMatch(await readFile(path.join(dir, 'browser-tokens.json'), 'utf8'), new RegExp(token), 'only a hash is kept');
});

test('only the newest tokens are kept, and a damaged file starts empty', async () => {
  const dir = await runtime(), access = await createBrowserAccess(dir);
  const tokens = [];
  for (let i = 0; i <= keptTokens; i++) tokens.push(await access.exchange(access.mint()));
  assert.equal(access.accepts(tokens[0]), false); assert.equal(access.accepts(tokens.at(-1)), true);
  await writeFile(path.join(dir, 'browser-tokens.json'), '{not json');
  assert.equal((await createBrowserAccess(dir)).accepts(tokens.at(-1)), false);
});

test('secrets compare equal only when they are the same string', () => {
  assert.equal(sameSecret('abc', 'abc'), true);
  assert.equal(sameSecret('abc', 'abd'), false); assert.equal(sameSecret('abc', 'abcd'), false);
  assert.equal(sameSecret(undefined, 'abc'), false);
});
