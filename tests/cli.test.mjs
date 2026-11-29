import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { createRegistry } from '../skills/explore/scripts/job-types.mjs';
import { testDirectory } from './helpers/temp.mjs';

const exec = promisify(execFile);
const skill = path.resolve('skills/explore');
// A confirmed result deletes its claim file (AGENT-34); a reply lost on the way is retried with the claim kept, which
// this puts back to stand in for that.
const keepClaim = async (workspace, jobId) => { const file = path.join(workspace, '.explore/claims', `${jobId}.json`), text = await readFile(file, 'utf8'); return () => writeFile(file, text); };
test('changes is no longer a command or a route; the committed Markdown views are diffed instead (#373)', async () => {
  const workspace = await testDirectory('cli-changes-');
  const failed = await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), 'changes', '--map', 'map-00000001', '--workspace', workspace]).then(() => null, error => error);
  assert.ok(failed, 'it exits non-zero'); assert.match(failed.stderr, /Commands:/, 'with the usage');
  assert.doesNotMatch(failed.stderr, /\bchanges --map\b/, 'which no longer lists it');
  const app = await startServer({ workspace, port: 0 });
  try {
    const map = await app.store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
    const response = await fetch(`${app.address}/api/maps/${map.id}/changes?since=HEAD`, { headers: { Authorization: `Bearer ${app.token}` } });
    assert.equal(response.status, 404); await response.body?.cancel();
    const page = await (await fetch(app.address + '/')).text();
    assert.match(page, /id="tools-dialog"/); assert.doesNotMatch(page, /changes-dialog|Changes since/);
    assert.equal((await fetch(app.address + '/changes-dialog.js')).status, 404, 'the dialog script is no longer served');
  } finally { await app.close(); }
  assert.match(await readFile(path.resolve('README.md'), 'utf8'), /git diff <commit> -- ideas\/<map-id>\/README\.md ideas\/<map-id>\/nodes/);
});
test('the public CLI claims work, delivers results, and gives compact idle output', async () => {
  const workspace = await testDirectory('cli-');
  const app = await startServer({ workspace, port: 0 });
  const cli = async args => JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace])).stdout);
  try {
    const idea = path.join(workspace, 'idea.json'); await writeFile(idea, JSON.stringify({ title: 'CLI flow', idea: 'Investigate shared notes.' }));
    const created = await cli(['create', '--file', idea]);
    const job = await cli(['next', '--worker', 'test']);
    assert.equal(job.mapId, created.mapId); assert.equal(job.claimKey, undefined); assert.equal(job.jobType, 'investigate');
    const resultFile = path.join(workspace, 'result.json'); await writeFile(resultFile, JSON.stringify({ summary: 'Scope clarified.', body: 'Shared notes need explicit ownership.' }));
    const lostReply = await keepClaim(workspace, job.jobId);
    const saved = await cli(['result', '--job', job.jobId, '--file', resultFile]); assert.equal(saved.saved, true); assert.deepEqual(saved.warnings, []);
    assert.equal(saved.repeat, undefined);
    await assert.rejects(access(path.join(workspace, '.explore/claims', `${job.jobId}.json`)), 'a confirmed result deletes its claim file (AGENT-34)');
    await assert.rejects(cli(['result', '--job', job.jobId, '--file', resultFile]), error => JSON.parse(error.stderr).code === 'claim-missing' && /already delivered/.test(error.stderr));
    await lostReply();
    // The same result again is an idempotent retry; a different one is refused and exits 1 (AGENT-3).
    await writeFile(resultFile, JSON.stringify({ body: 'Shared notes need explicit ownership.', summary: 'Scope clarified.' }));
    const retried = await cli(['result', '--job', job.jobId, '--file', resultFile]);
    assert.equal(retried.saved, true); assert.equal(retried.repeat, true); assert.equal(retried.revision, saved.revision);
    await lostReply();
    await writeFile(resultFile, JSON.stringify({ summary: 'Revised.', body: 'Different findings.', questions: ['A new question?'] }));
    await assert.rejects(cli(['result', '--job', job.jobId, '--file', resultFile]), error => error.code === 1 && error.stdout === ''
      && /different result/.test(error.stderr)); // The full sentence is asserted in claim-hashes.test.mjs.
    const idle = await cli(['next', '--wait', '0']); assert.equal(idle.idle, true); assert.ok(JSON.stringify(idle).length < 200);
    assert.match(idle.message, /^No work is waiting\./, 'true of map jobs too, not only branches');
    const read = await cli(['read', '--map', created.mapId]); assert.equal(read.nodes[0].summary, 'Scope clarified.');
    const excerpt = await cli(['read', '--map', created.mapId, '--node', created.rootId, '--section', 'findings']);
    assert.match(excerpt.excerpt, /explicit ownership/); assert.equal(excerpt.nextOffset, null);
    const actionFile = path.join(workspace, 'action.json');
    await writeFile(actionFile, JSON.stringify({ expectedRevision: read.revision, nodeId: created.rootId, type: 'activate' }));
    await assert.rejects(cli(['act', '--map', created.mapId, '--file', actionFile]), error => JSON.parse(error.stderr).code === 'user-only-action');
    await writeFile(actionFile, JSON.stringify({ expectedRevision: read.revision, nodeId: created.rootId, type: 'fork-revision', body: 'New scope to investigate separately.' }));
    await cli(['act', '--map', created.mapId, '--file', actionFile]);
    await writeFile(actionFile, JSON.stringify({ expectedRevision: read.revision + 1, nodeId: 'node-00000000', type: 'position', x: 1, y: 2 }));
    await assert.rejects(cli(['act', '--map', created.mapId, '--file', actionFile]), /Node not found/);
    const branches = await cli(['read', '--map', created.mapId]);
    assert.equal(branches.nodes[0].summary, 'Scope clarified.'); assert.equal(branches.nodes[1].status, 'suggested');
    const usage = await cli(['usage', '--map', created.mapId]);
    const records = (await readFile(path.join(workspace, '.explore/context-usage.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse).filter(e => e.mapId === created.mapId && !e.failed);
    assert.equal(usage.characters, records.reduce((n,e) => n + e.characters, 0));
    assert.equal(usage.commands, records.length); assert.equal(usage.byCommand.read.calls, 3);
    assert.ok(records.every(e => !('claimKey' in e) && !('excerpt' in e)));
    // The refused deliveries, activation and move above are logged with a code and no text, and counted apart from output
    // (AGENT-33); the move's reply has no code, so it is logged by its HTTP status.
    const all = await cli(['usage']), lines = (await readFile(path.join(workspace, '.explore/context-usage.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines.filter(e => e.failed).map(({ command, failed, code, mapId }) => ({ command, failed, code, mapId })),
      [{ command: 'result', failed: true, code: 'claim-missing', mapId: null }, { command: 'result', failed: true, code: 'already-completed', mapId: null },
        { command: 'act', failed: true, code: 'user-only-action', mapId: created.mapId }, { command: 'act', failed: true, code: 'http-404', mapId: created.mapId }]);
    assert.ok(lines.filter(e => e.failed).every(e => !('characters' in e) && Object.keys(e).length === 5));
    assert.equal(all.failures, 4); assert.deepEqual(all.byCommand.result.failures, { 'already-completed': 1, 'claim-missing': 1 }); assert.equal(all.byCommand.result.calls, 2, 'the two that succeeded');
    assert.equal((await cli(['usage', '--map', created.mapId])).failures, 2);
    assert.equal(all.commands, lines.filter(e => !e.failed).length);
  } finally { await app.close(); }
});

test('CLI errors are one JSON object on stderr with the code, status and a recovery step; usage errors exit 2 (AGENT-5)', async () => {
  const workspace = await testDirectory('cli-errors-');
  const app = await startServer({ workspace, port: 0 });
  const run = args => exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace]);
  const failed = async args => { const error = await run(args).then(() => null, e => e); assert.ok(error, `${args[0]} fails`); return { exit: error.code, stdout: error.stdout, reply: JSON.parse(error.stderr) }; };
  try {
    const map = await app.store.create({ title: 'Errors', idea: 'Readable failures.' });
    const action = path.join(workspace, 'action.json');
    await writeFile(action, JSON.stringify({ expectedRevision: map.revision - 1, nodeId: map.rootId, type: 'suggest', title: 'Old view', body: 'From a stale read.' }));
    const stale = await failed(['act', '--map', map.id, '--file', action]);
    assert.equal(stale.exit, 1); assert.equal(stale.stdout, '');
    assert.equal(stale.reply.code, 'revision-conflict'); assert.equal(stale.reply.status, 409); assert.match(stale.reply.next, /read --map/);
    const missing = await failed(['act', '--map', map.id]);
    assert.equal(missing.exit, 2); assert.equal(missing.reply.code, 'usage'); assert.match(missing.reply.error, /--file is required/);
    const broken = path.join(workspace, 'broken.json'); await writeFile(broken, '{ nope');
    const malformed = await failed(['act', '--map', map.id, '--file', broken]);
    assert.equal(malformed.exit, 1); assert.equal(malformed.reply.code, 'invalid-json');
    assert.ok(malformed.reply.error.includes(broken)); assert.ok(malformed.reply.next.includes(broken));
    const absent = await failed(['act', '--map', map.id, '--file', path.join(workspace, 'absent.json')]);
    assert.equal(absent.reply.code, 'file-unreadable'); assert.match(absent.reply.error, /absent\.json: no such file/);
    for (const { reply } of [stale, missing, malformed, absent]) assert.ok(!JSON.stringify(reply).includes(app.token));
    // A job never claimed here (AGENT-7): its own code and no path inside .explore/.
    for (const args of [['result', '--job', 'job-deadbeef', '--file', action], ['fail', '--job', 'job-deadbeef', '--reason', 'Stopped.']]) {
      const unclaimed = await failed(args);
      assert.equal(unclaimed.reply.code, 'claim-missing'); assert.match(unclaimed.reply.error, /No claim for job-deadbeef in this workspace/);
      assert.match(unclaimed.reply.next, /--workspace you claimed it with/); assert.ok(!JSON.stringify(unclaimed.reply).includes('.explore'));
    }
  } finally { await app.close(); }
});

test('next waits 25 seconds by default, refuses a --wait it cannot use, and times out at the wait plus 10 seconds (AGENT-12, AGENT-6)', async () => {
  const workspace = await testDirectory('cli-wait-');
  // A server that accepts the poll and never answers.
  const held = [];
  const server = http.createServer((req, res) => { held.push(res); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const token = 'f'.repeat(64), address = `http://127.0.0.1:${server.address().port}`;
  await mkdir(path.join(workspace, '.explore'), { recursive: true });
  await writeFile(path.join(workspace, '.explore/connection.json'), JSON.stringify({ address, token, workspace }), { mode: 0o600 });
  const run = args => exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace]).then(() => null, error => error);
  try {
    for (const wait of ['abc', '301', '-1', '2.5']) {
      const refused = await run(['next', '--wait', wait]);
      assert.equal(refused?.code, 2, `--wait ${wait}`); assert.equal(JSON.parse(refused.stderr).code, 'usage');
    }
    assert.equal(held.length, 0, 'a refused --wait sends nothing');
    const started = Date.now();
    const timedOut = await run(['next', '--wait', '0']);
    const reply = JSON.parse(timedOut.stderr);
    assert.equal(timedOut.code, 1); assert.equal(reply.code, 'server-unreachable'); assert.match(reply.error, /timed out/);
    assert.ok(Date.now() - started >= 9500, 'the CLI waited the wait plus 10 seconds');
    assert.match(new URL(held[0].req.url, address).search, /wait=0/);
    assert.ok(!timedOut.stderr.includes(token));
    // Without --wait, the CLI asks the server to wait 25 seconds.
    const waiting = exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), 'next', '--workspace', workspace]);
    while (held.length < 2) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(new URL(held[1].req.url, address).searchParams.get('wait'), '25');
    held[1].writeHead(200, { 'Content-Type': 'application/json' }); held[1].end(JSON.stringify({ idle: true, waitedSeconds: 25 }));
    assert.equal(JSON.parse((await waiting).stdout).waitedSeconds, 25);
  } finally { for (const res of held) res.destroy(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('each command accepts only its own options: a typo or an unknown command is a short usage error (AGENT-27)', async () => {
  const workspace = await testDirectory('cli-options-');
  const cliPath = path.join(skill, 'scripts/cli.mjs');
  const run = args => exec(process.execPath, [cliPath, ...args, '--workspace', workspace], { cwd: workspace }).then(({ stdout }) => ({ code: 0, stdout }), error => ({ code: error.code, stderr: error.stderr }));
  const typo = await run(['next', '--wiat', '1']);
  assert.equal(typo.code, 2); assert.equal(JSON.parse(typo.stderr).error, 'Unknown option --wiat for next. Did you mean --wait?');
  const mapp = await run(['read', '--mapp', 'map-00000001']);
  assert.equal(mapp.code, 2); assert.match(JSON.parse(mapp.stderr).error, /Unknown option --mapp for read\. Did you mean --map\?/);
  assert.equal((await run(['next', '25'])).code, 2, 'a stray argument is refused too');
  const unknown = await run(['frobnicate']);
  const message = JSON.parse(unknown.stderr).error;
  assert.equal(unknown.code, 2); assert.ok(message.length <= 300, message); assert.match(message, /^Unknown command frobnicate\. Commands: doctor, .*stop.*; run help for details\.$/);
  // Every option help lists for a command is accepted by that command. Nothing here has a server, so each call
  // fails later (or succeeds, for the commands that need none), but never on its arguments.
  const help = (await run(['help'])).stdout.split('\n');
  // A command line is two spaces, the command and its syntax, then two or more spaces before any description; an
  // indented line that starts with an option continues the one above.
  const lines = []; let current = null;
  for (const line of help) {
    const start = line.match(/^ {2}([a-z]+)(?: (export|import)\b)?(.*)$/);
    if (start) { current = { command: start[1], sub: start[2], text: start[3].split(/ {2,}/)[0] }; lines.push(current); }
    else if (current && /^ {3,}\[?--/.test(line)) current.text += ` ${line.trim().split(/ {2,}/)[0]}`;
    else if (!/^ {3}/.test(line)) current = null;
  }
  assert.ok(lines.length >= 20, `help lists the commands (${lines.length})`);
  for (const { command, sub, text } of lines) {
    const tokens = text.replace(/[[\]]/g, ' ').split(/\s+/).filter(token => token && token !== '|');
    const flags = tokens.flatMap((token, i) => !token.startsWith('--') ? [] : tokens[i + 1] && !tokens[i + 1].startsWith('--') ? [token, tokens[i + 1]] : [token]);
    const reply = await run([command, ...(sub ? [sub] : []), ...flags]);
    assert.doesNotMatch(reply.stderr ?? '', /Unknown option|Unexpected argument|Unknown command/, `${command} ${flags.join(' ')}`);
  }
  // And the other way: every option the table accepts is listed in help for that command, so the two cannot drift.
  const source = await readFile(cliPath, 'utf8');
  const table = Function(`return ${source.match(/const commandOptions = (\{[\s\S]*?\});/)[1]}`)();
  const listed = {};
  for (const { command, text } of lines) for (const [, name] of text.matchAll(/--([a-z-]+)/g)) (listed[command] ??= new Set()).add(name);
  for (const [command, options] of Object.entries(table)) {
    if (command === 'help') continue;
    assert.deepEqual([...(listed[command] ?? [])].sort(), [...options].sort(), `help and the option table agree for ${command}`);
  }
});

test('the CLI reads --name=value, -h, --file - and a file with a byte order mark, and usage skips a damaged log line (#168)', async () => {
  const workspace = await testDirectory('cli-input-');
  const cliPath = path.join(skill, 'scripts/cli.mjs');
  const piped = (args, input) => new Promise(resolve => {
    const child = execFile(process.execPath, [cliPath, ...args], { cwd: workspace }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
    child.stdin.end(input ?? '');
  });
  // With no server, create runs directly (AGENT-14): enough to prove each input form is read.
  const viaStdin = await piped(['create', '--file', '-', `--workspace=${workspace}`], JSON.stringify({ title: 'From stdin', idea: 'Piped in.' }));
  assert.equal(viaStdin.code, 0, viaStdin.stderr); assert.match(JSON.parse(viaStdin.stdout).mapId, /^map-/);
  await writeFile(path.join(workspace, 'bom.json'), '﻿' + JSON.stringify({ title: 'With a BOM', idea: 'Written by PowerShell 5.1.' }));
  const bom = await piped(['create', '--file', 'bom.json', '--workspace', workspace]);
  assert.equal(bom.code, 0, bom.stderr);
  const query = await piped(['maps', '--query=--odd', '--workspace', workspace]);
  assert.equal(query.code, 0, query.stderr); assert.equal(JSON.parse(query.stdout).matching, 0, 'a value starting with -- is taken as written');
  assert.match((await piped(['-h'])).stdout, /^Explore agent bridge/);
  assert.match((await piped(['result', '-h'])).stdout, /^result --job ID/);
  assert.equal((await piped(['next', '--check=1', '--workspace', workspace])).code, 2, 'a switch takes no value');
  await writeFile(path.join(workspace, '.explore', 'context-usage.jsonl'), '{"command":"maps","characters":5,"utf8Bytes":5}\n{"command":"ma\n');
  const usage = JSON.parse((await piped(['usage', '--workspace', workspace])).stdout);
  assert.equal(usage.skippedLines, 1); assert.equal(usage.byCommand.maps.calls, 1);
  assert.match((await exec(process.execPath, [path.join(skill, 'scripts/doctor.mjs'), '--help'])).stdout, /^node doctor\.mjs/);
});
test('the usage log is capped at 5 MiB, keeping one previous file that usage still reads (#168)', async () => {
  const workspace = await testDirectory('cli-usage-cap-'), runtime = path.join(workspace, '.explore');
  const cli = args => exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace]);
  await mkdir(runtime, { recursive: true });
  // One recorded call, then blank padding (skipped as empty) up to the cap.
  const full = `${JSON.stringify({ at: '2026-01-01T00:00:00.000Z', command: 'maps', mapId: null, characters: 5, utf8Bytes: 5 })}\n`.padEnd(5 * 1024 * 1024, ' ');
  await writeFile(path.join(runtime, 'context-usage.jsonl'), full);
  await writeFile(path.join(workspace, 'idea.json'), JSON.stringify({ title: 'Capped log', idea: 'The usage log rotates.' }));
  await cli(['create', '--file', path.join(workspace, 'idea.json')]).catch(error => assert.fail(error.stderr));
  assert.equal(await readFile(path.join(runtime, 'context-usage.previous.jsonl'), 'utf8'), full, 'the full log became the previous file');
  const current = (await readFile(path.join(runtime, 'context-usage.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(current.map(entry => entry.command), ['create'], 'the new log starts with the next command');
  const usage = JSON.parse((await cli(['usage'])).stdout);
  assert.equal(usage.byCommand.maps.calls, 1); assert.equal(usage.byCommand.create.calls, 1); assert.equal(usage.skippedLines, undefined);
});

test('a reply that is not Explore\'s JSON says another program may hold the port (#168)', async () => {
  const workspace = await testDirectory('cli-not-json-');
  const other = http.createServer((req, res) => res.end('<html>not explore</html>'));
  await new Promise(resolve => other.listen(0, '127.0.0.1', resolve));
  try {
    await mkdir(path.join(workspace, '.explore'), { recursive: true });
    await writeFile(path.join(workspace, '.explore', 'connection.json'), JSON.stringify({ address: `http://127.0.0.1:${other.address().port}`, token: 'a'.repeat(64), workspace, pid: process.pid }), { mode: 0o600 });
    const reply = await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), 'maps', '--workspace', workspace]).catch(error => error);
    assert.equal(reply.code, 1); assert.equal(JSON.parse(reply.stderr).code, 'not-explore');
  } finally { other.close(); }
});

test('help COMMAND and COMMAND --help print that command\'s own help (AGENT-35)', async () => {
  const workspace = await testDirectory('cli-help-');
  const run = args => exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace], { cwd: workspace }).then(({ stdout }) => ({ code: 0, stdout }), error => ({ code: error.code, stderr: error.stderr }));
  const { investigationResultFormat } = await import('../skills/explore/scripts/result-format.mjs');
  const { agentActions, builtInActions, defaultRegistry } = await import('../skills/explore/scripts/job-types.mjs');
  const result = await run(['result', '--help']);
  assert.equal(result.code, 0); assert.ok(result.stdout.length < 2000, `${result.stdout.length} characters`);
  for (const [field, rule] of Object.entries(investigationResultFormat)) assert.ok(result.stdout.includes(`${field}: ${rule}`), field);
  assert.equal((await run(['help', 'result'])).stdout, result.stdout, 'help result prints the same');
  const act = (await run(['act', '--help'])).stdout;
  const agent = act.match(/^Agent: (.+)\.$/m)[1].split(', '), userOnly = act.match(/^User-only: (.+)\.$/m)[1].split(', ');
  assert.deepEqual(agent, [...agentActions]);
  // Every action Store.action handles itself, read from its source, so a type missing from builtInActions fails here (#197).
  const store = await readFile(path.join(skill, 'scripts/store.mjs'), 'utf8');
  const actionBody = store.slice(store.indexOf('  actionWithCreated('), store.indexOf('\n  }\n', store.indexOf('  actionWithCreated(')));
  const handled = new Set([...actionBody.matchAll(/case '([a-z-]+)':|input\.type === '([a-z-]+)'/g)].map(match => match[1] ?? match[2]));
  for (const type of ['set-answer-state', 'answer-later', 'run-here']) assert.ok(handled.has(type), `${type} is read from Store.action`);
  assert.deepEqual([...builtInActions].sort(), [...handled].sort(), 'builtInActions is the set Store.action handles');
  assert.deepEqual([...agent, ...userOnly].sort(), [...new Set([...handled, ...Object.keys(defaultRegistry.actions)])].sort(), 'every action, once');
  for (const type of ['set-answer-state', 'answer-later']) assert.ok(userOnly.includes(type), `${type} is listed as user-only`);
  assert.match((await run(['next', '--help'])).stdout, /--wait: whole seconds from 0 to 300, default 25/);
  assert.match((await run(['help'])).stdout, /^Explore agent bridge/, 'help alone keeps the global usage');
  const unknown = await run(['help', 'frobnicate']);
  assert.equal(unknown.code, 2); assert.match(JSON.parse(unknown.stderr).error, /^Unknown command frobnicate\./);
  const { helpCommands } = await import('../skills/explore/scripts/cli-help.mjs');
  const source = await readFile(path.join(skill, 'scripts/cli.mjs'), 'utf8');
  const table = Function(`return ${source.match(/const commandOptions = (\{[\s\S]*?\});/)[1]}`)();
  assert.deepEqual(helpCommands.toSorted(), Object.keys(table).filter(name => name !== 'help').sort(), 'every command has its own help');
});

