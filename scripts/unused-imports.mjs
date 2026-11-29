// The names a module imports and never uses (TEST-22, #208). There is no linter, so check.mjs runs this over every
// module: a dead import suggests a dependency the module does not have. Static `import … from` statements only; a
// name counts as used when it appears again outside the import and outside whole-line or block comments, as a word
// that is not a property (`.name`), a spread (`...name`) included.
const importStatement = /^import\s+([\w$\s,{}*]+?)\s+from\s+(['"])[^'"\n]+\2;?/gm;
export function importedNames(clause) {
  const names = [], named = clause.match(/\{([^}]*)\}/);
  for (const part of (named ? named[1] : '').split(',')) {
    const name = part.trim().split(/\s+as\s+/).pop();
    if (name) names.push(name);
  }
  const rest = clause.replace(/\{[^}]*\}/, '').split(',').map(part => part.trim()).filter(Boolean);
  for (const part of rest) names.push(part.startsWith('*') ? part.split(/\s+as\s+/).pop() : part);
  return names.filter(name => /^[\w$]+$/.test(name));
}
export function unusedImports(text) {
  const names = [...text.matchAll(importStatement)].flatMap(match => importedNames(match[1]));
  const body = text.replace(importStatement, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const escape = name => name.replace(/\$/g, '\\$');
  return names.filter(name => !new RegExp(`(?<![\\w$])(?<!(?<!\\.\\.)\\.)${escape(name)}(?![\\w$])`).test(body));
}
