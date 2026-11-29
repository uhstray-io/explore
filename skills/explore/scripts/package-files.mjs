// @ts-check
// The files a copy of the skill holds (#174). The doctor reports any that are missing, the install copies only these,
// and the repository check refuses any other file under skills/explore/, so nothing stray ships. The browser files are
// the ones the page loads (#224), found from the copy's own page and imports; the rest are listed here by hand.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servedAssets } from './asset-graph.mjs';

const thisPackage = fileURLToPath(new URL('../', import.meta.url));

const scripts = [
  'server.mjs', 'asset-graph.mjs', 'package-files.mjs', 'store.mjs', 'views.mjs', 'job-types.mjs', 'contributor.mjs', 'files.mjs',
  'versions.mjs', 'options.mjs', 'map-jobs.mjs', 'question-actions.mjs', 'restart.mjs', 'map-validation.mjs', 'validate.mjs',
  'package-version.mjs', 'install.mjs', 'server-lock.mjs', 'support-report.mjs', 'git.mjs', 'library.mjs', 'search.mjs', 'links.mjs',
  'reuse.mjs', 'listeners.mjs', 'neighbourhood.mjs', 'fields.mjs', 'result-checks.mjs', 'job-claims.mjs', 'runner.mjs', 'transfer.mjs', 'context.mjs',
  'brief.mjs', 'cli.mjs', 'doctor.mjs', 'branch-restore.mjs', 'viewer.mjs', 'stats.mjs', 'done-when.mjs', 'glossary.mjs', 'folds.mjs',
  'workspace-files.mjs', 'directions.mjs', 'relevance.mjs', 'completion.mjs', 'reconsider.mjs', 'hypotheses.mjs', 'assumptions.mjs',
  'limitations.mjs', 'claims.mjs', 'pinned-answers.mjs', 'guidance.mjs', 'challenge.mjs', 'record-drafts.mjs', 'handoff.mjs',
  'discussions.mjs', 'people.mjs', 'project-brief.mjs', 'alternatives.mjs', 'merge.mjs', 'merge-sources.mjs', 'merge-flow.mjs',
  'packet-trust.mjs', 'queued-ledger.mjs', 'browser-access.mjs', 'retired-work.mjs', 'thoughts.mjs', 'stop-hook.mjs', 'problem.mjs',
  'map-blocks.mjs', 'result-format.mjs', 'cli-help.mjs', 'map-rules.mjs', 'investigation.mjs', 'core-actions.mjs', 'view-files.mjs',
  'startup.mjs', 'settings.mjs',
];
const references = [
  'bridge.md', 'exploration.md', 'format.md', 'job-types.md', 'investigation.md', 'actions.md', 'reading.md',
  'topics/general.md', 'topics/software-versions.md', 'topics/products-services.md', 'topics/concepts-tradeoffs.md',
];

// Relative paths with forward slashes, for the copy at `skillDirectory`.
export function packageFiles(skillDirectory = thisPackage) {
  return [
    'SKILL.md', 'LICENSE', 'package.json', 'version.json',
    ...scripts.map(name => `scripts/${name}`),
    ...references.map(name => `references/${name}`),
    ...servedAssets(path.join(skillDirectory, 'assets')).map(file => `assets/${file}`),
    // Read or imported only by scripts: the exported viewer's template and styles, and the runtime folder names.
    'assets/viewer-page.js', 'assets/viewer.css', 'assets/runtime-folders.js',
  ];
}

// Every file under `skillDirectory` that is not a package file, sorted. A link or other special entry counts as stray.
export async function strayFiles(skillDirectory = thisPackage) {
  const listed = new Set(packageFiles(skillDirectory));
  const entries = await readdir(skillDirectory, { recursive: true, withFileTypes: true });
  return entries.filter(entry => !entry.isDirectory())
    .map(entry => path.relative(skillDirectory, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/'))
    .filter(file => !listed.has(file)).sort();
}
