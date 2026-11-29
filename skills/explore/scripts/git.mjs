// @ts-nocheck
import { execFile } from 'node:child_process';

// Read-only Git. Every Git command Explore runs goes through `git()`: literal arguments and no shell, no
// optional locks (so the index is never rewritten), fsmonitor, pager and hooks off, a timeout and an output cap,
// messages in English, and none of the inherited variables that point Git at another repository, index or
// object store (what `git rev-parse --local-env-vars` lists, plus inline config), at other config files, or at
// programs to run (pager, diff, credential prompt, SSH, exec path, templates). The user's own config files, at
// Git's default locations, still apply.
// Explore never stages, commits, fetches or changes refs: GIT_NO_LAZY_FETCH stops a partial clone fetching a
// missing object over the network (older Git ignores it).
const maxOutput = 64 * 1024;
const strippedVariables = new Set(['GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_OBJECT_DIRECTORY', 'GIT_DIR', 'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE', 'GIT_GRAFT_FILE', 'GIT_INDEX_FILE', 'GIT_NO_REPLACE_OBJECTS', 'GIT_REPLACE_REF_BASE', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_COMMON_DIR',
  'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_EXEC_PATH', 'GIT_EXTERNAL_DIFF', 'GIT_PAGER', 'GIT_ASKPASS', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_TEMPLATE_DIR']);
// Whether an inherited variable may pass to Git: not one of those, and not an inline-config pair (GIT_CONFIG_KEY_n, GIT_CONFIG_VALUE_n).
const inheritable = name => !strippedVariables.has(name.toUpperCase()) && !/^GIT_CONFIG_(KEY|VALUE)_\d+$/i.test(name);
// Options before every command. `/dev/null` is not a directory, so Git finds no hook in it on any platform.
const fixedOptions = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '-c', 'core.hooksPath=/dev/null'];
// The environment every Git command runs with: the inheritable part of `inherited`, plus the fixed settings.
export const gitEnvironment = (inherited = process.env) => ({ ...Object.fromEntries(Object.entries(inherited).filter(([name]) => inheritable(name))), LC_ALL: 'C', LANGUAGE: 'C', GIT_NO_LAZY_FETCH: '1' });

// Resolves, and never rejects, with one of:
//   { outcome: 'ok', stdout }            Git succeeded. stdout is text, or a Buffer with encoding: 'buffer'.
//   { outcome: 'exit', code, stderr }    Git ran and exited with an error. stderr is for the caller's own
//                                        decisions and is never shown or returned to a client.
//   { outcome: 'missing' }               Git is not installed. `cwd` must exist; every caller checks it.
//   { outcome: 'failed' }                A timeout, the output cap, or any other failure to run.
export function git(args, { cwd, input, binary = 'git', timeout = 5000, maxBuffer = maxOutput, encoding = 'utf8' } = {}) {
  return new Promise(resolve => {
    const child = execFile(binary, [...fixedOptions, ...args], { cwd, env: gitEnvironment(), timeout, maxBuffer, encoding, windowsHide: true },
      (error, stdout, stderr) => resolve(!error ? { outcome: 'ok', stdout }
        : error.code === 'ENOENT' ? { outcome: 'missing' }
        : typeof error.code === 'number' && !error.killed ? { outcome: 'exit', code: error.code, stderr: String(stderr) }
        : { outcome: 'failed' }));
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); } // Git may exit before reading it all.
  });
}

// Whether Git already has these bytes as the `map.json` in `folder`: as they are, or with CRLF line endings made
// LF, so a Windows checkout's CRLF copy of committed work counts as already in Git. Hashing ignores attributes
// (`--no-filters`), so no filter driver a cloned `.gitattributes` names ever runs. Git's own line-ending
// conversion on the way in only turns CRLF into LF, and in JSON a CR is only ever whitespace, so either match
// is the same map.
export async function hasContent(folder, bytes) {
  const candidates = [bytes];
  if (bytes.includes('\r\n')) candidates.push(Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1'));
  for (const candidate of candidates) {
    const hashing = await git(['hash-object', '--no-filters', '--stdin'], { cwd: folder, input: candidate });
    if (hashing.outcome === 'ok' && (await git(['cat-file', '-e', hashing.stdout.trim()], { cwd: folder })).outcome === 'ok') return true;
  }
  return false;
}

// Parses `git status --porcelain=v2 --branch -z` output for one path. `file` is that path's state, or null
// when Git lists nothing for it. `where` is { branch } or { detached: true }, plus `upstream` when one is set:
// { ahead, behind }, or { gone: true } when its branch no longer exists (Git then omits `branch.ab`).
export function parseStatus(stdout) {
  const where = {}, fields = stdout.split('\0');
  let entry = null;
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.startsWith('# branch.head ')) { const head = field.slice(14); if (head === '(detached)') where.detached = true; else where.branch = head; }
    else if (field.startsWith('# branch.upstream ')) where.upstream = { gone: true }; // Until branch.ab gives the distance.
    else if (field.startsWith('# branch.ab ')) {
      const [ahead, behind] = field.slice(12).split(' ').map(part => Math.abs(Number(part)));
      if (where.upstream && Number.isSafeInteger(ahead) && Number.isSafeInteger(behind)) where.upstream = { ahead, behind };
    }
    else if (/^[12u?!] /.test(field)) { entry = field; if (field.startsWith('2 ')) i++; } // A rename carries its old path next.
  }
  return { file: entry && fileState(entry), where };
}
function fileState(entry) {
  if (entry.startsWith('u ')) return { state: 'conflict' };
  if (entry.startsWith('? ')) return { state: 'not-committed', untracked: true };
  if (entry.startsWith('! ')) return { state: 'ignored' };
  const [staged, unstaged] = entry.split(' ')[1];
  return { state: 'not-committed', staged: staged !== '.', unstaged: unstaged !== '.' };
}

// Where the map.json in `folder` stands in Git, as plain facts only: never paths or Git's own output.
// `folder` must exist. Ahead and behind compare local refs; Explore does not fetch, so the remote may be newer.
export async function mapGitStatus(folder, { binary, timeout } = {}) {
  const status = await git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignored=matching', '--', 'map.json'], { cwd: folder, binary, timeout });
  if (status.outcome === 'exit' && /not a git repository/i.test(status.stderr)) return { state: 'no-repository' };
  if (status.outcome !== 'ok') return { state: 'unknown' };
  const { file, where } = parseStatus(status.stdout);
  if (file) return { ...file, ...where };
  const tracked = await git(['ls-files', '--error-unmatch', '--', 'map.json'], { cwd: folder, binary, timeout });
  return tracked.outcome === 'ok' ? { state: 'committed', ...where } : { state: 'unknown' };
}
