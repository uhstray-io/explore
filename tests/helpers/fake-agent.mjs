// A stand-in for a host's headless agent, started by the runner (#358) as `node fake-agent.mjs MODE MARKERS {prompt}`.
// It reads the workspace and map from the runner's fixed prompt, records that it started in MARKERS, then:
//   work   claims the map's job with the CLI's next, delivers a fixed result with result, prints the agent token split
//          across two writes (runner.log must never keep it), and exits 0;
//   release claims the map's job, gives it back with release, and exits 0: two saves, but no progress;
//   sleep  waits until it is stopped;
//   fail   exits with code 3.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [mode, markers, prompt] = process.argv.slice(2);
const found = prompt.match(/ with --workspace (.+) to work the queued jobs on map (map-[a-z0-9-]+) with next \(--map \2 --worker (\S+)\)/);
if (!found) { console.error(`Unexpected prompt: ${prompt}`); process.exit(2); }
const [, workspace, mapId, worker] = found;
await mkdir(markers, { recursive: true });
await writeFile(path.join(markers, `${mapId}.started`), JSON.stringify({ cwd: process.cwd(), prompt }));
if (mode === 'fail') process.exit(3);
if (mode === 'sleep') { setInterval(() => {}, 1000); }
else {
  const cli = fileURLToPath(new URL('../../skills/explore/scripts/cli.mjs', import.meta.url));
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, [cli, ...args, '--workspace', workspace])).stdout);
  const job = await run('next', '--map', mapId, '--worker', worker, '--wait', '5');
  if (mode === 'release') { await run('release', '--job', job.jobId); process.exit(0); }
  const result = path.join(markers, `${mapId}.result.json`);
  await writeFile(result, JSON.stringify({ summary: 'Explored by the runner.', body: 'The fake agent delivered this.' }));
  await run('result', '--job', job.jobId, '--file', result);
  const { token } = JSON.parse(await readFile(path.join(workspace, '.explore/connection.json'), 'utf8'));
  process.stdout.write(`token ${token.slice(0, 20)}`); await new Promise(resolve => setTimeout(resolve, 50)); process.stdout.write(`${token.slice(20)} end\n`);
  console.error(`stderr ${token}`);
}
