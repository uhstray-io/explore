import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { glyphs, badges } from '../skills/explore/assets/glyphs.js';

test('no kind of idea is drawn with the accepted or flagged mark (UX-27)', () => {
  const kinds = new Set(Object.values(glyphs));
  for (const mark of [badges.accepted, badges.stale]) assert.ok(!kinds.has(mark), `${mark} is a status, not a kind`);
  assert.equal(glyphs.decision, '◆');
  // The only shared mark is ?, and it means the same on both: a question.
  assert.deepEqual(Object.entries(glyphs).filter(([, mark]) => Object.values(badges).includes(mark)).map(([kind]) => kind), ['question']);
});

test('the canvas badges are the ones listed beside the kind symbols', async () => {
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  const badge = app.match(/<span class="node-badge" aria-hidden="true">\$\{(.*?)\}<\/span>/)?.[1];
  assert.ok(badge, 'the node badge is still rendered in app.js');
  assert.deepEqual([...badge.matchAll(/'(.)'/g)].map(match => match[1]), [badges.stale, badges.answer, badges.accepted]);
});