test('act and result print the IDs of the ideas and questions they created, and a repeated delivery the same ones (AGENT-26)', async () => {
  const workspace = await testDirectory('cli-created-');
  const app = await startServer({ workspace, port: 0 });
  const cli = async args => JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace])).stdout);
  try {
    const map = await app.store.create({ title: 'Created IDs', idea: 'Know what you made.' });
    const job = await cli(['next', '--worker', 'test', '--wait', '0']);
    const file = path.join(workspace, 'result.json');
    await writeFile(file, JSON.stringify({ summary: 'Two paths.', body: 'Findings.', questions: ['Which matters more?'], suggestions: [{ title: 'Paper backup', body: 'Offline copy.' }] }));
    const lostReply = await keepClaim(workspace, job.jobId);
    const saved = await cli(['result', '--job', job.jobId, '--file', file]);
    const after = await app.store.get(map.id), child = after.nodes.find(n => n.title === 'Paper backup');
    assert.deepEqual(saved.created, { nodes: [{ id: child.id, title: 'Paper backup' }], questions: [{ id: after.nodes[0].questions[0].id, nodeId: map.rootId }] });
    await lostReply(); assert.deepEqual((await cli(['result', '--job', job.jobId, '--file', file])).created, saved.created, 'a repeat names the same IDs');
    const action = path.join(workspace, 'action.json');
    await writeFile(action, JSON.stringify({ type: 'suggest', nodeId: map.rootId, title: 'Sync later', body: 'When online.', expectedRevision: after.revision }));
    const acted = await cli(['act', '--map', map.id, '--file', action]);
    const suggested = (await app.store.get(map.id)).nodes.find(n => n.title === 'Sync later');
    assert.deepEqual(acted.created, { nodes: [{ id: suggested.id, title: 'Sync later' }], questions: [] });
  } finally { await app.close(); }
});

