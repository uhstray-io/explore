import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersionFile } from '../skills/explore/scripts/package-version.mjs';
import { versionProblems } from './version-check.mjs';
import { brokenReferenceLinks } from './reference-links.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// One process parses and links every module without running it (see module-check.mjs): a syntax error, a missing file
// or an import of a name that its module does not export fails here, naming the file.
const modules = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', path.join(root, 'scripts/module-check.mjs'), ...['scripts', 'tests', 'skills/explore'].map(dir => path.join(root, dir))], { stdio: 'inherit' });
if (modules.error) throw modules.error;
if (modules.status !== 0) process.exit(modules.status || 1);
const skillFile = path.join(root, 'skills/explore/SKILL.md');
const skill = await readFile(skillFile, 'utf8');
if (!/^---\r?\nname: explore\r?\ndescription: [^\r\n]+\r?\n---/.test(skill)) throw new Error('Skill requires the supported plain name and description frontmatter.');
// Links in SKILL.md and inside references/ (topic profiles included) must all resolve.
const broken = await brokenReferenceLinks(path.dirname(skillFile));
if (broken.length) throw new Error(`Broken reference links: ${broken.join('; ')}`);
const versionErrors = versionProblems({ packageJson: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')), versionJson: await readVersionFile(path.join(root, 'skills/explore')) });
if (versionErrors.length) throw new Error(versionErrors.join(' '));
console.log('JavaScript syntax, skill metadata, package version, and reference links in SKILL.md and references/ passed.');
