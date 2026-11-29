// @ts-check
// Feature use across saved maps (#350, replacing J1's structure and activity counts): which features each map has
// used, read from the events the Store already records in `map.history` and the type of each job in `map.jobs` (the
// `job-queued` event records the job's label, not its type). It reads and never writes, queues work or calls a model,
// and nothing leaves the machine. A map that cannot be read, or holds data it cannot count, is listed as left out,
// never counted as empty. Old maps whose events predate a feature simply show zero for it.
import { isRecord } from './fields.mjs';

// Features the 2026-11-28 review removed. Old maps still carry their events, so they are named, not counted as Other.
const removed = new Set(['Tidy my wording', 'Explain this question', 'Compare with my criteria', 'Inbox', 'Draft an ADR', 'ADR process', 'Merge from a branch']);

// Every event type the Store records, by feature. A test keeps this complete: a new event without a feature fails it.
export const eventFeatures = {
  'activated': 'Explore a direction', 'suggested': 'Add a direction', 'renamed': 'Rename an idea', 'example-created': 'Example map',
  'answered': 'Answer questions', 'answer-changed': 'Change an answer', 'answer-reworded': 'Save without re-running',
  'answer-state-set': 'How sure an answer is', 'answer-deferred': 'Answer later',
  'accepted': 'Review findings', 'reaffirmed': 'Review findings', 'cleared': 'Review findings',
  'revised': 'Revise a premise', 'previous-premise': 'Revise a premise', 'revision-suggested': 'Revise a premise',
  'cancelled': 'Stop work', 'job-cancelled': 'Stop work', 'repeat-stopped': 'Stop work',
  'job-queued': 'Agent work', 'started': 'Agent work', 'result': 'Agent work', 'job-result': 'Agent work', 'stale-result': 'Agent work', 'failed': 'Agent work', 'interrupted': 'Agent work', 'released': 'Agent work',
  'question-rated': 'Rate a question', 'question-dismissed': 'Dismiss a question', 'question-restored': 'Dismiss a question',
  'linked': 'Links between ideas', 'unlinked': 'Links between ideas',
  'branch-restored': 'Restore a branch', 'branch-restarted': 'Restart a branch', 'version-restored': 'Restore a version', 'change-undone': 'Undo',
  'proposal-reviewed': 'Keep or dismiss review points',
  'glossary-added': 'Glossary', 'glossary-edited': 'Glossary', 'glossary-removed': 'Glossary', 'glossary-accepted': 'Glossary', 'glossary-dismissed': 'Glossary', 'glossary-proposed': 'Glossary',
  'guidance-changed': 'Goal and mode', 'done-when-set': 'Done when', 'disprove-if-set': 'Assumptions register', 'outcome-recorded': 'Record outcome',
  'alternative-suggested': 'What-if alternatives', 'alternative-preferred': 'What-if alternatives',
  'commented': 'Discussions', 'discussion-resolved': 'Discussions', 'discussion-reopened': 'Discussions', 'discussion-passed': 'Discussions',
  'assignment-requested': 'Assignments', 'assignment-taken': 'Assignments', 'assignment-passed': 'Assignments', 'assignment-done': 'Assignments',
  'project-brief-edited': 'Project context', 'project-brief-approved': 'Project context', 'project-brief-discarded': 'Project context', 'project-brief-cleared': 'Project context',
  'map-merged': 'Resolve a Git conflict',
  'thought-added': 'Inbox', 'thought-edited': 'Inbox', 'thought-discarded': 'Inbox', 'thought-placed': 'Inbox',
  'criteria-set': 'Compare with my criteria', 'reconsideration-adopted': 'Compare with my criteria', 'reconsideration-dismissed': 'Compare with my criteria',
  'adr-settings-changed': 'ADR process', 'adr-question-answered': 'Draft an ADR', 'adr-saved': 'ADR process', 'adr-updated': 'ADR process',
  'adr-proposed': 'ADR process', 'adr-accepted': 'ADR process', 'adr-deprecated': 'ADR process', 'adr-superseded': 'ADR process',
};
// Every job type, by feature. A job without a type is a branch investigation.
export const jobFeatures = {
  'investigate': 'Branch investigations', 'check-answers': 'Check answers', 'challenge': 'Challenge decisions',
  'question-research': 'Help me answer', 'regenerate-question': 'Regenerate a question', 'handoff': 'Implementation handoff', 'project-brief': 'Project context',
  'clean-answer': 'Tidy my wording', 'question-help': 'Explain this question', 'reconsider': 'Compare with my criteria', 'sort-thoughts': 'Inbox',
  'adr-draft': 'Draft an ADR', 'adr-questions': 'Draft an ADR', 'adr-update': 'ADR process',
};
const maxExcluded = 20, maxOther = 40;
// A saved time as an ISO string, or null when it is not one a date can hold.
const isoTime = value => { const at = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(at) ? new Date(at).toISOString() : null; };
const named = feature => (removed.has(feature) ? `${feature} (removed)` : feature);