test('next --until-work polls silently until work is queued, then prints the packet and saves the claim (AGENT-13, #278)', async () => {
  const workspace = await testDirectory('cli-until-work-');
  const app = await startServer({ workspace, port: 0 });
  try {
    const waiting = exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), 'next', '--until-work', '--wait', '1', '--worker', 'background', '--workspace', workspace]);
    await new Promise(resolve => setTimeout(resolve, 2500)); // At least two idle polls first.
    const map = await app.store.create({ title: 'Queued later', idea: 'Work that arrives while the agent waits.' });
    const { stdout } = await waiting;
    const packet = JSON.parse(stdout);
    assert.equal(packet.mapId, map.id); assert.equal(packet.jobType, 'investigate'); assert.equal(packet.claimKey, undefined);
    const claim = JSON.parse(await readFile(path.join(workspace, '.explore/claims', `${packet.jobId}.json`), 'utf8'));
    assert.equal(claim.jobId, packet.jobId); assert.equal(typeof claim.claimKey, 'string');
    const log = (await readFile(path.join(workspace, '.explore/context-usage.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(log.filter(entry => entry.command === 'next').length, 1, 'one usage line for the final output, not one per poll');
  } finally { await app.close(); }
});

test('next --until-work stops when the window closes or the server stops, and prints a packet exactly as next does (AGENT-13, #278)', async () => {
  const workspace = await testDirectory('cli-until-work-fake-');
  // A server whose replies the test chooses, one per poll.
  let replies = [], polls = 0;
  const server = http.createServer((req, res) => {
    polls++;
    const reply = replies.shift();
    if (reply === 'drop') { req.socket.destroy(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(reply));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = `http://127.0.0.1:${server.address().port}`;
  await mkdir(path.join(workspace, '.explore'), { recursive: true });
  await writeFile(path.join(workspace, '.explore/connection.json'), JSON.stringify({ address, token: 'e'.repeat(64), workspace }), { mode: 0o600 });
  // The fake server answers at once whatever --wait says; 1 is the least --until-work takes.
  const run = (args, node = []) => exec(process.execPath, [...node, path.join(skill, 'scripts/cli.mjs'), ...args, '--wait', '1', '--workspace', workspace]).then(({ stdout }) => ({ code: 0, stdout }), error => error);
  const idle = keepListening => ({ idle: true, message: 'No activated branches.', listen: { windowMinutes: 2, idleSeconds: keepListening ? 30 : 121, keepListening }, waitedSeconds: 0 });
  try {
    replies = [idle(true), idle(true), idle(false)]; polls = 0;
    const closed = await run(['next', '--until-work']);
    assert.equal(closed.code, 0); assert.equal(polls, 3); assert.deepEqual(JSON.parse(closed.stdout), idle(false), 'only the last reply is printed');
    replies = [{ idle: true, message: 'No activated branches.', waitedSeconds: 0 }]; polls = 0; // An older server sends no window: stop, as by hand.
    assert.equal((await run(['next', '--until-work'])).code, 0); assert.equal(polls, 1);
    replies = [idle(true), 'drop']; polls = 0;
    const stopped = await run(['next', '--until-work']);
    assert.equal(stopped.code, 1); assert.equal(JSON.parse(stopped.stderr).code, 'server-unreachable'); assert.equal(stopped.stdout, '');
    const packet = { mapId: 'map-00000001', jobId: 'job-0000beef', claimKey: 'k'.repeat(64), jobType: 'investigate', selected: { id: 'node-00000001', title: 'Same bytes' } };
    replies = [packet]; const plain = await run(['next']);
    replies = [idle(true), packet]; const looped = await run(['next', '--until-work']);
    assert.equal(looped.stdout, plain.stdout, 'the packet is printed byte for byte as next prints it');
    // Under Claude Code's 30-minute background limit: after at most 25 minutes it exits with the idle reply, even
    // while the window is open. A clock that runs 1000 times fast stands in for the 25 minutes.
    const fastClock = `data:text/javascript,${encodeURIComponent('const real = Date.now, start = real(); Date.now = () => start + (real() - start) * 1000;')}`;
    const open = idle(true); open.listen.windowMinutes = 60;
    replies = Array.from({ length: 10000 }, () => open); polls = 0;
    const capped = await run(['next', '--until-work'], ['--import', fastClock]);
    assert.equal(capped.code, 0); assert.deepEqual(JSON.parse(capped.stdout), open, 'it exits with the idle reply, still saying keepListening');
    assert.ok(polls > 1 && polls < 10000, `it polled more than once and then stopped (${polls} polls)`);
  } finally { server.close(); }
});

test('next --until-work refuses --wait 0 against a real server, which would answer at once and be polled without a pause (#449)', async () => {
  const workspace = await testDirectory('cli-until-work-wait-');
  const app = await startServer({ workspace, port: 0 });
  try {
    const map = await app.store.create({ title: 'Queued', idea: 'Work that a refused call must not claim.' });
    const failed = await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), 'next', '--until-work', '--wait', '0', '--workspace', workspace]).then(() => null, error => error);
    assert.ok(failed, 'it exits non-zero'); assert.equal(failed.code, 2, 'a usage error');
    assert.match(failed.stderr, /--until-work needs --wait of at least 1/); assert.equal(failed.stdout, '');
    assert.equal((await app.store.claim('after'))?.mapId, map.id, 'the queued job was not claimed');
  } finally { await app.close(); }
});

