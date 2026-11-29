import test from 'node:test';
import assert from 'node:assert/strict';
import { safeHttpUrl, sourceLinkHtml } from '../skills/explore/assets/html.js';
import { claimsHtml } from '../skills/explore/assets/claims.js';
import { limitationsHtml } from '../skills/explore/assets/limitations.js';
import { sourceLibrary, sourcesHtml } from '../skills/explore/assets/sources.js';
import { questionResearchHtml } from '../skills/explore/assets/workspace-view.js';

// #146: a map pulled from Git is not checked on the way in, so only web addresses become links, and every link opens
// without handing the new tab this page. Illustrative values only.
const hostile = ['javascript:alert(1)', ' javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'vscode://open', 'https//missing-colon', 'http:no-slashes', ''];
const links = html => [...html.matchAll(/<a\b[^>]*>/g)].map(match => match[0]);

test('only http and https addresses are web links; anything else is not', () => {
  assert.equal(safeHttpUrl('https://example.org/a?b=1#c'), 'https://example.org/a?b=1#c');
  assert.equal(safeHttpUrl('HTTP://example.org'), 'HTTP://example.org');
  for (const value of [...hostile, null, undefined, 42, {}]) assert.equal(safeHttpUrl(value), null, String(value));
});

test('a source link opens in a new tab with noopener noreferrer, or is plain text', () => {
  assert.equal(sourceLinkHtml('https://example.org/"x"', 'Study', { className: 'evidence-link' }), '<a class="evidence-link" href="https://example.org/&quot;x&quot;" target="_blank" rel="noopener noreferrer">Study</a>');
  for (const value of hostile) assert.equal(sourceLinkHtml(value, 'Study'), '<span>Study</span>');
});

test('claims, conflicts, the source library and question research link only web addresses', () => {
  const sources = [{ url: 'https://example.org/good', title: 'Good', note: 'fine' }, ...hostile.map((url, index) => ({ url, title: `Bad ${index}`, note: 'n' }))];
  const node = { id: 'node-1', title: 'Idea', sources, claims: [{ id: 'claim-1', text: 'A claim', support: sources.map(source => ({ source: source.url, passage: 'quoted' })) }],
    limitations: [{ id: 'lim-1', kind: 'conflict', summary: 'They disagree', nextStep: 'Look again', sources: sources.map(source => source.url) }] };
  const map = { id: 'map-1', rootId: 'node-1', nodes: [node], edges: [], jobs: [] };
  const job = { id: 'job-1', type: 'question-research', status: 'completed', subjectId: 'q-1', nodeId: 'node-1', finishedAt: '2026-11-28T10:00:00.000Z', result: { summary: 'Research.', options: [], sources } };
  const pages = {
    claims: claimsHtml(node),
    limitations: limitationsHtml(node, { live: true, map }),
    library: sourcesHtml(sourceLibrary(map)),
    research: questionResearchHtml({ question: { id: 'q-1', text: 'Which?' }, jobs: [job], listening: false, seen: new Set() }),
  };
  for (const [name, html] of Object.entries(pages)) {
    const found = links(html);
    assert.ok(found.length >= 1, `${name} links the web address`);
    for (const link of found) {
      assert.match(link, /href="https:\/\/example\.org\/good"/, `${name}: ${link}`);
      assert.match(link, /rel="noopener noreferrer"/, `${name}: ${link}`);
    }
    assert.doesNotMatch(html, /href="(?!https:)/i, name);
  }
});
