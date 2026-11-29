// @ts-check
// Per-command help for cli.mjs (AGENT-35, #299): `help <command>` or `<command> --help` prints one command's options
// with defaults and ranges, what it prints and the error codes it can give, in a few hundred characters, so an agent
// looks up one command instead of loading the reference. `result` prints the investigation's result format and `act`
// lists every action with who may send it, both built from the same sources the Store and the server use.
import { maxWaitSeconds } from '../assets/listening.js';
import { investigationResultFormat } from './result-format.mjs';
import { agentActions, defaultRegistry } from './job-types.mjs';
import { sectionNames } from './context.mjs';

const ws = '--workspace PATH (every command; default: the current directory)';
const errors = codes => `Errors (stderr JSON { error, code, status, errors?, next }; exit 2 for usage, else 1): ${codes}.`;
const server = 'Uses the running server; with none, it runs directly and adds mode: "direct" (AGENT-14). workspace-busy: another direct command held the workspace for 5 seconds; run it again.';
const serverOnly = 'Needs a running server; server-unreachable when it is not answering.';
const paging = '--limit 1-40 (default 20), --offset N with --revision from the previous page';

const commands = {
  doctor: () => ['doctor [--support [--out FILE]]', 'Read-only setup and reconnection diagnostics; needs no server. --support prints a redacted report for a bug report; --out writes it to a new file.',
    'Prints { ready, state, checks, nextStep, start? }: start is the command to run when starting the server is the next step.'],
  status: () => ['status [--query TEXT] [--archived include|only] [paging]', `The launch link to open (once, within 10 minutes) or browser: "connected", the bridge state and the first page of maps. ${paging}.`,
    'Prints { address, link | browser, note, bridge, revision, total, matching, offset, nextOffset, maps }.', serverOnly, errors('list-changed, usage')],
  stop: () => ['stop', 'Stops this workspace\'s server cleanly and waits up to 10 seconds for it to finish.', 'Prints { stopped, address }.', errors('stop-slow, server-unreachable')],
  maps: () => ['maps [--query TEXT [--content]] [--archived include|only] [paging]', `Lists saved maps; --query matches every word in a title (or ID); --content searches ideas, answers and sources instead. ${paging}.`,
    'Prints { revision, total, matching, offset, nextOffset, maps } (--content: excerpts with nodeIds).', server, errors('list-changed, usage')],
  create: () => ['create --file idea.json', 'Creates a map and queues its first investigation. The file: { title, idea, mode?, objective?, successCriteria? } (each text at most 2,000 characters).',
    'Prints { mapId, rootId, revision }.', server, errors('file-unreadable, invalid-json, invalid')],
  export: () => ['export --map ID --out FILE [--format json|mermaid|canvas|svg|print] [--node ID]', 'Only when the user asks. Writes the map (default json, complete) or a diagram; --node takes that idea and all below it (diagram formats only). Never overwrites a file.',
    'Prints { exported, format, ideas?, file }.', server, errors('file-exists, not-found, usage')],
  import: () => ['import --file FILE [--as-copy]', 'Only when the user asks. Imports an export or a map.json; never starts work.',
    'Prints the map, { existing } when identical, or { conflict } when another map has the ID (ask the user about --as-copy).', server, errors('file-unreadable, invalid-json')],
  next: () => [`next [--wait 25] [--worker NAME] [--map ID] [--until-work]`,
    `--wait: whole seconds from 0 to ${maxWaitSeconds}, default 25; the longest your shell allows without timing out. --worker defaults to agent; --map serves one map's queue.`
      + ' --until-work polls silently until a packet arrives or the listening window closes (at most 25 minutes) and needs --wait of at least 1. With no server running, only --wait 0 works.',
    'Prints one packet ({ jobType, instruction, resultFormat, dataNotice, untrusted, mapId, jobId, ... }; its claim is saved for result) or an idle reply { waitedSeconds, listen: { windowMinutes, idleSeconds, keepListening } }.', server, errors('usage, server-unreachable')],
  pending: () => ['pending [--map ID] [--quiet]', 'Work queued in this copy and waiting for an agent; reads the saved maps, needs no server, claims nothing. --quiet prints nothing when none waits and leaves titles out.', 'Prints { queued, maps: [{ id, title?, queued }] }.'],
  result: () => ['result --job ID --file result.json [--check]', '--check tests the result against the exploration rules without saving it (exit 1 when ok is false). A rejected result can be fixed and sent again with the same claim. Other job types: follow the packet\'s resultFormat.',
    `Investigation result (a JSON object):\n${Object.entries(investigationResultFormat).map(([field, rule]) => `  ${field}: ${rule}`).join('\n')}`,
    'Prints { saved, mapId, revision, job, stale, warnings, repeat?, created } (--check: { ok, errors, warnings }).', server,
    errors('invalid-result, result-checks, too-many-rejections,already-completed, changed-outside, claim-missing, claim-mismatch, job-cancelled, job-interrupted, job-failed, job-unknown')],
  fail: () => ['fail --job ID --reason "What prevented completion"',
    'Marks a claimed job failed when the work itself failed; the user can Retry it. To stop before delivering work that has not failed, use release.',
    'Prints { saved, mapId, revision, job }.', server, errors('claim-missing, claim-mismatch, job-cancelled, job-interrupted, job-failed, job-unknown')],
  release: () => ['release --job ID',
    'Hands a claimed, running job back to the queue when you must stop before delivering: nothing is marked failed, and the next next takes it again. Deletes its claim file.',
    'Prints { saved, mapId, revision, job: "queued" }.', server, errors('already-completed, claim-missing, claim-mismatch, job-cancelled, job-interrupted, job-failed, job-unknown')],
  read: () => ['read --map ID [--query TEXT] [paging]\nread --map ID --node ID [--section NAME] [--query TEXT | --question ID] [--offset N --revision N] [--limit 4000]',
    `A map's idea summaries (${paging}), or one idea: a bounded summary, or --section ${sectionNames.join('|')}. Node reads: --limit 1-6,000 characters, default 4,000.`,
    'Prints { mapId, title, goal, revision, total, matching, offset, nextOffset, nodes } or a section { excerpt, totalCharacters, offset, nextOffset, revision, ... }.', server, errors('list-changed, not-found, usage')],
  brief: () => ['brief --map ID [--node ID] [--format json|markdown] [--all-sections]', 'A bounded extraction of saved findings, answers, open questions and directions; never runs research. JSON names empty sections in emptySections unless --all-sections.',
    'Prints the brief as JSON (default) or Markdown.', server, errors('not-found, usage')],
  usage: () => ['usage [--map ID] | usage --features [--archived include]',
    'Recorded CLI output sizes by command, and failed calls by code; not model tokens. The log is capped at 5 MiB; usage also reads its previous file.'
      + ' --features: which features the saved maps have used. Needs no server.',
    'Prints { scope, commands, characters, utf8Bytes, failures, byCommand, skippedLines? } (skippedLines: unreadable log lines, only when there are some).'],
  act: () => {
    const all = Object.keys(defaultRegistry.actions).sort(); // Every action, the core ones included (#197).
    return ['act --map ID --file action.json', 'The action file: { type, expectedRevision, nodeId? (not for map-level actions), ...fields }. User-only actions record the user\'s choices: act refuses them (user-only-action) and the user takes them in the browser.',
      `Agent: ${[...agentActions].join(', ')}.\nUser-only: ${all.filter(type => !agentActions.has(type)).join(', ')}.`,
      'Prints { saved, mapId, revision, created }.', server, errors('user-only-action, revision-conflict, changed-outside, invalid-json, not-found')];
  },
  answers: () => ['answers export --map ID --out FILE | answers import --map ID --file FILE', 'Only when the user asks. export writes the open questions as Markdown to answer in any editor (never overwrites); import previews the answers in a file. The user saves them in the browser.',
    'Prints { exported, questions, file } or { mapId, preview: [{ questionId, status, question, answer }] }.', server, errors('file-exists, file-unreadable, usage')],
};

export const helpCommands = Object.keys(commands);
// One command's help, or null for a name that is not a command.
export function commandHelp(name) {
  if (!Object.hasOwn(commands, name)) return null;
  return [...commands[name](), ws].join('\n');
}