test('act sends only the agent actions; a user action exits non-zero and changes nothing (PRODUCT-20, #357)', async () => {
  const workspace = await testDirectory('cli-agent-actions-');
  const app = await startServer({ workspace, port: 0 });
  const run = args => exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace]);
  try {
    const map = await app.store.create({ title: 'Agent actions', idea: 'Only the user accepts.' });
    const job = await app.store.claim('fixture');
    await app.store.complete(map.id, job.jobId, job.claimKey, { summary: 'Done.', body: 'Finished.' });
    const before = await app.store.get(map.id), action = path.join(workspace, 'action.json');
    const user = [{ type: 'accept' }, { type: 'activate' }, { type: 'answer', questionId: 'q', answer: 'Yes.' }, { type: 'link', to: map.rootId, relation: 'related_to' },
      { type: 'restore-version', versionId: 'v' }, { type: 'set-guidance', objective: 'x' }, { type: 'run-here', jobId: 'job-deadbeef' }, { type: 'no-such-action' },
      { type: 'fork-revision', body: 'Changed.', start: true }, { type: 'fork-revision', body: 'Changed.', resolveReview: true }];
    for (const input of user) {
      await writeFile(action, JSON.stringify({ ...input, nodeId: map.rootId, expectedRevision: before.revision }));
      const error = await run(['act', '--map', map.id, '--file', action]).then(() => null, e => e);
      assert.ok(error, `${input.type} is refused`); assert.equal(error.code, 1); assert.equal(error.stdout, '');
      const reply = JSON.parse(error.stderr);
      assert.equal(reply.code, 'user-only-action'); assert.equal(reply.status, null, 'nothing reached the server');
      assert.equal(reply.error, "This action is the user's; ask them to do it in Explore in the browser.");
    }
    assert.equal((await app.store.get(map.id)).revision, before.revision, 'nothing changed');
    await writeFile(action, JSON.stringify({ type: 'suggest', nodeId: map.rootId, title: 'Paper copy', body: 'For offline days.', expectedRevision: before.revision }));
    assert.equal(JSON.parse((await run(['act', '--map', map.id, '--file', action])).stdout).saved, true, 'suggest needs no flag');
    const after = await app.store.get(map.id);
    await writeFile(action, JSON.stringify({ type: 'fork-revision', nodeId: map.rootId, body: 'A changed premise.', start: false, expectedRevision: after.revision }));
    await run(['act', '--map', map.id, '--file', action]);
    assert.equal((await app.store.get(map.id)).nodes.find(n => n.revises === map.rootId).status, 'suggested', 'the agent forks; the user starts it');
  } finally { await app.close(); }
});

