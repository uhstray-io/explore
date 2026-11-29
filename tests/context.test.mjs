import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contextExcerpt, sections, sectionNames } from '../skills/explore/scripts/context.mjs';
import { Store } from '../skills/explore/scripts/store.mjs';
import { testDirectory } from './helpers/temp.mjs';

const exec = promisify(execFile);

function fixture() {
  return { id: 'map-test', revision: 17, jobs: [], edges: [], nodes: [{ id: 'node-test', title: 'Context fixture', status: 'explored', reviewState: 'unreviewed', prompt: 'Offline notes.', summary: 'A concise finding.', body: 'Long findings. '.repeat(2000), sources: [],
    questions: Array.from({ length: 30 }, (_, i) => ({ id: `q-${i}`, text: i ? `Later question ${i}` : 'Original privacy constraint?', answer: i ? 'Unrelated answer. '.repeat(100) : 'The fixture must never upload private notes.' })) }] };
}

test('targeted question retrieval finds early constraints without loading later history', () => {
  const map = fixture();
  const page = contextExcerpt(map, 'node-test', { section: 'questions', query: 'privacy constraint' });
  assert.equal(page.totalRecords, 30); assert.equal(page.matchingRecords, 1);
  assert.match(page.excerpt, /never upload private notes/); assert.doesNotMatch(page.excerpt, /Later question/);
  assert.equal(page.nextOffset, null); assert.ok(JSON.stringify(page).length < 800);
  assert.equal(contextExcerpt(map, 'node-test', { section: 'questions', question: 'q-0' }).excerpt, page.excerpt);
  assert.equal(contextExcerpt(map, 'node-test', { section: 'sources', query: 'absent' }).matchingRecords, 0);
});

test('pages reconstruct long evidence exactly and reject stale or invalid continuation', () => {
  const map = fixture();
  map.nodes[0].body = 'Unicode 🧠 and escaped text: "\\\n'.repeat(1200);
  let offset = 0, combined = '', calls = 0;
  do {
    const page = contextExcerpt(map, 'node-test', { section: 'findings', offset, revision: map.revision, limit: 6000 });
    assert.ok(JSON.stringify(page, null, 2).length <= 8000);
    combined += page.excerpt; offset = page.nextOffset; calls++;
  } while (offset !== null);
  assert.equal(combined, map.nodes[0].body); assert.ok(calls > 1);
  for (const options of [{ offset: 2 }, { revision: 16 }, { limit: 7000 }, { offset: -1 }, { section: 'secrets' }]) {
    assert.throws(() => contextExcerpt(map, 'node-test', options));
  }
  const before = structuredClone(map);
  contextExcerpt(map, 'node-test', { section: 'questions', query: 'privacy' });
  assert.deepEqual(map, before);
});

test('targeted reads label superseded questions and keep actual earlier answers', () => {
  const map = fixture();
  const at = '2026-10-29T12:00:00.000Z';
  map.nodes[0].questions = [{ id: 'answered', text: 'Who owns the data?', answer: 'The participants.', supersededAt: at },
    { id: 'superseded', text: 'How do offline conflicts merge?', answer: null, supersededAt: at },
    { id: 'current', text: 'Who can join?', answer: null }];
  const oldAnswer = contextExcerpt(map, 'node-test', { section: 'questions', question: 'answered' });
  assert.match(oldAnswer.excerpt, /Answer: The participants\./);
  assert.match(oldAnswer.excerpt, /Superseded: 2026-10-29/);
  const oldQuestion = contextExcerpt(map, 'node-test', { section: 'questions', question: 'superseded' });
  assert.match(oldQuestion.excerpt, /no answer recorded/);
  assert.doesNotMatch(oldQuestion.excerpt, /Awaiting answer/);
  assert.match(contextExcerpt(map, 'node-test', { section: 'questions', question: 'current' }).excerpt, /Awaiting answer/);
});

test('findings pages expose saved provenance and stale state without altering the text', () => {
  const map = fixture(), node = map.nodes[0];
  node.status = 'interrupted'; node.stale = true;
  map.jobs.push({ nodeId: node.id, status: 'completed', result: { summary: node.summary, body: node.body } });
  let page = contextExcerpt(map, node.id, { section: 'findings', limit: 6000 });
  assert.equal(page.contentKind, 'findings');
  assert.equal(page.stale, true);
  assert.equal(page.status, 'interrupted');
  assert.equal(page.reviewState, 'unreviewed');
  assert.equal(page.excerpt, node.body.slice(0, 6000));
  node.prompt = node.body = node.summary = 'A new user premise.'; node.stale = false;
  page = contextExcerpt(map, node.id, { section: 'findings' });
  assert.equal(page.contentKind, 'premise');
  assert.equal(page.stale, false);
  assert.equal(page.excerpt, 'A new user premise.');
});

test('one table names the read sections: each is read, the CLI usage and the error list them, and the packet hint offers all but discussion (#211)', async () => {
  const map = fixture();
  assert.deepEqual(sectionNames, Object.keys(sections));
  for (const section of sectionNames) assert.equal(contextExcerpt(map, 'node-test', { section }).section, section);
  assert.throws(() => contextExcerpt(map, 'node-test', { section: 'chat' }), error => sectionNames.every(name => error.message.includes(name)));
  const { stdout } = await exec(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), 'help']);
  assert.ok(stdout.includes(`--section ${sectionNames.join('|')}]`), 'the usage lists every section');
  const store = new Store(path.join(await testDirectory('context-sections-'), 'ideas'));
  const created = await store.create({ title: 'Sections', idea: 'Which sections does the packet offer?' });
  const packet = await store.claim('agent', created.id);
  const hinted = packet.retrieval.match(/--section (\S+)/)[1].split('|');
  assert.deepEqual(hinted, sectionNames.filter(name => name !== 'discussion'));
  // The summary's own list, the brief's hand-off line and `read --help` come from the same table (#168).
  const summary = contextExcerpt(map, 'node-test', { section: 'summary' }).excerpt;
  assert.deepEqual(/Sections: ([^.]+)\./.exec(summary)[1].split(', '), sectionNames.filter(name => name !== 'summary'));
  const { mapBrief } = await import('../skills/explore/scripts/brief.mjs');
  assert.ok(mapBrief(created).markdown.includes(`--section ${sectionNames.filter(name => name !== 'discussion').join('|')}\``), 'the brief hand-off offers the packet sections');
  const readHelp = (await exec(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), 'help', 'read'])).stdout;
  assert.ok(readHelp.includes(`--section ${sectionNames.join('|')}.`));
});
