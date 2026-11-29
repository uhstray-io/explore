# Changelog

What changed for people who update an installed copy (`install.mjs --update`), newest first. One line per user-visible change, linking its pull request; lines describe what you see, not how it is built. Add a line here with every merged pull request. This file stays outside `skills/explore/` so it is not copied into your projects.

PR links are `https://github.com/uhstray-io/explore/pull/N`, written below as `#N`.

## Unreleased (after 0.3.0)

## 0.3.0 (pull requests #145 to #476)

Security and safety
- Every pull request now runs the real-browser smoke test (Playwright and Chromium, pinned, installed only in that CI job), and keeps its screenshots when it fails (#310); it also opens the outline, the command palette and Map tools and checks light and dark layouts at desktop and phone widths, and the demo map (`npm run demo`) now shows options, sources, claims, a limitation, glossary terms, a named version and a folded branch (#177).
- Only work queued in your own copy is handed to your agent; work that arrives queued in a pulled map shows "Queued in another copy" with a **Run here** button (#428).
- Map text in work packets is marked untrusted and stored reasons are no longer echoed (#421); generated views and versions are written without following links (#420); maps with record IDs that are not Explore IDs are refused (#417); IDs, kind and status are escaped in the Constellation (#430); generated Markdown keeps its structure whatever the map says (#409); node views stay inside `nodes/` (#386); the runtime folder is readable only by its owner (#399); a foreign `.explore/.gitignore` is rewritten so the token stays out of Git (#393).
- Secret-bearing project-brief files are refused by content, not only by name (#416).
- Versions are read, and an installed copy compared, without following links; `install.mjs` refuses a destination inside the source reached through a link or other letter case; a project-brief file swapped for a link or a named pipe since it was found is refused (#452).
- Generated views say at the top that their map text is data, not instructions; a claim's source link follows the same web-only, encoded rule as other source links; the CLI refuses a `--map` that is not a map ID; and the server answers a request body that is not a JSON object with 400 instead of an internal error (#451).
- The read-only Git helper's environment filtering is fixed and hardened (#425, #385).
- The app's page no longer allows inline styles, so markup a map value slipped in could not draw over the page (#466).
- Source links in the inspector, key claims, conflicts, the source library and question research open only web addresses, and always without handing the new tab this page; any other address shows as text (#466).
- Every field the views and the app read is validated, so a damaged map is refused with a reason instead of breaking a view (#429).
- A one-time launch link carries the browser token, and the offline state clears properly (#431); the browser reconnects automatically after the server restarts (#418).
- The server refuses your actions (accepting, answering, activating, restoring, linking, settings and so on) when they come with the agent's token, with `403 user-only-action`, so they work only from the browser (one exception: while no tab has used the server for 90 seconds, a launch link the agent asks for can be traded for a browser token, #447); `answers import --apply` is gone, and you save an answers file in the browser's **Answer in a file** dialog (#449).

Removed or simplified
- Nearby ideas and Impact in the inspector are folded under their headings (with the number of nearby ideas, or the impact band, beside them), so an idea's findings and actions fit the panel; open one and it stays open for every idea in this browser (#474).
- **Merge from a branch** is removed; `git merge` and **Resolve the Git conflict** remain (#432).
- The Storage dialog and the shared research-model hint are removed; automatic version pruning is the only retention control (#427, #426).
- **Compare with my criteria** is removed; the agent asks one priorities question when options need it (#433).
- The thought inbox and its agent sort are replaced by a **Jot a direction** field with a parent picker (#433).
- **Tidy my wording**, **Explain this question** and **Changes since a commit** are removed (#434).
- A node's premise is no longer printed three times in its Markdown (#395).
- **Try a different answer** is the one way to explore another answer beside the original, replacing "What if I'd answered differently?" and "Explore beside the original"; a hypothesis's outcome is now the answer to "What did the test show?" and **Record outcome** is removed (#436).
- **Start a discussion** and **Revise this premise** (**Explore a changed premise** once finished) move into the idea's ⋯ menu; the Discussion section shows only when an idea has a thread (#444).
- Asking someone to look at a branch is now a discussion **for** them: their reply takes it up, **Resolve** means done, and **Pass on** names someone else. The Assigned filter is gone; **Open discussions** marks threads for you. Requests in older maps show read-only in the Discussion section (#444).
- **Or look around an example** no longer saves a map into `ideas/`: the example opens read-only in your browser with a "nothing here is saved" banner, **Start your own**, and three pointers through answering, exploring and accepting. Example maps saved before still open (#463).

Working with your agent
- While your agent researches an idea on the open map, the top bar says "Researching: <idea>" with how many more are queued, and choosing it shows that idea. Agent settings in Connect your agent names each listening agent, about how many minutes are left in its listening window, and the server's address and Explore version (#466).
- Opt-in runner: start the server with `--runner .explore/runner.json` and queued work starts your agent's command when no agent is listening; the top bar shows Runner working, idle, paused or failed, and the agent dialog has **Stop runner**, which pauses it until you next change a map (#465).
- With no server running, `create`, `next --wait 0`, `result`, `fail`, `read`, `brief`, `maps`, `act`, `export`, `import` and `answers` run directly, holding the server lock for that one command and printing `"mode": "direct"`, so a host that cannot keep a process running can still explore; you open the app later to answer (#457).
- `server.mjs --detach` starts the server in the background and returns once it is ready, `cli.mjs stop` stops it cleanly, and `doctor` offers the start command only when starting is the next step (#443).
- CLI errors are JSON with a code and one recovery step; a stopped server, an invalid claim and a mistyped option each say what happened (#443).
- An agent waiting with `next --wait` gets newly queued work as soon as it is saved, instead of up to half a second later, and stops waiting at once when it disconnects or the server stops (#467).
- `install.mjs` copies only the skill's own files, and gains `--status` (installed version per host), `--dry-run` (what an install or update would change) and `--uninstall` (moves the copy to the backups and removes the Stop hook) (#467).
- `next` waits up to 300 seconds and 25 by default; `act` and `result` print the IDs they created; claim files are removed once their job is delivered (#443).
- Research an agent finished while the server restarted can still be delivered when nothing it read changed (#443).
- `next --until-work` keeps waiting silently until work arrives or your listening window closes, so a host that wakes on a finished background command (Claude Code) listens without idle turns. It exits with the idle reply after 25 minutes at most, under Claude Code's 30-minute limit for a background command, and needs `--wait` of at least 1 (#449).
- `cli.mjs act` sends only the agent's own actions (suggest, fork-revision, cancel, cancel-job, position); anything else, such as accept, answer or activate, is refused with `user-only-action` and left to you in the browser (#449).
- `install.mjs --target DIR` installs into any skills folder, including user-level ones (#443).
- `cli.mjs release` hands a claimed job back to the queue when your agent must stop early, without marking it failed; the inspector and `doctor` show which agent has claimed running work and for how long; old claim files are cleaned up; and after ten refused results in a row your agent is told to `fail` instead of resending (#460).
- The CLI usage log is capped at 5 MiB, and every "read a section" hint lists the sections `read` accepts (#460).
- The guidance benchmark keeps every field it scores, fails a run that tried an action only you take, shows rounds and packet sizes when comparing, and has new cases for search privacy, an indirect injection, a goal with a stopping point and Help me answer (#460).

Map tools and history
- **Map tools** is a short list of rows under Review, Write up and Share, each opening its own dialog with a **← Map tools** button; tools that cannot apply yet are hidden with a one-line note, and **Project brief** moved there from the tools row (#446).
- **Growth history** and **Versions** are one **History** panel: a slider over the saved versions, with the growth steps from before the first version labelled "Additions only"; Escape or Return to live closes it and returns focus to the History button (#446).
- Each version in History names the idea it changed, for example "Agent result · Photos in low-connectivity areas", or "2 ideas"; versions saved earlier keep their old labels (#446).
- An assumption you keep from **Review my answers** (an untested or hidden assumption) shows in the Assumptions register under "From a review you kept", and in the map brief; one whose answers changed since says it may no longer apply (#446).
- The command palette (Ctrl+K) offers every Map tools tool that applies to the open map, plus **Usage** and **Import a map** (#446).
- Map tools' dialogs load the first time you open them, so one that fails to load says so and the rest of the app keeps working (#446).

Small fixes around the map
- An idea's inspector shows what the agent found first, then what you can do, then where the idea sits; Impact is left out when changing the idea affects no other idea (#463).
- One vocabulary throughout the app, listed in `CONTEXT.md`: New map, Needs your answer, suggested idea, **Project context** (was Project brief), the **Stress-test** mode (was Challenge) and **Bring back** for a dismissed question (#463).
- Opening a map works again in the browser; it failed with "Illegal invocation" since History became one panel (#455).
- The Maps rail no longer says "Saved in this repo" for every map; the map heading's Git label is the one place that says where a map is saved (#455).
- After the last answer, a dismissal or Save for later, Explore says the branch will continue only when an agent is listening; otherwise it says the branch is queued until you connect one (#455).
- Explore follows your system's light or dark setting until you press **Dark mode**, and only that press is remembered; the button and the command palette now both call it Dark mode, with its state (#455).
- Decision ideas are drawn with ◆ instead of ✓, so ✓ only ever means an accepted finding (#455).
- An idea's Impact band says the count behind it and where the next band starts, for example "Low impact (4 ideas affected, not counting suggestions; medium starts at 5, or at 1 through dependencies)"; the high band says its own threshold, "high from 20, or 5 through dependencies" (#455).
- In the Map brief and Branch brief, each item's title opens that idea; the raw record IDs are gone from the dialog and stay in the copied or downloaded Markdown (#455).
- Escape in the Maps rail closes it and puts focus back on **☷ Maps**; Escape in a map's ⋯ menu closes only the menu (#455).
- After you save the last open answer, focus moves to that saved answer instead of the whole inspector (#455).
- Screen readers hear when your agent's results arrive while the tab is open, for example "Battery has a question for you"; results a few seconds apart are one message (#455).
- **Find an idea** and the command palette also find words in an idea's findings, questions, answers and sources; title matches come first, and other matches say where they matched (#455).
- **Connect your agent** leads with the prompt and **Copy prompt**; how long the agent keeps listening and background notifications are folded under **Agent settings**, and the prompt uses the page's own words ("the branches I chose to explore", "the Explore CLI") (#455).
- A map opens showing all of its ideas when they fit at 60% or more; a larger map, or a link to a particular idea, still opens centred on that idea (#455).
- "Queued safely" no longer floats over the bottom of the map: it is a status line above the canvas with a **Connect your agent** button (#455).
- The first Tab shows **Skip to the map** and **Skip to the selected idea**, and the top bar is a banner landmark outside the main content (#455).
- The home screen shows **Continue exploring** with up to six of your maps (pinned first, then the most recently changed), each with its ideas, answers waiting and last change; the "Give an idea room to grow" hero is for an empty workspace. While maps load, the page says "Opening your workspace…" instead of showing the hero (#455).

Canvas and appearance
- The page switches between its phone, tablet and desktop layouts at 700 px and 1100 px only; between 900 px and 1150 px wide the rail, inspector, legend and welcome page now take their tablet sizes, and nothing changes at other widths (#220).
- **Aa** in the zoom bar switches the canvas between labelling every idea and only the selected one; it is a shared setting in `ideas/settings.json`, so everyone who opens the repo sees the same. **Symbols** beside the legend says what each kind's symbol and each corner mark mean, the selected idea's caption always shows above its neighbours, and the starting idea's caption has a backdrop like the others (#466).
- The canvas is taller: the top bar is slimmer, a two-line map title sits beside Jot a direction, and the legend, the keys and the zoom with Focus selected (◎) share one bar under the canvas. Disabled buttons show a not-allowed cursor instead of a busy one, and Project brief items no longer restyle the Map brief (#466).
- Workspace tool buttons keep their label on one line at tablet widths (#466).
- Canvas keys outside text fields: **+**, **−**, **0** and **F** zoom, fit the map and focus the selected idea, and the command palette lists them. **Ctrl+Z** or **⌘Z**, or ↶ beside the save status, opens the undo of your last change with Undo ready. **F2** or **Rename…** renames a suggested idea (an explored one keeps its title), and ⟲ **Reset layout** returns every idea to its automatic place for everyone, after asking (#466).
- Scrolling or a two-finger trackpad swipe pans the canvas; Ctrl or ⌘ with the wheel, a trackpad pinch and two fingers on a touch screen zoom at that point. A click on a dialog's backdrop closes it unless it holds text you typed, the command palette has a Close button, Escape hides the Git status detail and a tap shows it, and outline glyphs and minimap dots are drawn in a darker grey that reads on every background (#466).
- Large maps lay out about ten times faster: 2,000 ideas take under 200 ms instead of over 2 seconds, so the page no longer freezes when a result arrives (#459).
- Ideas already on the canvas stay where they are when a result adds new ones; only the new ideas are placed. Reopening a map can show a different arrangement once (#459).
- The app loads one stylesheet, `app.css`, instead of two that overrode each other; nothing looks different (#459).
- Dragging an idea on a large map stays smooth: only its own connections are redrawn as it moves (#459).
- Input, button and filter borders and unexplored ideas are drawn in a darker colour, and muted text is darker in the light theme, so both meet WCAG contrast (#461).
- Interface text is larger (nothing below 12 px, findings at 14 px) and follows your browser's font-size setting; on a phone the top bar drops the "Explore /" breadcrumb so its buttons fit (#461).
- Every idea on the canvas has a caption at the default zoom, cut to 28 characters; where two captions would overlap, or a caption would cover another idea, the one farther from the selected idea is hidden. Zoomed far out, only the map's own caption shows (#461).
- The canvas gets more of the screen (527 px instead of about 400 on a 1440×900 laptop): the progress filters are one row of chips beside Find an idea, a chip showing 0 is hidden except Needs your answer, Queued and Unexplored, More filters ends that row, Focus selected idea and the "Queued safely" line with **Connect your agent** sit in the canvas toolbar, and on wide screens Jot a direction moves up beside the map title (#461).
- The canvas is one Tab stop, on the selected idea: arrow keys move to the parent (Up), first child (Down) and siblings (Left, Right), Home to the starting idea, skipping folded ideas, and the view follows; Alt with the arrows still moves an idea (#461).
- Screen readers announce the canvas as a map named "Constellation" with its keys as the description, and the selected idea as current instead of a pressed toggle (#461).
- On a phone, tapping an idea or choosing one from a list scrolls its inspector into view; **↑ Back to map**, or Escape in the inspector, returns to the idea on the canvas, and the inspector no longer sits under the canvas's toolbar (#461).
- The README and the welcome screen name the supported browsers (Chrome and Edge 111, Firefox 121, Safari 16.2 or later); in a browser where the app cannot start, the connection label says so, with the first error, instead of "Checking connection" forever (#461).
- Hovering or focusing an idea whose whole title already shows under it no longer covers its neighbours with a tooltip repeating that title (#461).

Fixes
- The canvas updates its ideas in place instead of redrawing all of them on every change: on a 1,000-idea map a redraw takes about 17 ms instead of about 75 ms, the researching pulse no longer restarts and hover stays put; while the outline shows, the canvas waits (#469).
- A message raised while a dialog is open, such as a failed save in Agent settings, now shows above the dialog instead of blurred under its backdrop (#469).
- A background update no longer closes an open ⋯ menu in the inspector, collapses Saved for later, Dismissed, Why? or Show what changed, or wipes a Bad question reason or a re-explore premise you are typing; saving a form without a submit click and refocusing a connection's select no longer throw; maps removed from the workspace no longer leave their Since you were last here marker in the browser (#466).
- Restoring or undoing to a version with a different map title or original idea now says so in its preview ("renames the map", "changes the original idea"); before, it could say it changed nothing (#458).
- An internal error in the server answers with "Something went wrong in Explore. See the server log." and code `internal` instead of a JavaScript message, and refusals of an answer carry a code such as `completed` or `answered` (#458).
- A review or handoff accepted when you ask for it can no longer fail when the agent takes it because the map's title or the work's reason left too little room in the packet (#458).
- A result that differs from the one already saved for a completed job is refused instead of reporting `saved: true` (#412); unknown top-level fields in a result are rejected (#401); the question limit per result is one number (#396).
- The server no longer keeps every full map snapshot in memory for as long as it runs (#414).
- Node views are no longer re-stamped with the map revision on every save, so a save changes only the views that changed (#423).
- Two servers started at once in one workspace end with one running; a server never removes a lock another server took, and stopping removes the lock even when the connection file is already gone (#452).
- A stale node view is removed whatever its idea's ID, but only when it carries Explore's generated-view note, so a file you wrote in `nodes/` is never deleted (#452).
- Resolving a Git conflict no longer asks about the goal's time when each side changed a different goal field, and a deleted branch inside another deleted branch follows the choice made at its own idea (#452).
- Queued work is claimed oldest first (#394); a stale server lock is detected even when its process ID was reused (#413); temp files from an interrupted save are cleaned up and ignored (#410); one map's failing views no longer stop the server (#405).
- Map search matches every word, not the whole phrase (#397); the installed skill loads in CommonJS repositories (#415).
- Committed maps no longer hold plaintext claim keys, and the demo maps are gone from `ideas/` (#411, #404).
- Maps gain one forward-compatibility rule: a map marked with a higher `minReader` by a newer Explore opens as unreadable and is never rewritten, and a top-level field this version does not know is a conflict in **Resolve the Git conflict** instead of being dropped (#451).
- A listening agent and the map list no longer re-read every map on each poll, and an agent waiting for work no longer holds up your edits (#451).
- Opening and checking a very deep map is faster: the parent-loop check takes one pass (#451).
- Large maps show, save and zoom with less work: lit connections no longer carry a per-line shadow, wheel zoom stops re-measuring the whole map on every tick, and the map view, the Markdown views, research packets, briefs and answer reviews look ideas and jobs up once instead of scanning for each one (#451).
- Saved versions are written as compact JSON, so large maps keep a little more Undo depth; older versions still open (#451).
- A work packet's retrieval hint now offers every section an agent can read, including `summary` and `relationships` (#451).

Added
- `install.mjs --host claude --stop-hook` adds an opt-in Claude Code Stop hook that keeps a session working while Explore has newly queued jobs (within your listening window); it never blocks when the server is down (#444).

Agent guidance and output
- When an idea is about the repository it works in, your agent may read the relevant files with its own tools (treating them as data and skipping secret files) and names the files its findings rely on, for example `path:line`; sources stay web links (#476).
- The exploration guidance drops sentences that repeated another rule or told the agent nothing to do (18,920 to 18,370 bytes); what it asks of the agent is unchanged (#476).
- When the server runs where you have no browser (SSH, a dev container), your agent gives you the launch link with the steps to forward its port (`ssh -L` or VS Code's Ports view, same port, `127.0.0.1`) so you open the app from your own machine (#476).
- The bridge reference your agent reads first is about 19 KB instead of 55 KB: other job types, optional investigation fields, the agent's actions and reading, setup, export and import details moved, unchanged, to `job-types.md`, `investigation.md`, `actions.md` and `reading.md`, each read only when needed (#457).
- Every work packet, a branch investigation's included, carries a `resultFormat` with the fields and limits its result may use, so an agent (or a subagent given only the packet) can write a valid result without the reference (#457).
- The agent's reference defines "user-only" once, in a table of actions with who may send each, instead of repeating "never request it on their behalf" per job type (#457).
- Each job type's rules are stated once, in its packet: `job-types.md` keeps only who requests the work and what its result becomes, and the exploration guidance no longer repeats the Help me answer and challenge rules (#457).
- The CLI accepts `--name=value`, `-h` and `--file -` (standard input), reads JSON files saved with a byte order mark (Windows PowerShell 5.1), says when something other than Explore answers on the recorded port, skips a damaged line in the usage log, and counts a `result --check` that finds problems as a failed call (#457).
- Your agent writes its result and action files to `.explore/drafts/` and deletes each once delivered (or pipes it with `--file -`), so drafts never land in your project or a commit (#457).
- `cli.mjs help COMMAND` (or `COMMAND --help`) prints that command's options with defaults and ranges, what it prints and its error codes; `result --help` gives the investigation result format and `act --help` every action with who may send it (#457).
- `usage` counts failed CLI calls by error code beside the output sizes, and the guidance benchmark reports which host ran each case, the guidance and CLI output sizes and failed calls, as information beside its scores (#445).
- `result --check` lists every structural problem in a result at once, each with its field (`questions[0].why`, `sources[0].stance`), instead of stopping at the first one, and delivery refuses with the same list (#445).
- `pending` lists work queued here and waiting for an agent without claiming it or needing the server; your agent runs it before ending its turn, and a Claude Code prompt hook can run `pending --quiet` to remind it at your next message (#445).
- `brief` prints empty sections once, by id, instead of in full (`--all-sections` prints them all), and `maps` and `status` leave out each map's fingerprint (#445).
- An investigation's instruction carries only the clauses that apply to the branch, so a new map's first one is under 600 characters instead of about 1,800 (#445).
- The skill's description leads with "Persistent mind map" and names a pasted map or idea reference, so hosts load it for your maps rather than for "explore this repo" (#445).
- The skill's instructions are shorter: sentences that never changed what the agent does are gone, the example worker name is `<your-host-name>` rather than `codex`, and an idle poll says "No work is waiting" (#445).
- Investigation packets no longer carry each idea's absolute file path, so more of the map's context fits in what your agent is sent (#445).
- The brief's hand-off line now tells the agent to ask you the pending questions and record only your words, instead of "answer pending questions" (#445).

Project
- Explore now requires Node.js 22 or later (Node 20 reached end of life on 2026-04-30): `doctor`, the install message and the docs say 22, and CI tests Node 22, 24 and 26 (#474).
- The version is 0.3.0, and a pull request that changes the skill package must raise it, so `install.mjs --update` and `doctor` can tell one release from the next (#474).
- Every pull request type-checks the skill with TypeScript (pinned, installed only in that CI job); files that do not pass yet start with `// @ts-nocheck` and are listed in #475 (#474).
- In this repository, `npm start` runs the isolated demo under `.test-output/` and leaves the committed maps alone; the real server on this repository's `ideas/` is `npm run start:maps` (#476).
- The README is down to what Explore is, requirements, trying it, installing, host support, sharing, validating and where to read more (22,965 to about 5,300 bytes); the app walkthrough, the runner and the install details moved unchanged to `docs/using-the-app.md`, `docs/runner.md` and `docs/install.md` (#476).
- `app.js` only wires the page together: the inspector, the poll and change queue, routing, selection, the canvas view, pointer and camera, the overview, Find an idea, ⋯ menus, Git status and the create dialog are modules that tests import instead of cutting code out of `app.js`; nothing you see changes (#469). The page's state declares every field in one sealed object, and leaving a map clears one list of them (#469).
- `store.mjs` is split into map rules, investigation, view files, startup and settings modules, every map action (the core ones included) is a registry entry that no feature can silently replace, and the server's API is one route table; nothing you see changes, except that a merge request for an ID that is not a map is refused as "Map not found" (#462).
- `docs/mcp-evaluation.md` compares a dependency-free MCP front end with staying CLI-only, and recommends staying CLI-only until a host test shows fewer failed deliveries (#457).
- `node scripts/check.mjs` fails on an imported name a module never uses; the dead exports, unused imports and misplaced comments it and the review found are gone (#451).
- The server serves, and `doctor` checks, exactly the browser files the page loads, found from `index.html` and its imports instead of two hand-kept lists; `doctor` now also checks the favicon (#459).
- Every HTML helper escapes its own fields with one shared escape, page clicks go through one registry that refuses two features claiming the same control, and `workspace-view.js` is split into modules named for what they hold, so no server script loads inspector HTML (#463).
- The repository is licensed under MIT, with a copy of the license in the skill package (#440).
- Tests write their scratch files to one folder per run that is removed when the run passes, and `npm test` runs them through a single script (#441).
- The guidance benchmark is optional tooling (#382); continuous integration runs on Linux and Windows (#383); `SECURITY.md` points to private vulnerability reporting (#384).

## 0.2.0 (pull requests #72 to #144)

Sharing a map through Git
- Outside changes from `git pull` are adopted safely, and one unreadable map no longer stops the server (#74).
- Answers and acceptances carry the Git name of who made them (#75); claim keys stay out of shared map files (#85).
- Map files merge across Git branches record by record (#143).
- The heading of an open map says whether it is committed in Git (#94).
- Share chosen ideas as a read-only viewer file (#107).
- Export a complete map and import it elsewhere without overwriting anything (#91); export as Mermaid, JSON Canvas, SVG or a printable page (#105).
- Validate map files without the server, with a CI example (#88).

Versions and recovery
- Version history in the repo, with undo, restore and checkpoints (#76); restore one branch from a saved version (#106); restart a finished branch from a changed answer (#84).
- Recover a damaged map from its saved versions (#109).
- Summarise what changed since a Git commit (#104).
- Storage overview and history cleanup (#101).

Installing and diagnosing
- The skill has a version and `install.mjs --update` swaps safely, keeping a backup (#90).
- `doctor` produces a redacted support report (#92); usage across all saved maps (#108).

Questions and answers
- One question at a time (#81); rate, regenerate or dismiss a question (#80); how sure you are of an answer, and questions that can wait (#77); change a saved answer, with changes explored on finished branches (#82).
- **Help me answer** researches a question into options (#95); the earlier result is offered again when nothing it used changed (#131); explain a question without answering it (#93).
- How much each question matters, and why (#87); suggest the next question (#117); answer open questions in a Markdown file and import them (#129); relevant answers from elsewhere on the map (#137).
- Check saved answers for tensions as a map-wide review (#79); challenge decisions with hypotheses you keep or dismiss (#135).

Evidence and analysis
- Claims linked to evidence (#121); conflicts and evidence gaps (#115); a map-wide source library (#127); an assumptions register (#128); hypothesis ideas (#130); a map glossary (#118).
- Compare options and get a recommendation (#78), or with your own criteria (#132); review flagged findings one at a time (#83).
- Dependencies you add yourself (#102); impact level and critical paths (#126); mode, objective and success criteria (#124).
- Topic profiles for research guidance (#111); private details kept out of web searches (#113); results are checked against the exploration rules (#96).
- What-if alternatives beside the original (#142); a reviewed project brief (#141).

Working with others
- Comment threads (#140); assign a branch to someone (#139).
- An implementation handoff (#138); a lightweight ADR saved only when you save it (#134), and the full ADR process (#144).

Navigating and tidying
- Link to an idea from anywhere and open such links (#89); outline view (#122); command palette (#120); collapse and focus branches (#125); minimap and zoom detail levels (#123); more map filters (#114); pin reference answers (#112); pin, archive and search all maps (#103).
- Show what happened since you were last here (#99); alert when a result arrives in the background (#100); choose how long the agent keeps listening (#97); tidy my wording (#98); a thought inbox (#133); let the user say when a branch is done (#110); a separate research model (#116).

Foundations and project
- Job types, map-level work and shared settings (#73); the roadmap decisions and agent rules (#72); agents merge reviewed work into `main` (#86).
- An exploration benchmark with fixed cases, a rubric and prepare, collect and compare commands (#136).
- The brief dialog and map import moved out of `app.js` (#119); no change you see.
