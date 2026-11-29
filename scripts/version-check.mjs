import { spawnSync } from 'node:child_process';
import { isVersion, compareVersions } from '../skills/explore/scripts/package-version.mjs';

// The paths a branch changed since `base` (its merge base with HEAD), in the repository at `cwd`. Renames are listed as
// a deletion and an addition, so a file moved out of skills/explore/ still counts as a change to the package; with
// rename detection Git would list only the new path. Returns { files } or { error }.
export function changedFiles(base, cwd) {
  const result = spawnSync('git', ['diff', '--name-only', '--no-renames', `${base}...HEAD`], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) return { error: result.stderr.trim() };
  return { files: result.stdout.split(/\r?\n/).filter(Boolean) };
}

// The skill package and the repository release together: version.json must match the root package.json.
export function versionProblems({ packageJson, versionJson }) {
  if (!versionJson || typeof versionJson !== 'object') return ['skills/explore/version.json is missing or not valid JSON.'];
  const problems = [];
  if (versionJson.name !== 'explore') problems.push('skills/explore/version.json name must be "explore".');
  if (!isVersion(versionJson.version)) problems.push('skills/explore/version.json version must look like 1.2.3.');
  else if (versionJson.version !== packageJson?.version) problems.push(`skills/explore/version.json version ${versionJson.version} differs from package.json version ${packageJson?.version}. Bump both together.`);
  return problems;
}

// A pull request that changes the skill package raises its version (#329): an installed copy and doctor tell versions
// apart only by this number. `changedFiles` are repository paths with forward slashes; `baseVersion` is the base's
// version.json version (null when the base has none) and `headVersion` the pull request's.
export function versionBumpProblems({ changedFiles, baseVersion, headVersion }) {
  const changed = changedFiles.filter(file => file.startsWith('skills/explore/'));
  if (!changed.length) return [];
  if (!isVersion(headVersion)) return ['skills/explore/version.json version must look like 1.2.3.'];
  if (compareVersions(headVersion, isVersion(baseVersion) ? baseVersion : null) > 0) return [];
  const shown = changed.slice(0, 5).join(', ') + (changed.length > 5 ? ` and ${changed.length - 5} more` : '');
  return [`This change touches the skill package (${shown}) but keeps version ${headVersion}. Raise the version in package.json and skills/explore/version.json above ${baseVersion}: patch for fixes, minor for a feature or an agent protocol change, major for a map format change.`];
}
