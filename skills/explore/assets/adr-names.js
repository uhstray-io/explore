// Decision record file names (F5, F6), with nothing imported, so map validation and the file rules can use them.
// A record's file is four digits, then lowercase words joined by hyphens (at most 60), .md, directly in its folder.
export function adrName(relative, directory = 'docs/adr') {
  if (typeof relative !== 'string' || !relative.startsWith(`${directory}/`)) return null;
  const name = /^(\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)$/.exec(relative.slice(directory.length + 1))?.[1];
  return name && name.length <= 4 + 1 + 60 + 3 ? name : null;
}
export const adrFileMax = 64 * 1024; // A record's file, at most.
export const adrPath = (number, slug, directory = 'docs/adr') => `${directory}/${String(number).padStart(4, '0')}-${slug}.md`;