test('stop shuts the server down cleanly and removes its connection and lock; only the agent token can ask (AGENT-19)', async () => {
  const workspace = await testDirectory('cli-stop-');
  let stopped = 0;
  const app = await startServer({ workspace, port: 0, onStopped: () => { stopped++; } });
  const exists = file => access(path.join(workspace, '.explore', file)).then(() => true, () => false);
  try {
    for (const headers of [{}, { Authorization: `Bearer ${'0'.repeat(64)}` }]) {
      const refused = await fetch(`${app.address}/api/shutdown`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(refused.status, 401); await refused.body?.cancel();
    }
    const code = new URL(app.link).hash.slice(3);
    const { token: browserToken } = await (await fetch(`${app.address}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).json();
    const browser = await fetch(`${app.address}/api/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${browserToken}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(browser.status, 403, 'the browser cannot stop the server'); await browser.body?.cancel();
    assert.equal((await fetch(`${app.address}/api/maps`, { headers: { Authorization: `Bearer ${app.token}` } })).status, 200, 'still running');
    assert.ok(await exists('connection.json'));
    const reply = JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), 'stop', '--workspace', workspace])).stdout);
    assert.deepEqual(reply, { stopped: true, address: app.address });
    assert.equal(await exists('connection.json'), false); assert.equal(await exists('server.lock'), false);
    assert.equal(stopped, 1);
    await assert.rejects(fetch(`${app.address}/api/maps`, { headers: { Authorization: `Bearer ${app.token}` } }));
  } finally { await app.close(); }
});

