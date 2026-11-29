// @ts-check
import { Problem } from './problem.mjs';
import { isCompleted, hasFindings } from './completion.mjs';
import { normalizeDoneWhen } from '../assets/done-when.js';
import { certaintyText, importanceName } from '../assets/questions.js';
import { comparisonLines } from './options.mjs';
import { limitationRecord } from './limitations.mjs';
import { claimRecord } from './claims.mjs';
import { reconsiderationLines } from './reconsider.mjs';
import { assumptionRecord } from './assumptions.mjs';
import { interpretationsOf } from '../assets/assumptions.js';
import { stanceOf } from '../assets/stance.js';
import { notesOf } from '../assets/jot.js';
import { discussionRecords } from './discussions.mjs';

const questionRecord = q => `## ${q.id}\nQuestion: ${q.text}\nImportance: ${importanceName(q.importance)}${
  q.why ? `\nWhy: ${q.why}` : ''
}\nAnswer: ${
  q.answer ?? (q.supersededAt ? '[Superseded after a premise changed; no answer recorded]' : '[Awaiting answer]')
}${
  q.answer ? `\nCertainty: ${certaintyText(q)}` : ''
}${
  (q.previousAnswers || []).map(p => `\nEarlier answer (${(p.replacedAt || '').slice(0, 10)}${p.wordingFix ? ', wording fix' : ''}): ${p.answer}`).join('')
}${
  q.deferredAt && !q.answer ? `\nSaved for later: ${q.deferredAt}` : ''
}${
  q.rating ? `\nRated: ${q.rating}${q.ratingReason ? ` — ${q.ratingReason}` : ''}` : ''
}${
  q.dismissedAt ? `\nDismissed: ${q.dismissedAt}; do not ask it again` : ''
}${
  q.replacedBy && q.replacedBy !== 'pending' ? `\nReplaced by: ${q.replacedBy}` : ''
}${
  q.answeredAt ? `\nAnswered: ${q.answeredAt}` : ''
}${
  q.supersededAt ? `\nSuperseded: ${q.supersededAt}` : ''
}`;

// The sections `read --node ID --section NAME` returns, in the order they are listed, each with what builds its records
// ({ map, node, options } in, a list of text records out). The CLI usage, the unknown-section error and the work
// packet's retrieval hint, the summary's own section list, the brief's hand-off line and `read --help` are all built
// from it (CORE-21, #211, #168). `inPacketHint: false` keeps a section out of that hint.
export const sections = {
  summary: {
    records: ({ map, node }) => [`# ${node.title}\nNode: ${node.id}\nWork: ${node.status}\nCompleted: ${isCompleted(map, node)}\nReview: ${node.reviewState}\nStale: ${!!node.stale}${
      node.doneWhen ? `\nDone when: ${normalizeDoneWhen(node.doneWhen)}` : ''
    }\n\n${node.summary}\n\nSections: ${
      sectionNames.filter(name => name !== 'summary').join(', ')
    }. Read only the section needed; query filters question/evidence records.`]
  },
  premise: { records: ({ node }) => [node.prompt || node.body] },
  findings: { records: ({ node }) => [node.body] },
  questions: { records: ({ node, options }) => node.questions.filter(q => !options.question || q.id === options.question).map(questionRecord) },
  options: { records: ({ map, node }) => node.options?.length ? [[...comparisonLines(node), ...reconsiderationLines(map, node, { format: text => text })].join('\n')] : [] },
  limitations: { records: ({ node }) => (node.limitations || []).map(record => limitationRecord(node, record).join('\n')) },
  claims: { records: ({ node }) => (node.claims || []).map(claim => claimRecord(node, claim).join('\n')) },
  assumptions: { records: ({ node }) => interpretationsOf(node).map(item => assumptionRecord(item).join('\n')) },
  notes: { records: ({ node }) => notesOf(node).map(note => note.text) }, // K8: the user's own words, in full.
  discussion: { inPacketHint: false, records: ({ map, node }) => discussionRecords(map, node) }, // H6: people talking, never an answer.
  sources: { records: ({ node }) => node.sources.map(s => `## ${s.title}\nURL: ${s.url}\nRetrieved: ${s.retrievedAt}\nStance: ${stanceOf(s) ?? 'not recorded'}\nEvidence: ${s.note}`) },
  relationships: { records: ({ map, node }) => map.edges.filter(e => e.from === node.id || e.to === node.id).map(e => `${e.from} ${e.type} ${e.to}`) },
};
export const sectionNames = Object.keys(sections);
// The sections a work packet's retrieval hint offers, as `a|b|c`.
export const packetSections = sectionNames.filter(name => sections[name].inPacketHint !== false).join('|');
const unknownSection = `Unknown section. Use ${sectionNames.slice(0, -1).join(', ')}, or ${sectionNames.at(-1)}.`;

// Pages are tied to a map revision so a resumed read cannot silently mix versions.
export function contextExcerpt(map, nodeId, options = {}) {
  const node = map.nodes.find(n => n.id === nodeId);
  if (!node) throw new Problem('Node not found.', 404);
  const section = options.section || 'summary';
  const offset = Number(options.offset ?? 0), limit = Number(options.limit ?? 4000);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 6000) throw new Problem('Use a non-negative offset and a limit from 1 to 6000.');
  if (offset > 0 && options.revision == null) throw new Problem('Pass the returned revision when continuing a page.', 409);
  if (options.revision != null && Number(options.revision) !== map.revision) throw new Problem('The map changed. Restart this read at offset 0.', 409);
  const query = String(options.query || '').trim().toLowerCase();
  if (query.length > 500) throw new Problem('Search query must be at most 500 characters.');
  if (!Object.hasOwn(sections, section)) throw new Problem(unknownSection);
  let records = sections[section].records({ map, node, options });
  if (options.question && section !== 'questions') throw new Problem('Question IDs require the questions section.');
  if (options.question && !node.questions.some(q => q.id === options.question)) throw new Problem('Question not found.', 404);
  const totalRecords = records.length;
  if (query) records = records.filter(record => record.toLowerCase().includes(query));
  const source = records.join('\n\n');
  if (offset > source.length) throw new Problem('Offset is beyond this section.');
  const response = { mapId: map.id, revision: map.revision, nodeId, section, status: node.status, reviewState: node.reviewState, stale: !!node.stale,
    ...(['summary', 'findings'].includes(section) ? { contentKind: hasFindings(map, node) ? 'findings' : 'premise' } : {}), totalRecords, matchingRecords: records.length,
    totalCharacters: source.length, offset, excerpt: source.slice(offset, offset + limit), nextOffset: null };
  const finish = () => { response.nextOffset = offset + response.excerpt.length < source.length ? offset + response.excerpt.length : null; };
  finish();
  // Escaped strings can be much larger than their raw text; cap serialized output too.
  while (JSON.stringify(response, null, 2).length > 8000) { response.excerpt = response.excerpt.slice(0, Math.max(1, Math.floor(response.excerpt.length * .8))); finish(); }
  return response;
}
