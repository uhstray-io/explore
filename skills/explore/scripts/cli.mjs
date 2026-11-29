// @ts-nocheck
import path from 'node:path';
import { readFile, writeFile, mkdir, appendFile, access, rm, stat, rename, readdir } from 'node:fs/promises';
import { atomicJson } from './files.mjs';
import { runDoctor, readConnection } from './doctor.mjs';
import { runtimePath, privateFolderMode, privateFileMode, inspectLock, lockIsFree } from './server-lock.mjs';
import { catalogRevision, searchTerms, matchesTerms } from './search.mjs';
import { goalOf } from '../assets/guidance.js';
import { maxWaitSeconds as maxWait } from '../assets/listening.js';
import { validJobId, validId } from './map-validation.mjs';
import { sectionNames } from './context.mjs';

// The command line, normalized (#168): `-h` is `--help`, and `--name=value` is `--name value`, where the value is taken
// as written even when it starts with `--` (its index is in `literal`).
const args = [], literal = new Set();
for (const arg of process.argv.slice(2)) {
  const assigned = /^--[a-z-]+=/.exec(arg);
  if (arg === '-h') args.push('--help');
  else if (assigned) { args.push(assigned[0].slice(0, -1)); literal.add(args.length); args.push(arg.slice(assigned[0].length)); }
  else args.push(arg);
}
const flag = name => args.some((arg, i) => arg === `--${name}` && !literal.has(i));
const command = args[0] || 'help';
// A mistake in the command line itself (AGENT-5): exit 2, so a loop can tell "fix my call" from "the world changed" (exit 1).
const usageError = message => Object.assign(new Error(message), { code: 'usage', usage: true });
// `next --until-work` exits with the idle reply after at most this long, under Claude Code's 30-minute default for a
// background command (#449).
const untilWorkLimitMs = 25 * 60 * 1000;
const usageLogCap = 5 * 1024 * 1024;
const staleClaimMs = 7 * 24 * 60 * 60 * 1000;
const failure = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const option = (name, fallback) => {
  const i = args.findIndex((arg, at) => arg === `--${name}` && !literal.has(at));
  if (i < 0) return fallback;
  if (!literal.has(i + 1) && (!args[i + 1] || args[i + 1].startsWith('--'))) throw usageError(`--${name} requires a value (write --${name}=VALUE for one that starts with --).`);
  return args[i + 1];
};
const required = name => { const value = option(name); if (!value) throw usageError(`--${name} is required.`); return value; };
// Writes a file that must not exist yet: an export never overwrites one.
async function writeNew(out, text) {
  try { await writeFile(out, text, { flag: 'wx' }); }
  catch (error) { if (error.code === 'EEXIST') throw failure('That file already exists. Choose a new --out path.', 'file-exists'); throw error; }
}
// A --file the agent wrote: a missing or malformed one names the path it was given, never a raw system error.
async function readInput(name, { json = true } = {}) {
  const given = required(name);
  let text;
  // `--file -` reads standard input, so a host that can pipe needs no draft file (#168).
  if (given === '-') { const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk); text = Buffer.concat(chunks).toString('utf8'); }
  else try { text = await readFile(path.resolve(given), 'utf8'); }
  catch (error) { throw failure(`Cannot read --${name} ${given}${error.code === 'ENOENT' ? ': no such file' : ''}.`, 'file-unreadable', { file: given }); }
  // Windows PowerShell 5.1 writes UTF-8 with a byte order mark, which JSON.parse refuses (#168).
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!json) return text;
  try { return JSON.parse(text); }
  catch (error) { throw failure(`--${name} ${given} is not valid JSON: ${error.message}`, 'invalid-json', { file: given }); }
}
// One recovery step for each code the agent can act on; the error's own message says what happened.
const reread = 'Run read --map ID to get the current revision, check the action still applies, then retry.';
const fixFields = 'Fix the listed fields and run the same result command again; the claim is still valid.';
const doctorStep = 'Run doctor with the same --workspace and follow its nextStep.';
const discard = 'Discard the result and run next for new work.';
const nextSteps = {
  usage: 'Fix the command line; run help for every command and its options.',
  'revision-conflict': reread, 'changed-outside': reread,
  'result-checks': fixFields, 'invalid-field': fixFields, 'invalid-result': fixFields,
  'already-completed': 'The saved result stays. Run next for new work.',
  'list-changed': 'Restart the read at offset 0, then continue with its new revision.',
  missing: doctorStep, invalid: doctorStep, 'workspace-mismatch': doctorStep,
  'file-exists': 'Choose a new --out path.',
  'not-found': 'Run maps to find the map ID, then retry.',
  'claim-missing': 'If you already delivered or failed this job, nothing more is needed; otherwise use the --workspace you claimed it with. Run next for new work.',
  'claim-unreadable': 'Run next for new work; the user can Retry this job in the browser.',
  'claim-mismatch': discard, 'job-cancelled': discard, 'job-failed': discard, 'job-not-running': discard,
  'job-unknown': 'Check --job against the packet next returned, or run next for new work.',
  'job-interrupted': 'Unless the message says it can still deliver, tell the user the work needs Retry in the browser, then run next.',
  'too-many-rejections': 'Run fail --job ID --reason with what prevents a valid result, then run next for new work.',
  'user-only-action': 'Nothing was sent. Tell the user what to do in Explore in the browser, if they asked for it.',
  'workspace-busy': 'Run the same command again in a moment; if it keeps failing, run doctor.',
  'stop-slow':'Run doctor to see whether the server has stopped.',
  'server-unreachable': 'Run doctor; if it reports unreachable or not-started, start the server with its start command, then retry this command. A claimed job\'s claim file is still on disk.',
};
const nextStep = error => error.file && error.code === 'invalid-json' ? `Fix the JSON in ${error.file} and run the same command again.`
  : error.file ? `Check the --file path ${error.file} and run the same command again.` : nextSteps[error.code] ?? null;