test('the CLI hands out and delivers other kinds of work the same way as branch investigations', async () => {
  const workspace = await testDirectory('cli-typed-');
  const registry = createRegistry({
    jobTypes: { 'test-helper': { label: 'Test helper', target: 'node', packet: ({ node }) => ({ node: { id: node.id }, instruction: 'Return a short note.' }), validate: result => ({ note: String(result.note) }) } },
    actions: { 'request-helper': { target: 'node', apply: ({ map, node, store }) => { store.enqueueJob(map, { type: 'test-helper', nodeId: node.id, reason: 'User asked for help.' }); } } },
  });
  const app = await startServer({ workspace, port: 0, registry });
  const cli = async args => JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace])).stdout);
  try {
    const map = await app.store.create({ title: 'Typed work', idea: 'Check typed jobs through the CLI.' });
    const investigation = await app.store.claim('fixture');
    await app.store.complete(map.id, investigation.jobId, investigation.claimKey, { summary: 'Done.', body: 'Finished.', questions: ['What next?'] });
    // The user asks for the work in the browser; a registered action is never the agent's (#357).
    await app.store.action(map.id, { type: 'request-helper', nodeId: map.rootId, expectedRevision: (await app.store.get(map.id)).revision });
    const job = await cli(['next', '--worker', 'test']);
    assert.equal(job.jobType, 'test-helper'); assert.equal(job.claimKey, undefined); assert.equal(job.node.id, map.rootId);
    const result = path.join(workspace, 'note.json'); await writeFile(result, JSON.stringify({ note: 'A short note.' }));
    const lostReply = await keepClaim(workspace, job.jobId);
    const saved = await cli(['result', '--job', job.jobId, '--file', result]);
    assert.equal(saved.job, 'completed');
    await lostReply(); assert.equal((await cli(['result', '--job', job.jobId, '--file', result])).repeat, true);
    await lostReply(); await writeFile(result, JSON.stringify({ note: 'A different note.' }));
    await assert.rejects(cli(['result', '--job', job.jobId, '--file', result]), error => error.code === 1 && /different result/.test(JSON.parse(error.stderr).error));
    const after = await app.store.get(map.id);
    assert.deepEqual(after.jobs.find(j => j.id === job.jobId).result, { note: 'A short note.' });
    assert.equal(after.nodes[0].status, 'awaiting-answer');
  } finally { await app.close(); }
});

