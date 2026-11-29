# Roadmap and decisions

The owner's decisions that still steer work. The GitHub issues on [uhstray-io/explore](https://github.com/uhstray-io/explore/issues) are the spec for each feature; where a decision below disagrees with an issue's older text, the decision wins. An owner decision goes here; an implementation choice goes in the pull request body and, where it binds future work, in the code comment or reference file it governs. Which feature lives where is in [the feature index](features.md), where new controls go is in `AGENTS.md`, and dated records are in [the history folder](history/README.md).

## Where the plan lives

- Work comes from open issues. Titles carry a short planning ID, such as `B9: Help me answer`; the feature index maps each ID to its feature and files. The issue format and the label scheme live in [the issue template](../.github/ISSUE_TEMPLATE/feature.md).
- A whole-project review on 2026-11-28 filed improvement issues #178–#375, tracked in [#376](https://github.com/uhstray-io/explore/issues/376) (labels `Opus 5.5` and `project feedback`; titles carry finding IDs such as `SEC-3`). Another review filed #145–#177 the same day (label `Gemini for Neon`), and #376 maps where the two overlap. The owner's decisions on both are under [Decisions from the 2026-11-28 review](#decisions-from-the-2026-11-28-review). Each open issue in #145–#375 has a **Depends on** line naming what must close first: pick an issue whose dependencies are closed.
- Only behaviour was adapted from the owner's GitHub Copilot plugin, [Copilot Explore](https://github.com/AndrewGodlewsky/Copilot-Explore). The owner dislikes its UI, so UI work follows the Constellation design in `skills/explore/assets/`.
- **Changes with #358's second phase (decided 2026-11-28): an opt-in per-machine runner may start an agent.** Copilot Explore starts its own model sessions; Explore cannot. Every AI feature is therefore a job type in the existing queue (`cli.mjs next`) and runs only while an agent is listening.

## Decisions made with the owner (2026-11-27)

The owner settled every open decision on 2026-11-27. Where an issue body still describes the earlier design, these decisions win until the issue is edited.

### Product rules

- **Changes with #181 (decided 2026-11-28): `.explore/` also holds the ledger of work queued in this copy.** **Everything about an exploration lives in the repo.** Maps, version history, positions, settings, and pin and archive state are committed, so anyone who clones or pulls gets the same experience and can continue any finished or half-finished map. "Multiplayer" means taking turns through Git; #33 handles parallel edits. Only the server token and connection, the server lock, and live job claim keys stay in `.explore/`, because they are credentials or live process state that nobody else can use.
- **The tree is simple and frictionless.** There are no approval steps. Actions start once the user chooses them. Each question, finding or idea has one ⋯ menu for secondary actions. Advanced options stay out of the way.

### Decisions

