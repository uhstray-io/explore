# Feature index

Where each feature lives. `tests/feature-index.test.mjs` checks that every path below exists and that every job type and action the default registry knows appears in the "Job types / actions" column, so update the row when you add, rename or remove a feature.

- Paths are relative to `skills/explore/`, except `tests/...` and the repository's own `scripts/...`, which are relative to the repository root. `scripts/` and `assets/` below mean the skill's folders unless the file is `benchmark.mjs`.
- Naming convention: `scripts/<feature>.mjs` (server side), `assets/<feature>.js` (browser), `assets/<feature>-dialog.js` (its dialog), `tests/<feature>.test.mjs`. Exceptions show in the rows: Help me answer lives in `scripts/question-actions.mjs`, and Check answers and Challenge decisions share one job in `scripts/map-jobs.mjs`.
- The Issue column holds the planning ID (the label that older code comments and issue titles use) and the issue number. A removed feature has no row; one being removed is marked "(being removed, #N)" until its removal lands.

| Feature | Issue | Job types / actions | Server | UI | Tests | Reference |
| --- | --- | --- | --- | --- | --- | --- |
| Job types, map-level jobs, shared settings | X1 #1 | `investigate` | `scripts/job-types.mjs`, `scripts/problem.mjs` | - | `tests/job-types.test.mjs` | `references/bridge.md` |
| Core map actions: explore, answer, add a direction, stop, accept, revise | X1 #1, CORE-6 #197 | `activate`, `answer`, `answer-later`, `suggest`, `cancel`, `cancel-job`, `accept`, `revise`, `fork-revision`, `position` | `scripts/core-actions.mjs`, `scripts/map-rules.mjs` | `assets/workspace-view.js` | `tests/store.test.mjs`, `tests/job-types.test.mjs` | `references/bridge.md` |
| Rename a suggested idea, Reset layout, canvas keys and Undo (Ctrl+Z) | #164 | `rename`, `reset-layout` | `scripts/core-actions.mjs` | `assets/canvas-commands.js`, `assets/idea-editors.js`, `assets/history-panel.js` | `tests/canvas-authoring.test.mjs` | - |
| Work queued in another copy: Run here | SEC-5 #181 | `run-here` | `scripts/core-actions.mjs`, `scripts/queued-ledger.mjs` | `assets/queued-elsewhere.js` | `tests/queued-ledger.test.mjs` | `references/bridge.md` |
| Goal: mode, objective, success criteria | A1 #2 | `set-guidance` | `scripts/guidance.mjs` | `assets/guidance.js` | `tests/guidance.test.mjs` | `references/exploration.md` |
| How sure is this answer | B1 #3 | `set-answer-state` | `scripts/core-actions.mjs` | `assets/questions.js` | `tests/answer-certainty.test.mjs` | `references/format.md` |
| Importance and Why? on a question | B2 #4, B4 #6 | - | `scripts/question-actions.mjs` | `assets/questions.js` | `tests/question-importance.test.mjs` | `references/exploration.md` |
| Suggest the next question | B3 #5 | - | - | `assets/next-question.js` | `tests/next-question.test.mjs` | - |
| Rate, regenerate or dismiss a question | B7 #7 | `regenerate-question`, `rate-question`, `dismiss-question`, `restore-question` | `scripts/question-actions.mjs` | `assets/questions.js`, `assets/question-clicks.js` | `tests/question-menu.test.mjs` | `references/bridge.md` |
| Change an answer | B8 #8 | `change-answer` | `scripts/core-actions.mjs` | `assets/change-answer.js` | `tests/change-answer.test.mjs` | - |
| Help me answer | B9 #10 | `question-research`, `request-research` | `scripts/question-actions.mjs` | `assets/questions.js`, `assets/workspace-view.js` | `tests/question-research.test.mjs` | `references/bridge.md` |
| One question at a time | B10 #71 | - | - | `assets/workspace-view.js`, `assets/next-question.js` | `tests/workspace-view.test.mjs` | - |
| Options and a conditional recommendation | C1 #9 | - | `scripts/options.mjs` | `assets/workspace-view.js` | `tests/options.test.mjs` | `references/format.md` |
| Claims linked to evidence | C2 #11 | - | `scripts/claims.mjs` | `assets/claims.js` | `tests/claims.test.mjs` | `references/format.md` |
| Conflicts and evidence gaps | C3 #12 | - | `scripts/limitations.mjs` | `assets/limitations.js` | `tests/limitations.test.mjs` | `references/exploration.md` |
| Topic profiles | C6 #13 | - | `scripts/investigation.mjs` | - | `tests/topic-profiles.test.mjs` | `references/topics/general.md` |
| Private details out of web searches | C12 #15 | - | `scripts/investigation.mjs`, `scripts/packet-trust.mjs` | - | `tests/packet-instruction.test.mjs` | `references/exploration.md` |
| Relevant answers from elsewhere | C13 #16 | - | `scripts/relevance.mjs`, `scripts/neighbourhood.mjs` | - | `tests/relevance.test.mjs` | `references/bridge.md` |
| Dependencies you add yourself | D1 #17 | `link`, `unlink` | `scripts/links.mjs` | `assets/workspace-view.js` | `tests/user-links.test.mjs` | `references/bridge.md` |
| Review flagged findings | D3 #18 | `reaffirm`, `clear-finding` | `scripts/core-actions.mjs`, `scripts/map-rules.mjs` | `assets/workspace-view.js` | `tests/review-flagged.test.mjs` | `references/exploration.md` |
| Impact level and critical paths | D4 #19 | - | - | `assets/impact.js`, `assets/more-filters.js` | `tests/impact.test.mjs` | - |
| History: versions, undo, restore, checkpoints | E1 #20 | `restore-version`, `name-version`, `unname-version` | `scripts/core-actions.mjs`, `scripts/versions.mjs`, `scripts/map-blocks.mjs` | `assets/history.js`, `assets/history-panel.js` | `tests/versions.test.mjs`, `tests/history-panel.test.mjs`, `tests/map-blocks.test.mjs` | `references/format.md` |
| Restore one branch | E2 #21 | `restore-branch` | `scripts/branch-restore.mjs` | `assets/branch-restore.js` | `tests/branch-restore.test.mjs` | - |
| Try a different answer | E3 #22 | `fork-alternative`, `prefer-alternative` | `scripts/alternatives.mjs` | `assets/alternatives.js` | `tests/alternatives.test.mjs` | `references/exploration.md` |
| Review my answers (Check answers, Challenge decisions) | F1 #24, F2 #25 | `check-answers`, `challenge`, `request-map-job`, `review-proposal` | `scripts/map-jobs.mjs`, `scripts/challenge.mjs` | `assets/answer-review.js`, `assets/review-dialog.js`, `assets/challenge.js` | `tests/check-answers.test.mjs`, `tests/challenge.test.mjs` | `references/bridge.md` |
| Implementation handoff (Architecture decision record as a handoff format) | F4 #26, F5 #27 | `handoff` | `scripts/handoff.mjs`, `scripts/record-drafts.mjs` | `assets/handoff.js`, `assets/handoff-dialog.js`, `assets/record-draft-dialog.js`, `assets/record-drafts.js` | `tests/handoff.test.mjs` | `references/bridge.md` |
| Project context (was Project brief) | G2 #29 | `project-brief`, `update-project-brief`, `approve-project-brief`, `cancel-project-brief`, `clear-project-brief` | `scripts/project-brief.mjs`, `scripts/workspace-files.mjs` | `assets/project-brief.js`, `assets/project-brief-dialog.js` | `tests/project-brief.test.mjs` | `references/bridge.md` |
| Map validator and CI example | H1 #30 | - | `scripts/validate.mjs`, `scripts/map-validation.mjs` | - | `tests/validate.test.mjs` | `references/format.md` |
| Link to a node | H2 #31 | - | - | `assets/routing.js` | `tests/node-links.test.mjs` | - |
| Detect outside changes | H3 #32 | - | `scripts/store.mjs` | - | `tests/outside-changes.test.mjs` | `references/format.md` |
| Resolve the Git conflict | H4 #33 | - | `scripts/merge.mjs`, `scripts/merge-flow.mjs`, `scripts/merge-sources.mjs`, `scripts/map-blocks.mjs` | `assets/merge-dialog.js`, `assets/recover-dialog.js` | `tests/merge.test.mjs` | - |
| Contributor names | H5 #34 | - | `scripts/contributor.mjs` | - | `tests/contributors.test.mjs` | - |
| Discussions, including threads for someone | H6 #35, H7 #36 | `comment`, `pass-discussion`, `resolve-discussion`, `reopen-discussion` | `scripts/discussions.mjs`, `scripts/people.mjs` | `assets/discussions.js` | `tests/discussions.test.mjs` | - |
| Claim keys kept out of map files | H8 #37 | - | `scripts/queued-ledger.mjs`, `scripts/job-claims.mjs` | - | `tests/queued-ledger.test.mjs`, `tests/claim-hashes.test.mjs` | `references/bridge.md` |
| Git status for a map | H9 #38 | - | `scripts/git.mjs` | `assets/connection-view.js` | `tests/git-status.test.mjs` | `references/format.md` |
| Pin, archive and search all maps | I1 #39 | `pin`, `archive` | `scripts/library.mjs`, `scripts/search.mjs` | `assets/rail.js` | `tests/map-library.test.mjs` | - |
| Full JSON export and import | I2 #40 | - | `scripts/transfer.mjs` | `assets/export-dialog.js`, `assets/import-dialog.js` | `tests/transfer.test.mjs`, `tests/import-dialog.test.mjs` | `references/format.md` |
| Export to Mermaid, JSON Canvas, SVG or PDF | I3 #41 | - | - | `assets/export-formats.js` | `tests/export-formats.test.mjs` | - |
| Read-only viewer file | I4 #42 | - | `scripts/viewer.mjs` | `assets/viewer-page.js`, `assets/viewer-picker.js` | `tests/viewer.test.mjs`, `tests/viewer-picker.test.mjs` | - |
| Usage per feature (replaced the usage dashboard, #350) | J1 #43 | - | `scripts/stats.mjs` | `assets/usage-dialog.js` | `tests/stats.test.mjs` | - |
| Recovery tools | J2 #44 | - | `scripts/doctor.mjs` | `assets/recover-dialog.js` | `tests/recovery.test.mjs`, `tests/doctor.test.mjs` | - |
| Redacted support report | J3 #45 | - | `scripts/support-report.mjs` | - | `tests/doctor.test.mjs` | - |
| Version number and safe updates | J4 #46 | - | `scripts/package-version.mjs`, `scripts/install.mjs` | - | `tests/install.test.mjs` | - |
| Exploration quality benchmark | J6 #48 | - | `scripts/benchmark.mjs` | - | `tests/benchmark.test.mjs` | - |
| You choose how long the agent listens | K1 #49 | - | `scripts/listeners.mjs`, `scripts/stop-hook.mjs` | `assets/listening.js`, `assets/agent-dialog.js` | `tests/listen-window.test.mjs`, `tests/stop-hook.test.mjs` | `references/bridge.md` |
| Since you were last here | K2 #50 | - | - | `assets/since-visit.js` | `tests/since-visit.test.mjs` | - |
| Result checks in the CLI | K3 #51 | - | `scripts/result-checks.mjs` | - | `tests/result-checks.test.mjs` | `references/bridge.md` |
| Done when, for a branch | K4 #52 | `set-done-when` | `scripts/done-when.mjs` | `assets/done-when.js` | `tests/done-when.test.mjs` | - |
| Assumptions register | K6 #53 | `set-disprove-if` | `scripts/assumptions.mjs` | `assets/assumptions.js`, `assets/assumptions-dialog.js` | `tests/assumptions.test.mjs` | - |
| Jot a direction (replaced the inbox, #371) | K8 #54 | `add-thought` | `scripts/thoughts.mjs` | `assets/jot.js` | `tests/jot.test.mjs` | - |
| Map glossary | K9 #55 | `glossary-add`, `glossary-edit`, `glossary-remove`, `glossary-accept`, `glossary-dismiss` | `scripts/glossary.mjs` | `assets/glossary.js`, `assets/glossary-dialog.js` | `tests/glossary.test.mjs`, `tests/glossary-rules.test.mjs` | `references/exploration.md` |
| Source library | K10 #56 | - | - | `assets/sources.js`, `assets/sources-dialog.js`, `assets/stance.js` | `tests/sources.test.mjs` | - |
| Answer questions in a Markdown file | K11 #57 | - | `scripts/cli.mjs` | `assets/answer-file.js`, `assets/answers-dialog.js` | `tests/answer-file.test.mjs` | `references/bridge.md` |
| Alert when a result arrives | K12 #58 | - | - | `assets/alerts.js` | `tests/alerts.test.mjs` | - |
| Hypothesis nodes | K13 #59 | - | `scripts/hypotheses.mjs` | `assets/hypothesis.js` | `tests/hypotheses.test.mjs` | - |
| Restart branch | Z2 #60 | `restart-branch` | `scripts/restart.mjs`, `scripts/map-blocks.mjs` | - | `tests/restart-branch.test.mjs` | - |
| Reuse earlier research answers | Z4 #62 | - | `scripts/reuse.mjs` | `assets/question-clicks.js` | `tests/research-reuse.test.mjs` | - |
| Collapse and focus branches | Z6 #64 | `fold`, `reveal` | `scripts/folds.mjs` | `assets/folds.js` | `tests/folds.test.mjs` | - |
| Outline view | Z7 #65 | - | - | `assets/outline.js` | `tests/outline.test.mjs` | - |
| Command palette | Z8 #66 | - | - | `assets/command-palette.js` | `tests/command-palette.test.mjs` | - |
| More map filters | Z9 #67 | - | - | `assets/more-filters.js` | `tests/more-filters.test.mjs` | - |
| Minimap and zoom detail levels | Z10 #68 | - | - | `assets/minimap.js`, `assets/graph.js` | `tests/minimap.test.mjs` | - |
| Pin reference answers | Z11 #69 | `pin-answer` | `scripts/pinned-answers.mjs` | `assets/pinned-answers.js` | `tests/pinned-answers.test.mjs` | - |
| Home screen listing saved maps | review UX-13 #243, UX-14 #251 | - | - | `assets/home.js` | `tests/map-library.test.mjs` | - |
| Skip links | review UX-19 #252 | - | - | `assets/skip-links.js` | `tests/skip-links.test.mjs` | - |
| Light and dark theme | review UX-21 #253, UX-22 #254 | - | - | `assets/theme.js` | `tests/theme.test.mjs` | - |
| Idea kind symbols | review UX-27 #257 | - | - | `assets/glyphs.js` | `tests/glyphs.test.mjs` | - |
| Map tools launcher | review #351 | - | - | `assets/map-tools.js` | `tests/map-tools.test.mjs` | - |
| Retired features still read in old maps | review #363, #365, #370, #355, #360 | - | `scripts/retired-work.mjs`, `scripts/reconsider.mjs` | `assets/former-requests.js`, `assets/criteria.js`, `assets/handoff.js` ("Earlier decision records") | `tests/retired-work.test.mjs`, `tests/requests.test.mjs`, `tests/adr-legacy.test.mjs` | - |
