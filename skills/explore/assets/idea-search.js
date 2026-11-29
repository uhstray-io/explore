// @ts-check
// Find an idea and the command palette (UX-12): ideas matched by title first, then by their other text.
// Find an idea's rule, which the command palette shares (UX-12): the text, ignoring case, in an idea's title, summary,
// premise, findings, questions, answers or sources, the fields Search all maps reads. Title matches come first, then
// summary, then the rest, each in map order, and each match names its field. The open map is in memory, so this stays
// local; its lowercase text is built once per list of ideas (each fetched map is a new one), as maps reach thousands.
const searchIndexes = new WeakMap(), fieldRank = field => ({ title: 0, summary: 1 }[field] ?? 2);
function searchIndex(nodes) {
  if (!searchIndexes.has(nodes)) searchIndexes.set(nodes, nodes.map(node => {
    const premise = node.prompt || node.body;
    const fields = [['title', node.title], ['summary', node.summary], ['premise', premise], ['findings', node.body !== premise ? node.body : ''],
      ...(node.questions || []).flatMap(question => [['question', question.text], ['answer', question.answer]]),
      ...(node.sources || []).map(source => ['source', `${source.title ?? ''}. ${source.note ?? ''}`])];
    return { node, fields: fields.filter(([, value]) => value).map(([field, value]) => [field, String(value).toLowerCase()]) };
  }));
  return searchIndexes.get(nodes);
}
// [{ node, field }] for every idea that matches, best field first.
export function ideaSearch(nodes, query) {
  const text = String(query ?? '').trim().toLowerCase(), hits = [];
  for (const { node, fields } of searchIndex(nodes)) {
    const hit = text ? fields.find(([, value]) => value.includes(text)) : ['title'];
    if (hit) hits.push({ node, field: hit[0] });
  }
  return hits.sort((a, b) => fieldRank(a.field) - fieldRank(b.field));
}
export const ideaMatches = (nodes, query) => ideaSearch(nodes, query).map(hit => hit.node);
// The command palette's results: available actions whose label contains the text, then, once there is text, up to
// 12 matching ideas.
export function commandResults(commands, nodes, query) {
  const text = String(query ?? '').trim().toLowerCase(), ideas = text ? ideaMatches(nodes, text) : [];
  return { actions: commands.filter(command => command.label.toLowerCase().includes(text)), ideas: ideas.slice(0, 12), ideaTotal: ideas.length };
}
