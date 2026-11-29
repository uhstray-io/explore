// Parses and links every .mjs and .js module under the given folders in one process, without running any of them.
// `node --check` only parses, so an import of a name its module does not export passes it and shows up in a browser.
// Needs --experimental-vm-modules (scripts/check.mjs passes it). Usage: node --experimental-vm-modules scripts/module-check.mjs <folder>...
// It also reports a name a module imports and never uses (unused-imports.mjs).
// Exit 0 when every module parses and links; 1 with one `file: problem` line per fault otherwise.
import vm from 'node:vm';
import { builtinModules } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unusedImports } from './unused-imports.mjs';

const roots = process.argv.slice(2).map(root => path.resolve(root));
if (!roots.length) { console.error('Usage: module-check.mjs <folder>...'); process.exit(2); }
async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : path.join(directory, entry.name)))).flat();
}
const files = (await Promise.all(roots.map(walk))).flat().filter(file => /\.(mjs|js)$/.test(file)).sort();
const context = vm.createContext({});
const modules = new Map(), syntaxErrors = new Map(), builtins = new Map(), problems = [];
const display = file => path.relative(process.cwd(), file) || file;

// A module is created (and so parsed) once; a file that does not parse is remembered, not retried.
async function load(file) {
  if (modules.has(file)) return modules.get(file);
  if (syntaxErrors.has(file)) throw new Error(`imports ${display(file)}, which has a syntax error`);
  let text;
  try { text = await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'EISDIR') throw new Error(`imports ${display(file)}, which does not exist`); throw error; }
  try { modules.set(file, new vm.SourceTextModule(text, { identifier: pathToFileURL(file).href, context })); }
  catch (error) { syntaxErrors.set(file, error); throw error; }
  const unused = unusedImports(text);
  if (unused.length) problems.push({ file, message: `imports ${unused.join(', ')} but never uses ${unused.length === 1 ? 'it' : 'them'}` });
  return modules.get(file);
}
// Builtins answer with their real export names, so `import { nope } from 'node:fs'` fails too.
async function builtin(specifier) {
  if (!builtins.has(specifier)) {
    const real = await import(specifier), names = Object.keys(real);
    builtins.set(specifier, new vm.SyntheticModule(names, function () { for (const name of names) this.setExport(name, real[name]); }, { context }));
  }
  return builtins.get(specifier);
}
async function linker(specifier, referencing) {
  if (specifier.startsWith('node:') || builtinModules.includes(specifier)) return builtin(specifier.startsWith('node:') ? specifier : `node:${specifier}`);
  if (!/^\.\.?\//.test(specifier)) throw new Error(`imports "${specifier}", which is not a relative path or a node: builtin`);
  return load(path.resolve(path.dirname(fileURLToPath(referencing.identifier)), specifier));
}

for (const file of files) {
  try { await load(file); } catch (error) { if (syntaxErrors.get(file) === error) problems.push({ file, syntax: true }); else problems.push({ file, message: error.message }); }
}
for (const file of files) {
  const module = modules.get(file);
  if (!module || module.status !== 'unlinked') continue;
  try { await module.link(linker); }
  catch (error) { problems.push({ file, message: error.message }); }
}

for (const problem of problems.filter(problem => problem.syntax)) {
  // Node's own report keeps the usual file, line and caret.
  const result = spawnSync(process.execPath, ['--check', problem.file], { stdio: 'inherit' });
  if (result.status === 0) console.error(`${display(problem.file)}: ${syntaxErrors.get(problem.file).message}`);
}
for (const problem of problems.filter(problem => !problem.syntax)) console.error(`${display(problem.file)}: ${problem.message}`);
process.exit(problems.length ? 1 : 0);
