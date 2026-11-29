import test from 'node:test';
import assert from 'node:assert/strict';
import { glyphs, badges } from '../skills/explore/assets/glyphs.js';
import { nodeParts } from '../skills/explore/assets/canvas-view.js';

test('no kind of idea is drawn with the accepted or flagged mark (UX-27)', () => {
  const kinds = new Set(Object.values(glyphs));
  for (const mark of [badges.accepted, badges.stale]) assert.ok(!kinds.has(mark), `${mark} is a status, not a kind`);
  assert.equal(glyphs.decision, '◆');
  // The only shared mark is ?, and it means the same on both: a question.
  assert.deepEqual(Object.entries(glyphs).filter(([, mark]) => Object.values(badges).includes(mark)).map(([kind]) => kind), ['question']);
});

test('the canvas badges are the ones listed beside the kind symbols', () => {
  const view = { rootId: 'r', hiddenBelow: new Map(), domains: {}, selected: null, tabStop: null };
  const badge = node => nodeParts({ id: 'n', parentId: 'r', title: 'An idea', status: 'explored', questions: [], ...node }, view).inner.match(/<span class="node-badge" aria-hidden="true">([^<]*)<\/span>/)?.[1];
  assert.deepEqual([badge({ stale: true }), badge({ status: 'awaiting-answer' }), badge({ reviewState: 'accepted' }), badge({})], [badges.stale, badges.answer, badges.accepted, '']);
});
