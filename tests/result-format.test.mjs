import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { resultLimits, investigationResultFormat, researchResultFormat } from '../skills/explore/scripts/result-format.mjs';
import { optionLimits } from '../skills/explore/scripts/options.mjs';
import { maxSources } from '../skills/explore/scripts/fields.mjs';
import { glossMax, questionTextMax, whyMax } from '../skills/explore/assets/questions.js';
import { testRoot } from './helpers/temp.mjs';

// AGENT-10 (#275): the result format a packet prints is built from the limits its validator enforces.
const n = value => value.toLocaleString('en');

test('the investigation resultFormat states the limits the validator enforces', async () => {
  const f = investigationResultFormat;
  assert.match(f.summary, new RegExp(`at most ${resultLimits.summary} `));
  assert.match(f.body, new RegExp(`at most ${n(resultLimits.body)} `));
  assert.match(f.questions, new RegExp(`at most ${resultLimits.questions} `));
  for (const limit of [n(questionTextMax), whyMax, glossMax]) assert.ok(f.questions.includes(`(${limit})`), String(limit));
  assert.match(f.suggestions, new RegExp(`at most ${resultLimits.suggestions} `));
  assert.match(f.sources, new RegExp(`at most ${maxSources} `));
  assert.match(f.links, new RegExp(`at most ${resultLimits.links} `));
  assert.ok(JSON.stringify(f).length <= 1200, `${JSON.stringify(f).length} characters`);
  assert.ok(researchResultFormat.options.startsWith(`1-${optionLimits.options} `));

  // The same numbers are what the Store refuses one past.
  await mkdir(testRoot, { recursive: true });
  const store = new Store(path.join(await mkdtemp(path.join(testRoot, 'result-format-')), 'ideas'));
  const map = await store.create({ title: 'Limits', idea: 'A notebook.' });
  const packet = await store.claim('agent', map.id);
  // Each probe on its own: more than ten refused in a row would stop being taken (#167).
  const check = result => store.deliver(map.id, packet.jobId, packet.claimKey, result).then(() => null, error => error.errors?.map(e => e.field) ?? [error.message]).finally(() => store.rejections.clear());
  assert.deepEqual(await check({ summary: 's'.repeat(resultLimits.summary + 1), body: 'B.' }), ['summary']);
  assert.deepEqual(await check({ summary: 'S.', body: 'b'.repeat(resultLimits.body + 1) }), ['body']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', questions: Array.from({ length: resultLimits.questions + 1 }, (_, i) => `Question ${i}?`) }), ['questions']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', links: Array.from({ length: resultLimits.links + 1 }, () => ({ to: map.rootId, type: 'related_to' })) }), ['links']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', questions: [{ text: 'Q?', why: 'w'.repeat(whyMax + 1) }] }), ['questions[0].why']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', questions: [`${'q'.repeat(questionTextMax)}?`] }), ['questions[0].text']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', questions: [{ text: 'Q?', gloss: 'g'.repeat(glossMax + 1) }] }), ['questions[0].gloss']);
  const suggestion = { title: 'A direction', body: 'Why it matters.' };
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', suggestions: Array.from({ length: resultLimits.suggestions + 1 }, () => suggestion) }), ['suggestions']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', suggestions: [{ ...suggestion, title: 't'.repeat(resultLimits.suggestionTitle + 1) }] }), ['suggestions[0]']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', suggestions: [{ ...suggestion, body: 'b'.repeat(resultLimits.suggestionBody + 1) }] }), ['suggestions[0]']);
  const source = i => ({ title: `Source ${i}`, url: `https://example.com/${i}`, note: 'Supports the claim.' });
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', sources: Array.from({ length: maxSources + 1 }, (_, i) => source(i)) }), ['sources']);
  // Options: one past the count, and one past an option's title.
  const option = (i, extra = {}) => ({ id: `o${i}`, title: `Option ${i}`, description: 'What it is.', fit: 'Where it fits.', pros: ['A pro.'], cons: ['A con.'], ...extra });
  const recommendation = { optionId: 'o0', rationale: 'It fits.', mainTradeoff: 'Cost.' };
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', options: Array.from({ length: optionLimits.options + 1 }, (_, i) => option(i)), recommendation }), ['options']);
  assert.deepEqual(await check({ summary: 'S.', body: 'B.', options: [option(0, { title: 't'.repeat(optionLimits.title + 1) }), option(1)], recommendation }), ['options']);
  // At the limits themselves, the same shapes are accepted, so each refusal above is the one past the limit.
  assert.equal(await check({ summary: 'S.', body: 'B.', suggestions: Array.from({ length: resultLimits.suggestions }, (_, i) => ({ title: `Direction ${i}`, body: `Why direction ${i} matters.` })),
    sources: Array.from({ length: maxSources }, (_, i) => source(i)), options: Array.from({ length: optionLimits.options }, (_, i) => option(i, i ? {} : { title: 't'.repeat(optionLimits.title) })), recommendation }), null);
});
