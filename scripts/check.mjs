import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersionFile } from '../skills/explore/scripts/package-version.mjs';
import { versionProblems } from './version-check.mjs';
import { skillProblems, FRONTMATTER_RULES } from './skill-frontmatter.mjs';
import { brokenReferenceLinks, brokenRepositoryLinks } from './reference-links.mjs';
import { vocabularyProblems } from './vocabulary.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// One process parses and links every module without running it (see module-check.mjs): a syntax error, a missing file
// an import of a name that its module does not export, or an imported name the module never uses fails here, naming the file.
const modules = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', path.join(root, 'scripts/module-check.mjs'), ...['scripts', 'tests', 'skills/explore'].map(dir => path.join(root, dir))], { stdio: 'inherit' });
if (modules.error) throw modules.error;
if (modules.status !== 0) process.exit(modules.status || 1);
const skillFile = path.join(root, 'skills/explore/SKILL.md');
const skill = await readFile(skillFile, 'utf8');
const frontmatterErrors = skillProblems(skill, path.basename(path.dirname(skillFile)));
if (frontmatterErrors.length) throw new Error(`SKILL.md frontmatter: ${frontmatterErrors.join(' ')}`);
// Links in SKILL.md and inside references/ (topic profiles included) must all resolve.
const broken = await brokenReferenceLinks(path.dirname(skillFile));
if (broken.length) throw new Error(`Broken reference links: ${broken.join('; ')}`);
// Links in every other Markdown file may point anywhere inside the repository.
const brokenElsewhere = await brokenRepositoryLinks(root);
if (brokenElsewhere.length) throw new Error(`Broken repository links: ${brokenElsewhere.join('; ')}`);
const versionErrors = versionProblems({ packageJson: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')), versionJson: await readVersionFile(path.join(root, 'skills/explore')) });
if (versionErrors.length) throw new Error(versionErrors.join(' '));
// The words CONTEXT.md retired stay out of the page and its modules (UX-25).
const retired = await vocabularyProblems(path.join(root, 'skills/explore/assets'));
if (retired.length) throw new Error(`Retired words in what the app shows (see CONTEXT.md): ${retired.join('; ')}`);
console.log(`JavaScript syntax and imports, skill metadata (${FRONTMATTER_RULES}), package version, reference links in SKILL.md and references/, links in every other Markdown file, and the app's vocabulary passed.`);
