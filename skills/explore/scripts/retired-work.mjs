// @ts-check
// Kinds of work an earlier Explore could queue and this one no longer offers. Maps from then still open (format 1 is
// preserved): nothing will ever run their open requests of these kinds, so those are cancelled, and private texts a
// removed kind kept on its jobs (`drop`) are dropped. Anything else stays: finished results remain readable.
const retiredKinds = {
  // Tidy my wording (removed by #363) kept the user's draft answer and the agent's tidied copy.
  'clean-answer': { drop: ['input', 'result', 'transient'] },
  // Explain this question (removed by #364, now a gloss written when a question is asked): finished explanations
  // stay under their question, read-only.
  'question-help': {},
  // The decision record (F5, removed by #360, now a handoff format) and the full ADR process (F6, removed by #355):
  // their proposals stay listed read-only under Earlier decision records.
  'adr-draft': {}, 'adr-questions': {}, 'adr-update': {},
};
// No registry may reuse these names: an old map's jobs of these kinds would be taken for new work.
export const retiredJobTypes = new Set(Object.keys(retiredKinds));
const stopped = 'Explore no longer offers this kind of work.';

// Cancels open retired work and drops its private texts, in place. Returns whether anything changed.
export function retireRemovedWork(map, at = new Date().toISOString()) {
  let changed = false;
  for (const job of map?.jobs ?? []) {
    const kind = Object.hasOwn(retiredKinds, job?.type) ? retiredKinds[job.type] : null;
    if (!kind) continue;
    if (job.status === 'queued' || job.status === 'running') { Object.assign(job, { status: 'cancelled', finishedAt: at, error: stopped }); changed = true; }
    for (const field of kind.drop ?? []) if (Object.hasOwn(job, field)) { delete job[field]; changed = true; }
  }
  return changed;
}
