// The SKILL.md frontmatter rules of the Agent Skills specification (https://agentskills.io/specification), checked
// without a YAML parser: the block is plain `key: value` lines, and `metadata` may hold indented `key: value` lines.
export const FRONTMATTER_RULES = 'name, description and compatibility limits, allowed keys, and at most 500 lines';
const KEYS = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];
const MAX_LINES = 500;

// Problems with `skill` (the text of SKILL.md) for a skill in a folder called `folderName`; an empty list means it complies.
export function skillProblems(skill, folderName) {
  const lines = skill.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') return ['SKILL.md must start with a --- frontmatter block.'];
  const end = lines.indexOf('---', 1);
  if (end < 0) return ['The SKILL.md frontmatter block is not closed with ---.'];
  const problems = [], fields = new Map();
  let key = null;
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    if (/^\s/.test(line)) {
      if (key !== 'metadata' || !/^\s+[^\s:][^:]*:\s*\S/.test(line)) problems.push(`Unexpected indented line in the frontmatter: ${line.trim()}`);
      continue;
    }
    const match = /^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/.exec(line);
    if (!match) { problems.push(`The frontmatter line is not "key: value": ${line}`); key = null; continue; }
    [, key] = match;
    if (!KEYS.includes(key)) problems.push(`Unknown frontmatter key: ${key}.`);
    else if (fields.has(key)) problems.push(`Duplicate frontmatter key: ${key}.`);
    fields.set(key, match[2].trim());
  }
  const name = fields.get('name'), description = fields.get('description'), compatibility = fields.get('compatibility');
  if (name === undefined) problems.push('The frontmatter needs a name.');
  else {
    if (name.length > 64) problems.push('The name is longer than 64 characters.');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) problems.push('The name may only hold lowercase letters, digits and single hyphens, and must not start or end with a hyphen.');
    if (name !== folderName) problems.push(`The name (${name}) must match the folder name (${folderName}).`);
  }
  if (description === undefined || !description) problems.push('The frontmatter needs a non-empty description.');
  else if (description.length > 1024) problems.push(`The description is ${description.length} characters; the limit is 1024.`);
  if (compatibility !== undefined && compatibility.length > 500) problems.push('The compatibility text is longer than 500 characters.');
  if (lines.length - (lines.at(-1) === '' ? 1 : 0) > MAX_LINES) problems.push(`SKILL.md is longer than ${MAX_LINES} lines.`);
  return problems;
}