| # | Issue | Decision | Reason |
|---|---|---|---|
| 1 | E1 #20 | Version history lives in the repo at `ideas/<map-id>/versions/`, one uniquely named file per version, stored compactly. Retention tidies the folder; Git keeps everything committed. After a merge, Undo means "undo my latest change". | The next person must be able to undo, restore and recover. One file per version merges without conflicts. |
| 2 | E1 #20 | A restore may reopen a finished branch. The preview lists every branch it reopens. Restore never starts research. | Undo that refuses the most common case (right after a result) is not undo. The restore can itself be undone. |
| 3 | Z2 #60 | Restart branch is allowed, with a preview, a confirmation and a named checkpoint first. | It keeps the map clean when an early answer was wrong, and the checkpoint makes it recoverable for everyone. |
| 4 | H8 #37 | Positions stay in `map.json` and are shared. Only claim keys move out. The worker label stays in the map. | Layouts must be the same for everyone. Claim keys only work with one machine's server. |
| 5 | B7 #7 | Questions appear without an approval step. Each has a ⋯ menu: Good or Bad question (with an optional "why"), Regenerate, Dismiss. Ratings are stored in the map and sent to the agent. Dismissing the last open question continues the branch. Reword and Keep are dropped. | Approving every question adds friction. Feedback still reaches the agent. |
| 5b | new issue | The inspector shows the current batch one question at a time ("Question 1 of 3"). Answering moves to the next. The branch continues after the batch. The agent keeps batches small. | It feels like a conversation without throwing away agent work: answering while the agent runs makes its result stale (`store.mjs:345-349`). |
| 6 | B8 #8 | Changing an answer re-runs the branch automatically, with a small "Save without re-running" link for typo fixes. | People edit answers because they changed their mind. |
| 6b | B8 #8, Z2 #60 | **Partly superseded on 2026-11-28 by #353: beside the original becomes a sibling (`fork-alternative`), which flags the original's findings only when chosen as the current direction.** On a finished branch, "Change answer" asks whether to explore the new answer beside the original (preselected) or restart. Either starts straight away. "Explore a changed premise" also starts straight away. | One action does one job. The choice in the dialog is the user's go-ahead. |
| 7 | D3 #18 | Flagged findings get Still holds, No longer relevant and Re-explore in the ⋯ menu, plus a one-at-a-time "Review flagged" walk-through. Re-explore starts straight away. | Flags on finished branches can be resolved at all. Re-checking with the agent can be added later. |
| F1 | X1 #1, K1 #49, Z5 #63 | **For Z5, superseded on 2026-11-28 by #372: the research-model hint is removed.** Settings are shared by the repo in `ideas/settings.json`, the same for everyone. | Everyone who opens the repo gets the same experience. |
| — | I1 #39 | Pin and archive state is shared in the repo. | Follows from F1. |
| F2 | H5 #34 | Contributions are attributed by Git name (`git config user.name`). The email is never stored. There is no local file. | It needs no setup, and the name matches the commits that share the map. |
| F3 | B1 #3 | Answering stays type-then-Save. A saved answer carries a small Tentative, Decided or Assumption label. Not relevant becomes Dismiss, Need evidence becomes Help me answer (#10), and Revisit later becomes "Answer later" in the ⋯ menu. | Six choices on every answer is friction, and three of them duplicated other actions. |
| F4 | B2 #4, B4 #6, B9 #10, Z3 #61 | **Partly superseded on 2026-11-28: Tidy my wording is removed (#363, done: it queued a job for punctuation that an agent does not need, and an old map's requests are cancelled and their drafts dropped when it loads), and Explain this question becomes a gloss written when the question is asked (#364, done: the explanation arrives at once with no queued job; an old map's finished explanations stay read-only under their question and its queued ones are cancelled when it loads).** The question box keeps only the question, an importance label with a "Why?" link (with the question's gloss, if any), the answer box and Save. The ⋯ menu, in order: Help me answer, Answer later, Regenerate, Dismiss, Good or Bad question. | Every extra is one click away in one place, and two overlaps disappear. |

## Decisions from the 2026-11-28 review

