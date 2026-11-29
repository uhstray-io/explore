import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersionFile } from '../skills/explore/scripts/package-version.mjs';
import { versionProblems } from './version-check.mjs';
import { skillProblems, FRONTMATTER_RULES } from './skill-frontmatter.mjs';
import { typeScaleProblems } from './type-scale.mjs';
import { brokenReferenceLinks, brokenRepositoryLinks } from './reference-links.mjs';
import { vocabularyProblems } from './vocabulary.mjs';
import { strayFiles } from '../skills/explore/scripts/package-files.mjs';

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
// Files reformatted one at a time (#171) keep every line within 300 characters, so code never packs back onto multi-KB
// lines. A line holding a data URL or an SVG is exempt. Add a file here in the pull request that reformats it.
const readableFiles = [
  ...['store.mjs', 'map-rules.mjs', 'investigation.mjs', 'core-actions.mjs', 'transfer.mjs', 'view-files.mjs', 'startup.mjs', 'settings.mjs',
    'context.mjs', 'cli.mjs', 'cli-help.mjs', 'doctor.mjs', 'install.mjs', 'package-files.mjs', 'listeners.mjs',
    'branch-restore.mjs', 'brief.mjs', 'challenge.mjs', 'handoff.mjs', 'hypotheses.mjs', 'map-jobs.mjs', 'map-validation.mjs', 'project-brief.mjs', 'question-actions.mjs', 'relevance.mjs', 'result-checks.mjs', 'server.mjs', 'views.mjs'].map(name => `skills/explore/scripts/${name}`),
  ...['workspace-view.js', 'text.js', 'addresses.js', 'versions-view.js', 'git-status.js', 'topic-profiles.js', 'jobs.js', 'review-items.js', 'starter-ideas.js',
    'app.js', 'app-state.js', 'detail-view.js', 'detail-panel.js', 'sync.js', 'routing.js', 'selection.js', 'canvas-view.js', 'canvas-camera.js', 'canvas-pointer.js',
    'agent-dialog.js', 'alternatives.js', 'answer-review.js', 'branch-restore.js', 'brief-dialog.js', 'change-answer.js', 'claims.js', 'discussions.js', 'done-when.js', 'export-formats.js', 'glossary-dialog.js', 'handoff.js', 'history-panel.js', 'home.js', 'import-dialog.js', 'merge-dialog.js', 'outline.js', 'project-brief-dialog.js', 'project-brief.js', 'question-clicks.js', 'rail.js', 'since-visit.js', 'usage-dialog.js',
    'overview-panel.js', 'node-finder.js', 'item-menus.js', 'create-map.js', 'toast.js', 'app.css', 'viewer.css', 'index.html']
    .map(name => `skills/explore/assets/${name}`),
];
const longLines = [];
for (const file of readableFiles) {
  (await readFile(path.join(root, file), 'utf8')).split('\n').forEach((line, i) => { if (line.length > 300 && !/data:[a-z]+\/|<svg/.test(line)) longLines.push(`${file}:${i + 1}`); });
}
if (longLines.length) throw new Error(`Lines over 300 characters (#171): ${longLines.join(', ')}`);
// Only package files sit in the skill (#174): an install copies only those, so anything else would be left behind unseen.
const strays = await strayFiles(path.join(root, 'skills/explore'));
if (strays.length) throw new Error(`Files in skills/explore/ that are not package files (add them to scripts/package-files.mjs or move them out): ${strays.join(', ')}`);
const versionErrors = versionProblems({ packageJson: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')), versionJson: await readVersionFile(path.join(root, 'skills/explore')) });
if (versionErrors.length) throw new Error(versionErrors.join(' '));
const typeErrors = typeScaleProblems(await readFile(path.join(root, 'skills/explore/assets/app.css'), 'utf8'));
if (typeErrors.length) throw new Error(`app.css type scale (rem, 12 px or larger): ${typeErrors.join('; ')}`);
// The words CONTEXT.md retired stay out of the page and its modules (UX-25).
const retired = await vocabularyProblems(path.join(root, 'skills/explore/assets'));
if (retired.length) throw new Error(`Retired words in what the app shows (see CONTEXT.md): ${retired.join('; ')}`);
console.log(`JavaScript syntax and imports, skill metadata (${FRONTMATTER_RULES}), package files and version, line lengths in the reformatted files, the app's type scale, reference links in SKILL.md and references/, links in every other Markdown file, and the app's vocabulary passed.`);