test('all three project installation paths receive a complete portable package', async () => {
  const project = await testDirectory('install-');
  for (const [host, folder] of [['codex', '.agents'], ['claude', '.claude'], ['copilot', '.github']]) {
    await exec(process.execPath, [path.join(skill, 'scripts/install.mjs'), '--host', host, '--project', project]);
    const installed = path.join(project, folder, 'skills/explore');
    assert.equal(await readFile(path.join(installed, 'SKILL.md'), 'utf8'), await readFile(path.join(skill, 'SKILL.md'), 'utf8'));
    await access(path.join(installed, 'assets/app.js')); await access(path.join(installed, 'scripts/server.mjs'));
    await access(path.join(installed, 'references/exploration.md')); await access(path.join(installed, 'references/topics/general.md'));
    const diagnosis = JSON.parse((await exec(process.execPath, [path.join(installed, 'scripts/cli.mjs'), 'doctor', '--workspace', project], { cwd: path.dirname(project) })).stdout);
    assert.equal(diagnosis.skillDirectory, installed + path.sep);
    assert.equal(diagnosis.workspace, project); assert.equal(diagnosis.state, 'not-started');
    assert.ok(diagnosis.checks.every(check => check.status !== 'error'));
    await access(path.join(installed, 'scripts/validate.mjs')); await access(path.join(installed, 'scripts/map-validation.mjs'));
  }
  // The example workflow's own command validates a disposable project's maps from the Codex install path.
  const { Store } = await import('../skills/explore/scripts/store.mjs');
  await new Store(path.join(project, 'ideas')).create({ title: 'Checked in CI', idea: 'A map in a pull request.' });
  const workflow = await readFile(path.resolve('docs/examples/validate-explore-maps.yml'), 'utf8');
  const command = workflow.match(/^\s+run: (node .+)$/m)[1].split(' ');
  const { stdout } = await exec(process.execPath, command.slice(1), { cwd: project });
  assert.match(stdout, /1 map checked: 1 valid, 0 invalid/);
});

test('CLI resumes a nontechnical exploration from a real saved answer without activating suggestions', async () => {
  const workspace = await testDirectory('workshop-');
  const app = await startServer({ workspace, port: 0 });
  const run = args => exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace]);
  const cli = async args => JSON.parse((await run(args)).stdout);
  const input = path.join(workspace, 'input.json');
  try {
    await writeFile(input, JSON.stringify({ title: 'Neighborhood workshop', idea: 'Explore a low-cost workshop that fits one evening of preparation.' }));
    const map = await cli(['create', '--file', input]);
    const first = await cli(['next', '--map', map.mapId, '--worker', 'fixture']);
    await writeFile(input, JSON.stringify({ summary: 'A trial could test interest; available tools remain unknown.', body: 'User constraint: one evening of preparation. Interpretation: a small trial may fit. Unknown: whether equipment is supplied.', questions: ['Will participants bring tools or should the organizer supply them?'], suggestions: [{ title: 'Who would attend a trial?', body: 'Compare likely attendance with the available preparation time.', kind: 'research' }] }));
    await cli(['result', '--job', first.jobId, '--file', input]);
    assert.equal((await cli(['next', '--map', map.mapId, '--wait', '0'])).idle, true);
    const paused = await app.store.get(map.mapId);
    assert.equal(paused.nodes[0].status, 'awaiting-answer'); assert.equal(paused.nodes[1].status, 'suggested');
    // The user answers in the browser.
    await app.store.action(map.mapId, { type: 'answer', expectedRevision: paused.revision, nodeId: map.rootId, questionId: paused.nodes[0].questions[0].id, answer: 'Participants will bring tools; I will lend two spare sets.' });
    const resumed = await cli(['next', '--map', map.mapId, '--worker', 'fixture']);
    assert.equal(resumed.selected.questions[0].answer, 'Participants will bring tools; I will lend two spare sets.');
    await writeFile(input, JSON.stringify({ summary: 'A trial can use participant tools plus two spare sets.', body: 'User preference: participants bring tools; two sets can be lent. Interpretation: attendance may depend on access to tools. That remains untested.' }));
    await cli(['result', '--job', resumed.jobId, '--file', input]);
    const brief = await cli(['brief', '--map', map.mapId]);
    assert.equal(brief.mapId, map.mapId); assert.equal(brief.counts.explored, 1); assert.equal(brief.counts.accepted, 0);
    assert.ok(JSON.stringify(brief).includes('two spare sets'));
    // AGENT-28: empty sections are named once, not printed; --all-sections keeps the browser's shape.
    const printed = (await run(['brief', '--map', map.mapId])).stdout;
    assert.ok(Buffer.byteLength(printed) < 2500, `a two-idea brief stays small: ${Buffer.byteLength(printed)} bytes`);
    const full = await cli(['brief', '--map', map.mapId, '--all-sections']);
    assert.deepEqual([...brief.sections.map(s => s.id), ...brief.emptySections].sort(), [...full.sections.map(s => s.id), 'glossary'].sort());
    assert.deepEqual(brief.emptySections, [...full.sections.filter(s => !s.total).map(s => s.id), 'glossary']);
    assert.equal(brief.glossary, undefined); assert.equal(full.glossary.agreed.total, 0);
    assert.ok(brief.sections.every(s => s.total > 0 && !('empty' in s))); assert.doesNotMatch(JSON.stringify(brief), /before this feature/);
    for (const command of ['maps', 'status']) assert.ok((await cli([command])).maps.every(entry => !('fingerprint' in entry)), `${command} leaves out the fingerprint`);
    const rendered = (await run(['brief', '--map', map.mapId, '--format', 'markdown'])).stdout;
    assert.equal(brief.markdown, undefined, 'JSON output does not duplicate itself in Markdown');
    assert.equal(rendered, mapBrief(await app.store.get(map.mapId)).markdown + '\n');
    const records = (await readFile(path.join(workspace, '.explore/context-usage.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(records.at(-1).characters, rendered.length); assert.equal(records.at(-1).utf8Bytes, Buffer.byteLength(rendered));
    const finalMap = await app.store.get(map.mapId);
    assert.equal(finalMap.nodes[1].status, 'suggested'); assert.equal(finalMap.nodes[0].reviewState, 'unreviewed');
    assert.equal((await cli(['next', '--map', map.mapId, '--wait', '0'])).idle, true);
  } finally { await app.close(); }
});

test('CLI discovers nodes beyond forty with bounded pages, full-text matching, and revision checks', async () => {
  const workspace = await testDirectory('discovery-');
  const app = await startServer({ workspace, port: 0 });
  const cli = async args => JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace])).stdout);
  try {
    const fixture = await app.store.create({ title: 'Forty-five distinct checks', idea: 'An isolated large map for retrieval.' });
    for (let index = 1; index <= 45; index++) {
      const node = app.store.node(`Check ${index}`, 'A bounded fixture premise.', 'research', fixture.rootId);
      node.body = index === 45 ? 'A hidden discriminator: accessibility after sunset.' : 'Ordinary fixture evidence.';
      fixture.nodes.push(node); fixture.edges.push({ from: fixture.rootId, to: node.id, type: 'contains' });
    }
    await app.store.save(fixture);
    const first = await cli(['read', '--map', fixture.id]);
    assert.equal(first.nodes.length, 20); assert.equal(first.total, 46); assert.equal(first.nextOffset, 20);
    const second = await cli(['read', '--map', fixture.id, '--offset', String(first.nextOffset), '--revision', String(first.revision)]);
    const third = await cli(['read', '--map', fixture.id, '--offset', String(second.nextOffset), '--revision', String(second.revision)]);
    assert.equal(third.nodes.length, 6); assert.equal(third.nextOffset, null);
    assert.equal(new Set([...first.nodes, ...second.nodes, ...third.nodes].map(n => n.id)).size, 46);
    const match = await cli(['read', '--map', fixture.id, '--query', 'ACCESSIBILITY AFTER SUNSET']);
    assert.equal(match.matching, 1); assert.equal(match.nodes[0].title, 'Check 45');
    assert.equal((await cli(['read', '--map', fixture.id, '--query', 'no-such-fixture'])).matching, 0);
    await assert.rejects(cli(['read', '--map', fixture.id, '--offset', '20']), /requires --revision/);
    await assert.rejects(cli(['read', '--map', fixture.id, '--limit', '41']), /integer from 1 to 40/);
    await app.store.action(fixture.id, { type: 'suggest', expectedRevision: fixture.revision, nodeId: fixture.rootId, title: 'New direction', body: 'Changes the page revision.' });
    await assert.rejects(cli(['read', '--map', fixture.id, '--offset', '20', '--revision', String(first.revision)]), /list changed/);
  } finally { await app.close(); }
});