// `entries` as Store.eachMap gives them: { id, map } or { id, error|problem }. `archived`: 'exclude' or 'include'.
// Each feature row: { feature, maps (how many used it), uses, lastUsed (ISO or null) }; Other also lists its raw types.
export function featureUse(entries, { archived = 'exclude' } = {}) {
  const rows = new Map(), other = new Map(), excluded = [];
  let counted = 0, archivedLeftOut = 0;
  const count = (table, key, mapId, at) => {
    if (!table.has(key)) table.set(key, { maps: new Set(), uses: 0, lastUsed: null });
    const row = table.get(key); row.maps.add(mapId); row.uses++;
    if (at && (!row.lastUsed || at > row.lastUsed)) row.lastUsed = at;
  };
  for (const entry of entries) {
    if (!entry.map) { excluded.push({ id: entry.id, problem: entry.problem ?? entry.error?.code ?? 'unreadable' }); continue; }
    const map = entry.map, history = map.history ?? [], jobs = map.jobs ?? [];
    if (archived !== 'include' && map.library?.archived) { archivedLeftOut++; continue; }
    if (!Array.isArray(history) || !Array.isArray(jobs) || !history.every(isRecord) || !jobs.every(isRecord)) { excluded.push({ id: entry.id, problem: 'unexpected-shape' }); continue; }
    counted++;
    const record = (table, type, at) => {
      const feature = Object.hasOwn(table, type) ? table[type] : null;
      if (feature) count(rows, feature, entry.id, at); else count(other, `${table === jobFeatures ? 'job' : 'event'} ${String(type).slice(0, 80)}`, entry.id, at);
    };
    for (const event of history) {
      // Merge from a branch (H4, removed by #356) recorded `map-merged` too, with detail "Merged …"; resolving a Git conflict does not.
      if (event.type === 'map-merged' && String(event.detail ?? '').startsWith('Merged ')) count(rows, 'Merge from a branch', entry.id, isoTime(event.at));
      else record(eventFeatures, event.type, isoTime(event.at));
    }
    for (const job of jobs) record(jobFeatures, job.type ?? 'investigate', isoTime(job.createdAt));
  }
  const shape = (feature, row) => ({ feature, maps: row.maps.size, uses: row.uses, lastUsed: row.lastUsed });
  const byUse = (a, b) => b.uses - a.uses || a.feature.localeCompare(b.feature);
  const used = [...rows].map(([feature, row]) => shape(named(feature), row)).sort(byUse);
  if (other.size) { // Last, whatever its count, with the raw types so a feature without a mapping is seen.
    const types = [...other].map(([type, row]) => ({ type, uses: row.uses })).sort((a, b) => b.uses - a.uses || a.type.localeCompare(b.type));
    const all = { maps: new Set([...other.values()].flatMap(row => [...row.maps])), uses: types.reduce((sum, type) => sum + type.uses, 0), lastUsed: [...other.values()].map(row => row.lastUsed).filter(Boolean).sort().at(-1) ?? null };
    used.push({ ...shape('Other', all), types: types.slice(0, maxOther), moreTypes: Math.max(0, types.length - maxOther) });
  }
  const known = new Set([...Object.values(eventFeatures), ...Object.values(jobFeatures)]);
  const unused = [...known].filter(feature => !rows.has(feature) && !removed.has(feature)).sort((a, b) => a.localeCompare(b));
  return { maps: { counted, archivedLeftOut, excluded: excluded.slice(0, maxExcluded), excludedMore: Math.max(0, excluded.length - maxExcluded) },
    features: used, unused };
}
