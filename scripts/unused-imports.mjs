// The names a module imports and never uses (TEST-22, #208). There is no linter, so check.mjs runs this over every
// module: a dead import suggests a dependency the module does not have. Static `import … from` statements only; a
// name counts as used when it appears again in code outside the import, as a word that is not a property (`.name`),
// a spread (`...name`) included. Comments and the text of strings, templates and regular expressions are not code,
// so a `/*` inside a string or an `import … from` line inside a template is never misread (#451 review).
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

// A `/` starts a regular expression, not a division, after these characters or keywords.
const beforeRegExp = /(?:[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await))$/;
function startsRegExp(out) {
  let end = out.length;
  while (end > 0 && /\s/.test(out[end - 1])) end--;
  return end === 0 || beforeRegExp.test(out.slice(Math.max(0, end - 7), end));
}

// The text with every comment removed and the inside of every string, template and regular expression blanked.
// Delimiters, `${…}` expressions and newlines stay, so line starts and the code around them are unchanged.
export function codeOnly(text) {
  let out = '', i = 0;
  const templates = []; // for each open `${`, the depth of `{` inside it
  const blank = char => (char === '\n' ? '\n' : ' ');
  const template = () => { // from just after a backtick or the `}` that closes a `${`
    while (i < text.length) {
      const char = text[i];
      if (char === '\\') { out += blank(char) + blank(text[i + 1] ?? ''); i += 2; continue; }
      if (char === '`') { out += char; i++; return; }
      if (char === '$' && text[i + 1] === '{') { out += '${'; i += 2; templates.push(0); return; }
      out += blank(char); i++;
    }
  };
  while (i < text.length) {
    const char = text[i], next = text[i + 1];
    if (char === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2), stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (char === "'" || char === '"') {
      out += char; i++;
      while (i < text.length && text[i] !== char && text[i] !== '\n') {
        if (text[i] === '\\') { out += ' '; i++; }
        out += blank(text[i] ?? ''); i++;
      }
      if (text[i] === char) { out += char; i++; }
    } else if (char === '`') {
      out += char; i++; template();
    } else if (char === '/' && startsRegExp(out)) {
      out += char; i++;
      let inClass = false;
      while (i < text.length && text[i] !== '\n' && (inClass || text[i] !== '/')) {
        if (text[i] === '\\') { out += ' '; i++; } else if (text[i] === '[') inClass = true; else if (text[i] === ']') inClass = false;
        out += blank(text[i] ?? ''); i++;
      }
      if (text[i] === '/') { out += '/'; i++; }
    } else if (char === '}' && templates.length && templates.at(-1) === 0) {
      templates.pop(); out += char; i++; template();
    } else {
      if (templates.length && char === '{') templates[templates.length - 1]++;
      if (templates.length && char === '}') templates[templates.length - 1]--;
      out += char; i++;
    }
  }
  return out;
}

export function unusedImports(text) {
  const code = codeOnly(text);
  const names = [...code.matchAll(importStatement)].flatMap(match => importedNames(match[1]));
  const body = code.replace(importStatement, '');
  const escape = name => name.replace(/\$/g, '\\$');
  return names.filter(name => !new RegExp(`(?<![\\w$])(?<!(?<!\\.\\.)\\.)${escape(name)}(?![\\w$])`).test(body));
}