On 2026-11-28 the owner decided each `changes-invariant` issue from the whole-project review (tracker #376), five further judgement calls from it (#350, #362, #351, #352 and #368), the questions only the owner could answer, and how the other review's issues (#145–#177) fit those decisions, choosing between options with their trade-offs. Each issue's "Owner decision" section (for #237, #276 and #307, its "Owner decision" bullet; for #145–#177, the "Owner decisions affecting this issue" section, or the closing comment of the six closed ones) has the detail and wins where the rest of the issue differs. The earlier entries these supersede are marked above.

| Issue | Decision | Reason |
|---|---|---|
| #181 SEC-5 | Only work queued in this copy runs. A local ledger, `.explore/queued.json`, records it. Work that arrives queued in a pulled `map.json` shows "Queued in another copy" with one **Run here** button. | A collaborator's commit must not choose what your agent researches or which files it reads. |
| #273 AGENT-8 | A job interrupted by a server restart can still deliver when its claim matches, nothing it read has changed, the branch is not completed and no newer job for it is queued or running; otherwise it is refused with `job-interrupted`. Nothing is re-queued automatically. | Otherwise, hosts that kill background processes throw away finished research. |
| #358 PRODUCT-23 | Staged. First #277, #278, #284 and #366: better waiting and hooks, with the invariant unchanged (#285 is an evaluation only). Then the opt-in per-machine runner. | Fix most of the stalled-loop problem at low risk before Explore ever starts an agent. |
| #356 PRODUCT-9 | Remove Merge from a branch; keep `git merge` and Resolve the Git conflict. Land #193 before or with this issue. | The two methods interfered, and Git is how maps are shared. |
| #355 PRODUCT-7 | Remove the full ADR process (F6). #213 and #232 are moot and closed. The other review's #160 covers the same ground as #355 and #360. | It is the largest feature, it is unused, and it writes into the project. |
| #360 PRODUCT-8 | The decision record becomes a handoff format with Copy and Download, so the app writes nothing outside `ideas/` and `.explore/`. Lands after #355. | It duplicated the handoff, and writing files brought rollback rules. |
| #196 CORE-5 | Add the test that classifies every top-level key, and fix the drifted previews, now, in a PR that says `Refs #196`. Build the shared block table after #355, #360, #356, #365 and #371 land, in a PR that says `Closes #196`. | The lists have already drifted, and several blocks are about to disappear. |
| #361 PRODUCT-10 | One History panel over saved versions, with growth steps only before the first version. #238 and #250 are folded in and closed. | Two time-travel tools answered one question. |
| #353 PRODUCT-4 | **Try a different answer** (`fork-alternative`, a sibling) replaces What if I'd answered differently? and Explore beside the original. Choosing it as the current direction flags what rested on the original answer. On an unfinished branch, Change answer still re-runs in place. | Users should not have to tell "I changed my mind" from "I wonder" up front. |
| #354 PRODUCT-5 | Check answers and Challenge decisions become one **Review my answers** tool with two lenses. | They were already one job in the code. |
| #363 PRODUCT-12 | Remove Tidy my wording. | It queued a job for punctuation that an agent does not need. |
| #364 PRODUCT-13 | Replace Explain this question with an optional gloss written when the question is asked. | The explanation arrives at once, with no queued job. |
| #369 PRODUCT-14 | A hypothesis outcome is the answer to "What did the test show?"; Record outcome is removed. Lands after #353. | Answers already flag what depends on them. |
| #365 PRODUCT-15 | Assignments fold into discussions: a request is a thread for someone. | The two people blocks were nearly identical. |
| #370 PRODUCT-16 | Remove Compare with my criteria. The agent asks one priorities question when options need it. | Priorities belong in answers, which already re-run the branch. |
| #371 PRODUCT-17 | Replace the inbox and its agent sort with a Jot a direction field and a parent picker. | Capture stays instant and needs no agent. |
| #372 PRODUCT-18 | Remove the shared research-model hint. | Model names are host-specific, and the repo serves any host. |
| #350 PRODUCT-1 | Replace the Usage dialog with a per-feature table built from each map's events and jobs, with `usage --features` in the CLI. Nothing leaves the machine. | Later keep-or-cut decisions need evidence of use, which structure counts cannot give. |
| #362 PRODUCT-11 | Remove the Storage dialog; automatic pruning (`versionLimits`) is the only retention control. | Retention is already bounded, and deleting committed versions does not shrink the repository. |
| #351 PRODUCT-2 | Map tools becomes a grouped launcher (Review, Write up, Share and Git) of one-line rows, each opening its own dialog. Tools that cannot apply are hidden, with a one-line note in their place. Project brief moves into Write up. Resolve the Git conflict stays in the Recover dialog, since a map with conflict markers cannot be opened. It can land before or after the removals; whichever lands second adds or deletes the affected row. | Nine rows remain after the cuts, and a 2.5-screen drawer buried the core review. |
| #352 PRODUCT-3 | Start a discussion and Revise this premise (Explore a changed premise once finished) move into the idea's ⋯ menu, and the Discussion section shows only when the idea has a thread or its form is open. Add a direction stays inline. If this lands before #365, Ask someone to look at this branch moves into the menu as its own item until #365 folds it in. | Every inspector gets shorter, following one ⋯ menu per item. |
| #368 PRODUCT-25 | Deferred: start only once #355, #360, #356, #365, #371, #363, #364, #370, #372 and #362 are closed, then re-measure the package and recommend whether to build, shrink or close it. | The cuts remove or fold several add-on features (merge, the ADR process, assignments, Storage), so the size case must be measured again. |
| #323 HYGIENE-1 | License the repository under MIT, copyright Andrew Godlewsky, with a copy of the license in `skills/explore/`. | The package is meant to be copied into other repositories, which needs a license. |
| #346 HYGIENE-28 | Add `SECURITY.md`, pointing reporters to GitHub's private vulnerability reporting (turned on 2026-11-28) instead of public issues. | Reporters need a private channel and a stated security boundary. |
| #331 HYGIENE-13 | Delete the demo and QA fixture maps from `ideas/` as plain files, without loading them through the app, CLI or Store, in a commit of their own. | `ideas/` is not for tests, and every clone opens with them. |
| #339 HYGIENE-14 | After #331, an agent saves `map-3e4d4390` once through the Store, with no content change, and commits only that folder. If the diff changes the owner's ideas, answers or findings, it stops and reports instead. | It removes the last plaintext claim key and the pre-rename views. |
| #310 TEST-12 | Approved: Playwright and Chromium in CI only, pinned exactly, on pull requests, and never in `package.json` or the skill. Lands after #301 and #302. | The browser smoke test went stale while it ran only by hand. |
| #320 TEST-23 | Approved: TypeScript `--checkJs`, pinned exactly, as a CI step and a documented optional local `npx` command, and never in `check.mjs`, `package.json` or the skill. Starts after #198, #214, #350 and #364. | It catches typos on code paths no test runs, and waiting keeps the first run off code that is about to go. |
| #285 AGENT-17 | A design note only, comparing a dependency-free MCP server with staying CLI-only. The official SDK is out of scope. | It informs a later choice and keeps the skill dependency-free. |
| #305 TEST-7 | The committed `01-constellation.html` is the snapshot. Record its LF hash and check both snapshots' hashes. | Git has only that version, and a recorded hash that nothing checks is not a check. |
| #340 HYGIENE-16 | Local tickets 12 and 13 are accepted as done. Ticket 11 and the live host trials become GitHub issues. | Open work belongs where the next issue is picked. |
| #237 UX-9 | Waits for #352 and does only the reorder into bands and the empty-state rule. Its size targets are measured on the panel #352 leaves, so #352's menu moves count toward them. | Both edit the inspector, and the targets should describe the final panel. |
| #276 AGENT-11 | The 8 KB cut is measured from bridge.md plus job-types.md on `main` when this issue starts, so bytes the removals delete do not count. If one place per rule saves less, the PR reports the measured saving instead of cutting rules to reach 8 KB, and the owner decides. | The goal is less duplication in the guidance that stays. |
| #307 TEST-9 | After #356, time `merge.test.mjs` again (the median of three runs). Under 25 s closes the issue with the numbers and no other change; otherwise, split the remaining tests, build the Git fixture once and use async `execFile`. | #356 deletes 14 of its 36 tests, the branch-mode and `merged`-record ones, which may fix the time on its own. |
| #145–#177 (the other review) | Where a Gemini issue and an Opus issue cover the same change, work from the Opus issue. Where they propose different solutions to one problem (in #156, #157, #165, #166, #172, #174 and #175), the Opus solution wins, and the parts that do not conflict stay as work in the Gemini issue. #159, #160, #161, #162, #169 and #175 are closed, since nothing in them is left to do; each other issue says which parts to do there and which to skip. | The Opus issues carry the decisions and the dependency graph, so each change has one place. |
| #145 | A separate agent token: the server refuses user-only actions sent with it (403), so they work only from the browser. #357 keeps its agent action list and drops `--for-user`, the CLI's `answers import --apply` goes, and #186's launch code becomes single-use, so nothing the agent can read gives it the browser's token. | The server refuses user-only actions from the agent's token, so "An agent … does not accept its own conclusion" no longer rests on guidance alone. It guards the API, not the files: an agent with shell access can still edit `map.json`. |
| #167 | Add `release`, which returns a claimed job to the queue, and show how long a running job has been claimed. No lease, and nothing is re-queued automatically (#273). | Work the user chose is not marked failed when an agent must stop early, and a stuck job is visible. |
| #152 | A stale view in `nodes/` is removed only when it carries Explore's generated-view marker, whatever its name. | It removes every stale generated view and never a file a person wrote. |
| #158 | Wheel and two-finger scroll pan the canvas; Ctrl or ⌘ with the wheel, and pinch, zoom. | Trackpads work as they do in most canvas tools. |
| #164 | Suggested ideas can be renamed in place; explored ones cannot. Reset layout clears saved positions for everyone, after a confirmation that says so. Canvas nodes get no + handle. | A vague suggestion can be fixed before it is chosen, a tangled layout can be reset, and Jot a direction (#371) stays the one quick way to add. |
| #155 | Canvas label density is a shared setting in `ideas/settings.json`. | Settings are shared by the repo (decision F1). |
| #163 | The guidance tells the research agent it may read relevant repository files with its own tools, beside the project brief, and name the files it relied on in its findings. Sources stay web links. | Research on questions about the code is grounded in the code. |
| #171 | Reformat packed code one file at a time, each after its split or rewrite lands, then cap line length in the reformatted files. | One large reformat would break the line references of every open issue at once. |
| #174 | `install.mjs` gains `--status`, `--dry-run` and `--uninstall`. | Installs and updates in other people's repositories become visible and safe to preview. |
| #343, #174 | Move the four prototype study files to `prototypes/skill-tree-studies/`. | They hold the only copy of the rejected Research paths variant. |
| #374, #170 | The guidance benchmark becomes optional tooling: run it when a guidance change alters agent behaviour, and otherwise record in the PR which job you ran live and its result. | A required step nobody can practically take teaches agents to ignore AGENTS.md. |
| #166 | Agents write result and action JSON to `.explore/drafts/` and delete each file after delivery, or pipe it with `--file -` (#168). | Drafts never land in the project or in a commit. |

Note on #351 (shipped in #446): Map tools' third group is named **Share**, not "Share and Git", because no Git tool remains in it. #373 removed Changes since a commit, and Resolve the Git conflict stays in Recover.

### Rules that change when the 2026-11-28 issues land

- `AGENTS.md` "Only the server token and connection, the lock, and live claim keys stay in `.explore/`" gains the queued-work ledger (#181), the agent's separate token (#145) and the agent's drafts folder, `.explore/drafts/` (#166).
- `AGENTS.md` "Use it before and after changing `SKILL.md` or `references/`" (the benchmark) becomes optional (#374).
- `README.md` "The local `.explore/` runtime directory contains only connection information, the server lock and claim files" changes with #181, #145 and #166.
- `references/bridge.md` "Add `--apply` to save each ready answer as its own `answer` action" changes with #145: applying answers moves to the browser.
- `AGENTS.md` "Growth history shows additions with current content and positions" describes the one History panel (#361).
- `AGENTS.md` "The localhost UI stores and queues work. It does not run or wake an LLM" describes the opt-in runner, and only once #358 lands.
- `references/bridge.md` "On server restart, running jobs become interrupted and require an explicit retry" changes with #273.
- `README.md` "Outside `ideas/` and `.explore/`, Explore writes into your project only when you save a decision record" changes with #360: the app writes only inside `ideas/` and `.explore/`.
- `README.md` "**Merge from a branch** pulls another branch's changes one way" changes with #356.
- `README.md` "**Growth history** shows when ideas and connections were added" changes with #361.
- `README.md` "**The browser does not run an LLM by itself:**" changes only once #358 lands.

## Rename notes

- Dated records keep the old name: `prototypes/`, `docs/history/` (research, iterations and the planning tickets) and the unserved skill tree studies in `prototypes/skill-tree-studies/`.
- Workspaces used before the rename may contain `.grill-my-mind/`. It is no longer read; stop any server started from it, then delete it. `.gitignore` still ignores it.
- The browser's saved theme and last-opened map reset once, because their storage keys changed.
