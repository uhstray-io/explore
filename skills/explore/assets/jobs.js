// @ts-check
// Which of a map's jobs are branch investigations, earlier results of an idea, or proposals of one kind.
// A branch investigation (not a question or map-wide job), and one of an idea's results that is no longer its current
// finding: stale, or replaced since (the idea's summary or body differ). Node Markdown and the source library (K10)
// both list these as earlier results.
// A map's proposals of one kind (F1 map jobs): Check answers' from before types were recorded have none.
export const proposalsOf = (map, type) => (map.proposals ?? []).filter(proposal => (proposal.type ?? 'check-answers') === type);
export const isInvestigationJob = job => !job.type || job.type === 'investigate';
export const isEarlierResult = (job, node) => job.nodeId === node.id && isInvestigationJob(job) && !!job.result && (!!job.stale || job.result.summary !== node.summary || job.result.body !== node.body);