// Commands whose reply carries Markdown: --format markdown prints it as it is; json prints the rest of the reply.
const outputFormat = () => { const format = option('format', 'json'); if (!['json', 'markdown'].includes(format)) throw usageError('--format must be json or markdown.'); return format; };
function inFormat(output, format, name) {
  if (format === 'json') { delete output.markdown; return undefined; }
  if (typeof output.markdown !== 'string') throw new Error(`The server did not provide a Markdown ${name}.`);
  return output.markdown;
}
const usage = [
  `Explore agent bridge (Node 22+)`,
  ``,
  `Commands:`,
  `  doctor                                 Read-only setup/reconnection diagnostics; server optional`,
  `  doctor --support [--out FILE]          A redacted report to attach to a bug report; --out writes a new file`,
  `  status [--query TEXT] [--offset N --revision ID] [--limit 20] [--archived include|only]`,
  `                                         Launch link to open (once, within 10 minutes), bridge status, first map page`,
  `  stop                                   Stop this workspace's server cleanly, when the user is done with the app`,
  `  maps [--query TEXT] [--offset N --revision ID] [--limit 20]`,
  `  maps --query TEXT --content [--offset N --revision ID] [--limit 20]`,
  `                                         Search every map's ideas, answers and sources`,
  `  maps --archived include|only           List archived maps too, or only them`,
  `  create --file idea.json                 {title, idea, mode?, objective?, successCriteria?}`,
  `  export --map ID --out FILE               Complete map as JSON (no claim data); refuses to overwrite`,
  `  export --map ID --out FILE --format mermaid|canvas|svg|print [--node ID]`,
  `                                         A diagram or printable page of the map, or of one idea and all below it`,
  `  import --file FILE [--as-copy]          Import an export or map.json; prints a conflict instead of choosing`,
  `  next [--wait 25] --worker <your-host-name> [--map ID]`,
  `                                         Waits up to --wait seconds (0-300, default 25) for activated work`,
  `  next --until-work [--wait 25] [--worker NAME] [--map ID]`,
  `                                         Polls silently until work arrives or the listening window closes; for a background command`,
  `                                         Stops after 25 minutes at most; rerun it while keepListening is true. --wait 1-300`,
  `  pending [--map ID] [--quiet]            Work queued here and waiting for an agent; claims nothing, server optional.`,
  `                                         With --quiet: nothing when none is waiting, and no map titles`,
  `  result --job ID --file findings.json     {summary, body, questions?, suggestions?, sources?, links?, topicProfile?, options?, recommendation?, limitations?, claims?, assumptions?, glossary?, hypothesis?}`,
  `  result --job ID --file F --check        Check a result against the exploration rules without saving it`,
  `  fail --job ID --reason "..."            When the work itself failed`,
  `  release --job ID                        Hand a claimed job back to the queue when you must stop before delivering`,
  `  read --map ID [--query TEXT] [--offset N --revision N] [--limit 20]`,
  `  read --map ID --node ID [--section ${sectionNames.join('|')}]`,
  `       [--query TEXT | --question ID] [--offset N --revision N] [--limit 4000]`,
  `  brief --map ID [--node ID] [--format json|markdown] [--all-sections]`,
  `                                         JSON leaves empty sections out and names them in emptySections`,
  `  usage [--map ID]                        Recorded CLI output sizes, not model tokens; server optional`,
  `  usage --features [--archived include]   Which features the saved maps have used, as JSON; reads only, server optional`,
  `  act --map ID --file action.json         Agent actions only: suggest, fork-revision, cancel, cancel-job, position. Requires expectedRevision`,
  `  answers export --map ID --out FILE      The map's open questions as a Markdown file to answer in any editor`,
  `  answers import --map ID --file FILE     Preview the answers in a file; the user saves them in the browser. Only when they ask`,
  ``,
  `Run help COMMAND, or COMMAND --help, for one command's options, output and error codes.`,
  `All commands accept --workspace PATH. With no server running, create, next --wait 0, result, fail, release, read, brief, maps, act, export, import and answers`
    + ` run directly and print mode: direct; status and stop need the server.`,
  `Only user-activated jobs are returned. Claims are saved locally for result delivery.`,
  `List pages return at most 40 entries. Continue with nextOffset and revision using the same query.`,
  `Node section reads return bounded text excerpts; --limit counts characters there.`,
].join('\n');
const secrets = [];
let logFailure = null;
// The commands that run without a server (AGENT-14), and the short-lived server one of them started.
const directCommands = new Set(['create', 'next', 'result', 'fail', 'release', 'read', 'brief', 'maps', 'act', 'export', 'import', 'answers']);
let directServer = null;
const directWaitMs = 5000; // How long a direct command waits for another one's server to close (#457).
// `fields` are searched word by word; an item's ID only as the whole query, since a random hex ID would hold any short word.
const page = (items, revision, fields = ['title']) => {
  const integer = (name, fallback, min, max) => {
    const raw = option(name, String(fallback));
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < min || Number(raw) > max) throw usageError(`--${name} must be an integer from ${min} to ${max}.`);
    return Number(raw);
  };
  const offset = integer('offset', 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integer('limit', 20, 1, 40);
  if (offset && option('revision') === undefined) throw usageError('Continuation requires --revision from the previous page.');
  if (option('revision') !== undefined && option('revision') !== String(revision)) throw failure('This list changed. Restart the read at offset 0, then continue with its new revision.', 'list-changed');
  // Every word of the query must appear in one of the fields, in any order; a quoted phrase must appear as written.
  const terms = searchTerms(option('query', '')), whole = option('query', '').replace(/"/g, '').trim().toLowerCase();
  const matches = terms.length ? items.filter(item => String(item.id).toLowerCase().includes(whole) || matchesTerms(fields.map(field => item[field]), terms)) : items;
  const selected = matches.slice(offset, offset + limit);
  return { revision, total: items.length, matching: matches.length, offset, nextOffset: offset + selected.length < matches.length ? offset + selected.length : null, items: selected };
};
// A map ID goes into an API path, so anything else (`..`, `/`) could reach another route (#149).
const checkMapId = (value, what, error = usageError) => { if (!validId(value)) throw error(`${what} must be a map ID: lowercase letters, digits and hyphens.`); return value; };
// Each command's options (AGENT-27); --workspace and --help are global. Anything else is a usage error rather than
// silently ignored, so a typo such as --wiat never changes what a command does.
const commandOptions = {
  help: [], doctor: ['support', 'out'], status: ['query', 'offset', 'revision', 'limit', 'archived'], stop: [],
  maps: ['query', 'offset', 'revision', 'limit', 'content', 'archived'], create: ['file'], export: ['map', 'out', 'format', 'node'],
  import: ['file', 'as-copy'], next: ['wait', 'worker', 'map', 'until-work'], pending: ['map', 'quiet'], result: ['job', 'file', 'check'], fail: ['job', 'reason'], release: ['job'],
  read: ['map', 'node', 'section', 'query', 'question', 'offset', 'revision', 'limit'], brief: ['map', 'node', 'format', 'all-sections'],
  usage: ['map', 'features', 'archived'], act: ['map', 'file'], answers: ['map', 'out', 'file'],
};
const switches = new Set(['help', 'support', 'content', 'as-copy', 'check', 'features', 'until-work', 'quiet', 'all-sections']); // Options that take no value.
const globalOptions = ['workspace', 'help'];
const distance = (a, b) => { // Edit distance, for "did you mean".
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
};
function checkArguments() {
  if (!Object.hasOwn(commandOptions, command)) throw usageError(`Unknown command ${command}. Commands: ${Object.keys(commandOptions).filter(name => name !== 'help').join(', ')}; run help for details.`);
  const allowed = [...commandOptions[command], ...globalOptions];
  for (let i = command === 'answers' ? 2 : 1; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) throw usageError(`Unexpected argument ${arg} for ${command}.`);
    const name = arg.slice(2);
    if (!allowed.includes(name)) {
      const near = allowed.filter(known => distance(name, known) <= 2).sort((a, b) => distance(name, a) - distance(name, b))[0];
      throw usageError(`Unknown option --${name} for ${command}.${near ? ` Did you mean --${near}?` : ''}`);
    }
    if (!switches.has(name)) i++; // Its value; a missing one is reported where the option is read.
  }
}
try {
  const workspace = path.resolve(option('workspace', process.cwd()));
  const runtime = runtimePath(workspace);
  // The usage log is capped (#168): at 5 MiB it becomes the previous file, replacing an older one, so it never grows
  // without end and `usage` still reads the last 5 to 10 MiB of it.
  const usageFile = path.join(runtime, 'context-usage.jsonl'), previousUsageFile = path.join(runtime, 'context-usage.previous.jsonl');
  const logUsage = async entry => {
    if (await stat(usageFile).then(info => info.size >= usageLogCap, () => false)) await rename(usageFile, previousUsageFile).catch(() => {});
    await appendFile(usageFile, JSON.stringify(entry) + '\n');
  };
  const help =command === 'help' || flag('help');
  if (!help) checkArguments();
  if (!help && option('map') !== undefined) checkMapId(option('map'), '--map');
  if (help) {
    // `help` alone prints every command; `help CMD` or `CMD --help` that command's own help (AGENT-35).
    const about = command.startsWith('-') ? null : command !== 'help' ? command : args[1] && !args[1].startsWith('-') ? args[1] : null;
    if (!about) console.log(usage);
    else {
      const { commandHelp, helpCommands } = await import('./cli-help.mjs');
      const text = commandHelp(about);
      if (text === null) throw usageError(`Unknown command ${about}. Commands: ${helpCommands.join(', ')}; run help for details.`);
      console.log(text);
    }
  }
  else if (command === 'doctor') {
    const { stdout, stderr } = await runDoctor({ workspace, support: flag('support'), out: option('out') });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
  } else if (command === 'pending') {
    // Work queued in this copy and waiting for an agent (AGENT-16), read from the saved maps and this copy's ledger:
    // no server needed, nothing claimed or written, and not counted in usage. --quiet prints nothing when none waits,
    // so a host's prompt hook adds nothing to the conversation then. --quiet also leaves out the titles: a hook adds its
    // output unasked, and a title is map text, possibly from a collaborator's pulled map; IDs and counts are enough.
    const { Store } = await import('./store.mjs'), store = new Store(path.join(workspace, 'ideas'), { workspace });
    const quiet = flag('quiet'), maps = [];
    for (const { map } of await store.eachMap({ adopt: false })) {
      if (!map || (option('map') && map.id !== option('map'))) continue;
      const queued = store.runnableQueued(map).length;
      if (queued) maps.push({ id: map.id, ...(quiet ? {} : { title: map.title }), queued });
    }
    const queued = maps.reduce((total, map) => total + map.queued, 0);
    if (queued || !quiet) console.log(JSON.stringify({ queued, maps }, null, 2));
  } else {
    // Direct mode (AGENT-14): with no server for this workspace, these commands run against a short-lived in-process
    // server that holds the same lock for the one command, so a host that cannot keep a process running can still
    // create a map, take work and deliver it. The user opens the app later to answer.
    // Two direct commands at once (#457), as when an agent's subagents run in parallel: the second never borrows the
    // first's server, which closes when the first command ends. It waits for that server to close, a few seconds at
    // most, then starts its own; still held then, it fails as `workspace-busy`.
    async function connectOrRunDirect() {
      const deadline = Date.now() + directWaitMs;
      for (;;) {
        let connection = null, unreadable = null;
        try { connection = await readConnection(workspace); }
        catch (error) { if (error.code === 'invalid') unreadable = error; else if (error.code !== 'missing') throw error; }
        if (connection && !connection.direct) return connection;
        const free = lockIsFree(await inspectLock(workspace));
        // With no server holding the lock, a connection file that cannot be read is doctor's case, as before.
        if (unreadable && free) throw unreadable;
        // A direct server's connection left by a process that has gone is replaced like a missing one.
        if (free) {
          if (command === 'next' && (flag('until-work') || option('wait', '25') !== '0'))
            throw usageError('No server is running for this workspace, so next cannot wait: use next --wait 0, or start the server (doctor gives the command) to wait for work.');
          const { startServer } = await import('./server.mjs');
          try {
            directServer = await startServer({ workspace, port: 0, direct: true });
            return { address: directServer.address, token: directServer.token };
          } catch (error) { if (error.code !== 'lock-held') throw error; }
        }
        if (Date.now() >= deadline) throw unreadable ?? failure('Another Explore command is using this workspace. Run the same command again.', 'workspace-busy');
        await new Promise(resolve => setTimeout(resolve, 50 + Math.floor(Math.random() * 100)));
      }
    }
    let connection = null;
    if (command !== 'usage') connection = directCommands.has(command) ? await connectOrRunDirect() : await readConnection(workspace);
    if (connection) secrets.push(connection.token);
    // A failed command is logged too, with its code and never its message (AGENT-33), so usage and the benchmark can
    // count protocol errors. Only once connected: the runtime folder exists then, and is never created for this.
    // A server reply without a code is logged by its HTTP status, so those failures are not all `cli-error`.
    if (connection) logFailure = error => {
      const code = error.code ?? (error.status ? `http-${error.status}` : null);
      return logUsage({ at: new Date().toISOString(), command, mapId: option('map') || null,
        failed: true, code: /^[A-Za-z0-9_-]{1,40}$/.test(code ?? '') ? code : 'cli-error' });
    };
    async function api(route, data, { timeoutSeconds = 35 } = {}) {
      let response, value;
      // A stopped server, the commonest failure on hosts that kill background processes, says so (AGENT-6).
      try {
        response = await fetch(connection.address + route, { method: data ? 'POST' : 'GET',
          headers: { Authorization: `Bearer ${connection.token}`, ...(data ? { 'Content-Type': 'application/json' } : {}) },
          ...(data ? { body: JSON.stringify(data) } : {}), redirect: 'error', signal: AbortSignal.timeout(timeoutSeconds * 1000) });
        // Another program on the recorded port answers with something that is not Explore's JSON (#168).
        value = await response.text().then(body => { try { return JSON.parse(body); } catch { return undefined; } });
      } catch (error) {
        const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        throw failure(`The Explore server for this workspace ${timedOut ? 'timed out' : 'is not answering'} at ${connection.address}. Run doctor to see whether it has stopped.`, 'server-unreachable');
      }
      if (value === undefined || value === null || typeof value !== 'object') throw failure(`Something at ${connection.address} answered (HTTP ${response.status}) but not as the Explore server does; another program may be using that port. Run doctor.`, 'not-explore', { status: response.status });
      // The server's code and each listed problem reach the agent as they are (AGENT-5).
      if (!response.ok) throw failure(value.error, value.code ?? null, { status: response.status, ...(Array.isArray(value.errors) ? { errors: value.errors } : {}) });
      return value;
    }
    const input = () => readInput('file');
    const claimPath = jobId => {
      // The rule maps are read with (SEC-4), so a job the server hands out is always one this can record.
      if (!validJobId(jobId)) throw usageError('Invalid job identifier.');
      return path.join(runtime, 'claims', `${jobId}.json`);
    };
    let output, rendered;
    switch (command) {
      case 'status': case 'maps': {
        // --content searches every map's text instead of titles and IDs (I1).
        if (command === 'maps' && flag('content')) {
          const query = new URLSearchParams({ query: required('query'), offset: option('offset', '0') });
          for (const name of ['limit', 'revision']) if (option(name) !== undefined) query.set(name, option(name));
          output = await api(`/api/search?${query}`); break;
        }
        const value = await api(`/api/maps?archived=${encodeURIComponent(option('archived', 'exclude'))}`);
        const revision = catalogRevision(value.maps);
        const { items, ...paging } = page(value.maps, revision, ['title']);
        // SEC-9 (#186): the link the user opens. A browser already connected keeps its access, so none is made.
        const launch = command === 'status' ? await api('/api/launch', {}).then(({ link }) => ({ link }), error => {
          if (error.code !== 'browser-connected') throw error;
          return { browser: 'connected', note: error.message };
        }) : {};
        // The fingerprint only detects outside changes; an agent never uses it (AGENT-28).
        output = { ...(command === 'status' ? { address: connection.address, ...launch, bridge: value.bridge } : {}), ...paging, maps: items.map(({ fingerprint, ...map }) => map) };
        break;
      }
      case 'create': { const m = await api('/api/maps', await input()); output = { mapId: m.id, rootId: m.rootId, revision: m.revision }; break; }
      case 'next': {
        // 25 seconds unless told otherwise (AGENT-12): a forgotten --wait never turns the loop into a hot spin.
        const wait = option('wait', '25');
        if (!/^\d+$/.test(wait) || Number(wait) > maxWait) throw usageError(`--wait must be a whole number of seconds from 0 to ${maxWait}.`);
        const query = new URLSearchParams({ wait, worker: option('worker', 'agent') });
        if (option('map')) query.set('map', option('map'));
        // --until-work (AGENT-13, #278): poll again, silently, until a packet arrives or the user's listening window
        // closes, for hosts that run a command in the background and wake the agent when it exits. Each poll is the
        // same listener to the server, so the window behaves as with polling by hand; only the last reply is printed.
        // --wait 0 is refused there: the server answers at once, so the loop would poll without a pause for the
        // whole window. The loop also ends, with the idle reply, before untilWorkLimitMs, so a host that stops
        // background commands after 30 minutes (Claude Code's default) wakes the agent instead of killing it.
        const untilWork = flag('until-work');
        if (untilWork && Number(wait) < 1) throw usageError('--until-work needs --wait of at least 1.');
        // Claim files older than a week (#167), left by an agent that never delivered, failed or released its job.
        // Only the files go: the job is untouched, and the user still sees how long it has been claimed.
        const claims = path.join(runtime, 'claims');
        for (const name of await readdir(claims).catch(() => [])) {
          const file = path.join(claims, name);
          if (name.endsWith('.json') && await stat(file).then(info => Date.now() - info.mtimeMs > staleClaimMs, () => false)) await rm(file, { force: true }).catch(() => {});
        }
        const started = Date.now();
        do output = await api(`/api/next?${query}`, undefined, { timeoutSeconds: Number(wait) + 10 });
        while (untilWork && !output.jobId && output.listen?.keepListening === true && Date.now() - started + Number(wait) * 1000 <= untilWorkLimitMs);
        if (output.jobId) {
          await mkdir(path.join(runtime, 'claims'), { recursive: true, mode: privateFolderMode });
          await atomicJson(claimPath(output.jobId), { mapId: output.mapId, jobId: output.jobId, claimKey: output.claimKey }, { mode: privateFileMode });
          delete output.claimKey; // The agent does not need to carry this in its context.
        }
        break;
      }
      case 'result': case 'fail': case 'release': {
        // Never a raw system error: it would print an absolute path inside .explore/ (AGENT-7).
        const jobId = required('job');
        const claim = await readFile(claimPath(jobId), 'utf8').then(JSON.parse).catch(error => {
          throw error.code === 'ENOENT' ? failure(`No claim for ${jobId} in this workspace: it was already delivered or failed from here, or it was claimed with another --workspace.`, 'claim-missing') : failure(`The claim saved for ${jobId} cannot be read.`, 'claim-unreadable');
        });
        if (typeof claim.claimKey === 'string') secrets.push(claim.claimKey);
        checkMapId(claim?.mapId, `The claim saved for ${jobId} names no valid map; its mapId`, message => failure(message, 'claim-unreadable'));
        const check = command === 'result' && flag('check');
        const payload = command === 'result' ? { ...claim, result: await input(), ...(check ? { check: true } : {}) } : command === 'fail' ? { ...claim, reason: required('reason') } : claim;
        const m = await api(`/api/maps/${claim.mapId}/${command}`, payload);
        if (check) { output = { mapId: claim.mapId, ...m }; if (!m.ok) process.exitCode = 1; break; } // So `result --check && result` stops.
        // Confirmed, so the claim has done its work (AGENT-34); a released job is claimed afresh by the next `next`.
        // Any error or lost reply above keeps it, so the same
        // command can be sent again; that retry is what the server's repeat check exists for.
        await rm(claimPath(jobId), { force: true }).catch(() => {}); // A file the system holds briefly must not hide the confirmed reply.
        output = { saved: true, mapId: m.id, revision: m.revision, job: m.jobs.find(j => j.id === claim.jobId)?.status,
          stale: m.jobs.find(j => j.id === claim.jobId)?.stale || false, warnings: m.warnings, repeat: m.repeat, created: m.created };
        break;
      }
      case 'read': {
        if (option('node')) {
          const query = new URLSearchParams({ node: option('node') });
          for (const name of ['section', 'query', 'question', 'offset', 'limit', 'revision']) if (option(name) !== undefined) query.set(name, option(name));
          output = await api(`/api/maps/${required('map')}/context?${query}`);
          break;
        }
        const m = await api(`/api/maps/${required('map')}`);
        const { items, ...paging } = page(m.nodes, m.revision, ['title', 'prompt', 'summary', 'body']);
        output = { mapId: m.id, title: m.title, goal: goalOf(m), ...paging, nodes: items.map(n => ({ id: n.id, title: n.title, status: n.status, reviewState: n.reviewState, stale: !!n.stale, summary: n.summary.slice(0, 200) })), omittedNodes: paging.matching - items.length };
        break;
      }
      case 'export': {
        // json is the complete map to import again; the other formats are made here from the map, as the browser makes them.
        const out = path.resolve(required('out')), mapId = required('map'), format = option('format', 'json');
        const { exportAs, exportFormats } = await import('../assets/export-formats.js');
        if (format !== 'json' && !Object.hasOwn(exportFormats, format)) throw usageError(`--format must be json, ${Object.keys(exportFormats).join(', ')}.`);
        if (format === 'json' && option('node')) throw usageError('--node works with the diagram formats: a JSON export is always the complete map.');
        const file = format === 'json' ? null : exportAs(await api(`/api/maps/${mapId}`), format, { nodeId: option('node') ?? null });
        const text = file ? file.text : JSON.stringify(await api(`/api/maps/${mapId}/export`), null, 2) + '\n';
        await writeNew(out, text);
        output = { exported: mapId, format, ...(file ? { ideas: file.count } : {}), file: out }; break;
      }
      case 'import': output = await api('/api/import', { data: await input(), asCopy: flag('as-copy') }); break;
      case 'brief': {
        const format = outputFormat(), query = new URLSearchParams();
        if (option('node')) query.set('node', option('node'));
        output = await api(`/api/maps/${required('map')}/brief${query.size ? `?${query}` : ''}`);
        rendered = inFormat(output, format, 'brief');
        if (format === 'json' && !flag('all-sections')) output = (await import('./brief.mjs')).agentBrief(output);
        break;
      }
      case 'usage': {
        if (flag('features')) { // Which features the maps have used (#350): read from ideas/ only, never written.
          const [{ Store }, { featureUse }] = await Promise.all([import('./store.mjs'), import('./stats.mjs')]);
          output = featureUse(await new Store(path.join(workspace, 'ideas'), { workspace }).eachMap({ adopt: false }), { archived: option('archived', 'exclude') === 'include' ? 'include' : 'exclude' });
          break;
        }
        // The capped log's previous file first, then the current one (#168).
        let log = '';
        for (const file of [previousUsageFile, usageFile]) try { log += `${await readFile(file, 'utf8')}\n`; } catch (error) { if (error.code !== 'ENOENT') throw error; }
        // One damaged line, such as one cut short by a crash, is skipped and counted, never fatal (#168).
        let skippedLines = 0;
        const entries = log.split('\n').filter(line => line.trim()).flatMap(line => { try { const entry = JSON.parse(line); if (entry && typeof entry === 'object') return [entry]; } catch {} skippedLines++; return []; });
        const inScope = option('map') ? entries.filter(e => e.mapId === option('map')) : entries;
        // Failed commands are counted apart, by code; they printed no output, so they add no characters (AGENT-33).
        const matching = inScope.filter(e => !e.failed), failed = inScope.filter(e => e.failed);
        const failures = list => Object.fromEntries([...new Set(list.map(e => e.code))].sort().map(code => [code, list.filter(e => e.code === code).length]));
        output = { scope: 'Recorded CLI stdout only; not vendor tokens or active context. Excludes direct file reads, browser observations, research tools, model replies, and host compaction. Failed commands are counted by code, not in characters.',
          commands: matching.length, characters: matching.reduce((n,e) => n + e.characters, 0), utf8Bytes: matching.reduce((n,e) => n + e.utf8Bytes, 0), failures: failed.length,
          byCommand: Object.fromEntries([...new Set(inScope.map(e => e.command))].map(command => {
            const ok = matching.filter(e => e.command === command), bad = failed.filter(e => e.command === command);
            return [command, { calls: ok.length, characters: ok.reduce((n,e) => n + e.characters, 0), ...(bad.length ? { failures: failures(bad) } : {}) }];
          })), ...(skippedLines ? { skippedLines } : {}) };
        break;
      }
      case 'answers': {
        // Answer questions in a Markdown file (K11). Only the user answers: the agent never fills one in, and previews one
        // only when the user asks. Saving the answers is the user's, in the browser's Answer in a file dialog (#145).
        const { answerFileMarkdown, openQuestionsForFile, parseAnswerFile, answerPreview } = await import('../assets/answer-file.js');
        const mapId = required('map'), short = text => (text.length > 200 ? `${text.slice(0, 199)}…` : text);
        if (args[1] === 'export') {
          const out = path.resolve(required('out')), map = await api(`/api/maps/${mapId}`);
          await writeNew(out, answerFileMarkdown(map));
          output = { exported: mapId, questions: openQuestionsForFile(map).reduce((total, group) => total + group.questions.length, 0), file: out };
        } else if (args[1] === 'import') {
          const map = await api(`/api/maps/${mapId}`);
          const preview = answerPreview(map, parseAnswerFile(await readInput('file', { json: false }), { mapId }).answers);
          output = { mapId, preview: preview.map(({ questionId, status, question, answer, answerState }) => ({ questionId, status, question, answer: short(answer), ...(answerState ? { answerState } : {}) })) };
        } else throw usageError('Use answers export --map ID --out FILE, or answers import --map ID --file FILE.');
        break;
      }
      case 'stop': {
        // AGENT-19: the server replies, closes, and removes connection.json and then its lock; wait for both, up to 10 s.
        await api('/api/shutdown', {});
        const deadline = Date.now() + 10000, present = file => access(path.join(runtime, file)).then(() => true, () => false);
        while (await present('connection.json') || await present('server.lock')) {
          if (Date.now() > deadline) throw failure('The server is stopping but has not finished within 10 seconds.', 'stop-slow');
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        output = { stopped: true, address: connection.address }; break;
      }
      case 'act': {
        // PRODUCT-20 (#357): only the agent's own actions leave here; the server refuses the rest from this token too (#145).
        const mapId = required('map'), action = await input(), { isAgentAction, userOnlyMessage } = await import('./job-types.mjs');
        if (!isAgentAction(action)) throw failure(userOnlyMessage, 'user-only-action');
        const m = await api(`/api/maps/${mapId}/action`, action); output = { saved: true, mapId: m.id, revision: m.revision, created: m.created }; break;
      }
    }
    // No browser is running in direct mode, and the agent should know (AGENT-14).
    if (directServer && output && typeof output === 'object' && !Array.isArray(output)) output = { mode: 'direct', ...output };
    rendered ??= JSON.stringify(output, null, 2);
    // A result --check that found problems is logged as a failed command, by code, not as output (#168).
    if (command === 'result' && output?.ok === false) await logFailure?.({ code: 'result-checks' });
    else if (command !== 'usage') await logUsage({ at: new Date().toISOString(), command, mapId: output.mapId || option('map') || null,
      characters: rendered.length + 1, utf8Bytes: Buffer.byteLength(rendered + '\n') });
    console.log(rendered);
  }
} catch (error) {
  await logFailure?.(error).catch(() => {});
  // One JSON object on stderr (AGENT-5): what happened, the server's code and HTTP status, each listed problem, and
  // one recovery step. Secrets are redacted from the whole of it.
  const reply = { error: error.message, code: error.code ?? null, status: error.status ?? null, ...(error.errors ? { errors: error.errors } : {}), next: nextStep(error) };
  let text = JSON.stringify(reply, null, 2);
  for (const secret of secrets) text = text.replaceAll(secret, '[redacted]');
  console.error(text); process.exitCode = error.usage ? 2 : 1;
} finally {
  // The direct server's lock and connection go with the command, so a server can start right after.
  await directServer?.close();
}