test('CLI search matches every word of a query in any order, and a quoted phrase as written (AGENT-36)', async () => {
  const workspace = await testDirectory('words-');
  const app = await startServer({ workspace, port: 0 });
  const cli = async args => JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace])).stdout);
  try {
    const map = await app.store.create({ title: 'Field notebook sync', idea: 'Notes that work offline.' });
    const job = await app.store.claim('setup', map.id);
    const done = await app.store.complete(map.id, job.jobId, job.claimKey, { summary: 'Sync explored.', body: 'Findings about merging edits.', questions: ['How often do two people edit one record?'] });
    await app.store.action(map.id, { type: 'answer', expectedRevision: done.revision, nodeId: map.rootId, questionId: done.nodes[0].questions[0].id, answer: 'Rarely; usually one volunteer per record.' });
    await app.store.create({ title: 'Garden sync plan', idea: 'A shared allotment.' });
    const titles = async query => (await cli(['maps', '--query', query])).maps.map(m => m.title);
    assert.deepEqual(await titles('field sync'), ['Field notebook sync'], 'words need not be adjacent');
    assert.deepEqual(await titles('SYNC field'), ['Field notebook sync'], 'in any order, case-insensitively');
    assert.deepEqual(await titles('"field sync"'), [], 'a quoted phrase still needs adjacency');
    assert.deepEqual(await titles('"notebook sync"'), ['Field notebook sync']);
    assert.deepEqual(await titles('field garden'), [], 'every word must match');
    assert.deepEqual(await titles('map sync'), [], 'a word is never matched inside a map ID');
    assert.deepEqual(await titles(map.id.toUpperCase()), ['Field notebook sync'], 'the whole query still finds a map by its ID');
    const content = await cli(['maps', '--query', 'volunteer record', '--content']);
    assert.equal(content.total, 1); assert.equal(content.hits[0].mapId, map.id);
    assert.deepEqual(content.hits[0].matches[0], { nodeId: map.rootId, field: 'answer', excerpt: 'Rarely; usually one volunteer per record.' });
    assert.equal((await cli(['maps', '--query', '"volunteer record"', '--content'])).total, 0);
    const nodes = await cli(['read', '--map', map.id, '--query', 'merging notebook']);
    assert.equal(nodes.matching, 1, 'read --map --query matches words across the title and findings of one idea');
    assert.equal((await cli(['read', '--map', map.id, '--query', '"merging notebook"'])).matching, 0);
    assert.equal((await cli(['read', '--map', map.id, '--query', 'node merging'])).matching, 0, 'nor inside an idea ID');
    assert.equal((await cli(['read', '--map', map.id, '--query', map.rootId])).matching, 1);
  } finally { await app.close(); }
});

test('CLI discovers a large saved-map catalog and invalidates changed catalog pages', async () => {
  const workspace = await testDirectory('catalog-');
  const app = await startServer({ workspace, port: 0 });
  const cli = async args => JSON.parse((await exec(process.execPath, [path.join(skill, 'scripts/cli.mjs'), ...args, '--workspace', workspace])).stdout);
  try {
    for (let index = 0; index < 43; index++) await app.store.create({ title: `Archived workshop ${index}`, idea: 'A synthetic catalog fixture.' });
    const first = await cli(['maps', '--limit', '40']);
    assert.equal(first.maps.length, 40); assert.equal(first.total, 43); assert.equal(first.nextOffset, 40);
    const last = await cli(['maps', '--offset', '40', '--revision', first.revision]);
    assert.equal(last.maps.length, 3); assert.equal(last.nextOffset, null);
    assert.equal(new Set([...first.maps, ...last.maps].map(m => m.id)).size, 43);
    const found = await cli(['maps', '--query', 'WORKSHOP 42']); assert.equal(found.matching, 1);
    await app.store.create({ title: 'Newest fixture', idea: 'Invalidates the catalog revision.' });
    await assert.rejects(cli(['maps', '--offset', '40', '--revision', first.revision]), /list changed/);
    const status = await cli(['status']);
    assert.equal(status.maps.length, 20);
    // SEC-9 (#186): status gives a fresh launch link while no browser is connected, and none once one is.
    assert.match(status.link, new RegExp(`^${app.address}/#k=[0-9a-f]{64}$`));
    const code = new URL(status.link).hash.slice(3);
    assert.equal((await fetch(`${app.address}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).status, 200);
    const busy = await cli(['status']);
    assert.equal(busy.link, undefined); assert.equal(busy.browser, 'connected'); assert.equal(busy.maps.length, 20);
  } finally { await app.close(); }
});
