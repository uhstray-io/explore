# Larger-map and continuation baseline

Issue: [09 — Validate larger maps and longer exploration sessions](../.scratch/explore/issues/09-large-map-trial.md), resolved after owner review and the navigation refinements recorded below. Longer real-session context measurement continues in issue 11.

Measured 2026-09-23 with Node v24.15.0 using `node scripts/measure-exploration.mjs`. The harness creates new isolated directories under `.test-output/issue09-*` and emits a credential-free `report.json`. It makes no provider calls and never opens the user's working maps. All findings, questions, and answers in these fixtures are simulated QA content.

## Map-size baseline before navigation fixes

Fixtures are trees with up to four children per parent, using repeated synthetic premises. The packet targets the last node. A second packet measurement adds semantic connections to every other non-root node in memory to exercise retrieval omissions; those additional links are not included in the saved JSON sizes or save timings below.

| Nodes | Saved JSON bytes | Save milliseconds | Tree packet characters | Connected packet characters / omitted context nodes | Estimated small-node width |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 118,994 | 9.33 | 6,583 | 15,183 / 15 | 24.91 px |
| 100 | 486,346 | 31.37 | 8,019 | 15,185 / 90 | 5.11 px |
| 250 | 1,221,196 | 107.54 | 8,021 | 15,187 / 240 | 2.00 px, clipped |
| 500 | 2,445,946 | 225.93 | 9,455 | 15,187 / 490 | 2.00 px, clipped |

Node-width estimates apply the current fit calculation to a hypothetical 1000×700 canvas and a 40-pixel node. They are not browser measurements. At 250 and 500 nodes, the minimum zoom prevents the full layout fitting inside the available bounds. This identifies dense-map navigation as the first usability concern to confirm in the browser. Layout calculations themselves took 0.23–1.11 milliseconds; this excludes rendering and interaction.

Save timings are single-run local observations including canonical JSON and all generated Markdown writes. The existing test suite ran concurrently, so these are rough baseline observations, not stable performance benchmarks or latency guarantees. The harness uses synthetic text, not a representative corpus; its ASCII content produces equal character and UTF-8 byte counts. Counts can vary slightly with generated identifiers and paths.

## Twenty continuation rounds

One branch received 20 simulated results, with a question and simulated answer after each of the first 19. Each result also suggested a new inactive direction.

- Individual serialized packets ranged from 965 to 15,349 characters.
- Round 20 contained 7,984 characters and omitted 16 older questions from the packet. Those questions and answers remained in canonical JSON and the linked node Markdown.
- Cumulative delivered packet content was 171,008 characters. This is a sum across packets, not a measurement of the active model context, vendor token usage, or total conversation size. Agent replies, tool output, extra reads, and host compaction are not measured.
- Final canonical JSON was 216,650 bytes, with 20 jobs, 79 history events, 19 answered questions, and 20 inactive suggestions.
- Reopening through a fresh Store instance retained all 19 answers. Markdown retained the first and last questions. No continuation remained queued after the last result.

The packet cap limits each retrieval, but older information falls out of the packet. A real fresh-agent trial must establish whether the agent follows the linked documents when necessary and retains important constraints. This fixture does not establish research quality or context-window safety.

## Verification and next work

The measurement harness completed its persistence and activation assertions. All 19 existing automated tests passed. Both preserved HTML snapshots passed static checks and retained their recorded SHA-256 hashes.

The remaining work at this checkpoint was browser validation and fresh-agent resumption. Both are now covered below. Issue 09 remains in progress for owner-led usability feedback and long-session host context observations.

## Browser validation and fixes

The isolated workspace `.test-output/issue09-MKZIp8` was served by the actual application on port 4318. The 500-node map is `map-4279d1d6`; no owner branches were activated or answered by this trial.

- Confirmed the original bug: on an 867-pixel-wide canvas, 479 of 500 node bounds were outside the fitted view; minor nodes were 2 pixels wide at the 5% minimum zoom.
- Removed the fixed minimum from full-map fitting and derived the zoom-out limit from the map extent. All 500 node bounds fit afterward, including the dragged outlier. Observed scales varied with viewport: 1.8% in the initial desktop view, 1.3% at the final 1280×900 breakpoint, and 0.7% in the mobile view.
- Added title search with a bounded result list, work status, no-match feedback, Enter/Arrow Down/Tab interaction, and Escape dismissal. Selecting `QA direction 499` centered it at 100% zoom with a 40-pixel node and opened its inspector. Added **Focus selected idea** for returning from the overview. Neither operation activated a branch.
- Kept connections visible while zooming by compensating stroke width for the outer HTML transform. SVG `vector-effect` alone did not preserve screen-space width under that transform; a final screenshot verified visible overview edges after compensation.
- Dragged `node-087f6973` by approximately 80×50 screen pixels at 100%. Its SVG endpoint followed. Saved position x=21633.71953416676, y=-8601.250594131196 survived reload and search-to-focus. All 499 non-root fixture nodes remained suggested.
- Exercised keyboard search, empty results, Escape, refocusing, light/dark search results, and a 390×844 mobile breakpoint. Fixed Escape reopening the native search results and controls overlapping the inspector. Final mobile checks found neither horizontal overflow nor control/inspector overlap. Reset the temporary viewport override.
- Replaced repeated node lookup while drawing edges with a lookup map, so dragging does not search the node array once per edge.

The updated harness now uses the same overview helper as the app and records layout extent. After-fix estimates on the hypothetical 1000×700 canvas were 24.91, 5.11, 1.77, and 0.79 pixels for minor nodes at 25/100/250/500 nodes respectively; no fixture clipped. These small overview sizes are deliberate for fitting the whole map; search/focus provides readable inspection. This does not establish that users can understand a dense graph comfortably.

## Actual investigation and independent resumption

Created `map-f5aa2374`, **Validation — navigating a large constellation**, in the isolated workspace through the public CLI. Codex claimed the root, investigated the implementation and browser evidence, and delivered actual findings through the CLI. This result is distinct from the synthetic 20-round fixture. It remains unreviewed, with two inactive suggestions; no owner answers or acceptance were fabricated.

With the owner's explicit authorization, a fresh subagent received only two sanitized read-only context packets and permission to read their linked node documents. It received none of the originating conversation, repository plans, full snapshots, or runtime credentials. No new job or descendant was activated for the read-only test.

The agent reconstructed the findings, preservation constraints, uncertainties, and a reasonable next step from the actual investigation packet. It correctly reported that saved claims were not independently verified browser evidence. The packet was captured before the final mobile check, so its report correctly retained that then-pending item; the later browser check above resolved it.

For the synthetic continuation, the agent noticed 16 omitted questions and read the linked node Markdown to recover question 1 and its answer. It explicitly recognized the repeated answer as simulated QA data, not an owner preference.

| File read by the fresh agent | Raw characters | UTF-8 bytes |
| --- | ---: | ---: |
| `resume-packet.json` | 4,255 | 4,259 |
| `omitted-packet.json` | 8,151 | 8,151 |
| `ideas/map-0913cdc5/nodes/node-a5a4ad97.md` | 43,563 | 43,563 |
| Total | 55,969 | 55,973 |

All paths are relative to `.test-output/issue09-MKZIp8`. Counts are raw files read once each; formatted JSON files differ from compact packet serialization, and neither count is vendor token usage. The fresh agent needed no original conversation. It identified missing reproduction steps/current diffs, which matter if it must independently verify a finding rather than resume planning.

This also exposed a retrieval limitation: a linked node document can be much larger than the packet. Follow-up work should measure targeted question/section reads, ranking of omitted relevant context, and actual host conversation growth. The packet limit alone cannot bound these additional reads.

## Result before owner review

All 20 automated tests passed, including the new overview/focus geometry regression test. Syntax checks passed, and the two standalone prototype hashes remain unchanged. Browser checks and the independent resumption check are complete for the cases above.

The remaining acceptance item is an owner-led trial with a real idea: whether finding, focusing, inspecting, and moving ideas feels useful, and whether relevant context stays understandable across a longer conversation. Actual host token/context use has not been measured. This requires owner feedback; it is not an unresolved permission or technical blocker. Broader graph shapes and live Claude Code/Copilot behavior remain outside the evidence established here.

## Owner review and compact navigation

The owner reported that everything generally worked and accepted continuing, with specific feedback: the layout should be less symmetric, neighboring directions should be close enough to navigate at a useful zoom, and clicking a node should center it. The owner also clarified that explored branches should remain complete; further work should grow new branches. That lifecycle change is tracked in [issue 10](../.scratch/explore/issues/10-completed-branches.md), not claimed as delivered here.

Replaced leaf-count-dependent radial spacing with deterministic local placement, short-edge relaxation, and circle separation. The browser caches automatic geometry until topology changes; moving one node uses its saved override without recalculating the others. Manual coordinates remain authoritative, so earlier manually positioned outliers can still lie far away. No saved arrangement was reset.

For the 500-node four-child fixture without manual overrides, the median connection measured 146.30 pixels, the longest 476.25 pixels, and the minimum center separation 58 pixels. Automatic layout width was approximately 1,901 pixels, versus over 45,000 before this change. One local measurement took about 162 milliseconds, including distance checks; this is not a performance guarantee. A regression test now covers local edge lengths, circle separation, and centered parent/child framing across this fixture.

Maps now open around the starting node instead of fitting the full graph. Clicking or keyboard-activating a node centers it and frames its immediate parent and children. The inspector's **Nearby ideas** offers direct parent/child navigation. **Fit map** remains an explicit overview action. Neighbor framing may reduce zoom on a narrow screen or when manual positions are far apart; large fan-outs remain a limitation.

Browser verification on the existing 500-node QA map:

- Opened at 100%, centered on the root, with its four direct branches available nearby.
- Clicked direction 1: center error below 0.02 pixels; its parent and four children all lay inside the canvas at 100%.
- Followed **Nearby ideas** to direction 5, dragged it by approximately 40×30 pixels, and confirmed the camera transform stayed unchanged. The moved position persisted after reload and search.
- At the settled 390×844 mobile breakpoint, direction 5's parent and all four children fit in the canvas at 36%, with no horizontal page overflow. Restored the viewport afterward.
- All 21 automated tests, syntax checks, and static prototype verification passed. The standalone snapshot hashes remain unchanged.

Issue 09 is resolved on the basis of these checks and the owner's review. A long owner-led real-idea conversation and host token/context usage remain unmeasured; [issue 11](../.scratch/explore/issues/11-context-growth.md) explicitly retains those tasks. The review is not substituted for those measurements.

## Impact on large maps (D4)

Measured 2026-11-28 with Node v24.22.1 on synthetic maps built in memory. Each map is a four-child tree plus `depends_on` links between pseudo-random pairs, using a fixed seed so every run sees the same map. Two shapes were measured:
- **acyclic:** a later idea depends on an earlier one, as the Store's loop check allows;
- **any direction:** links in either direction, which a Git merge could leave behind.

Nothing was read from or written to `ideas/`.

| Ideas / dependency links | `impactIndex`, 5 runs (acyclic) | `impactIndex`, 5 runs (any direction) | One idea in full (`impactOf`) | High band (any direction) |
| --- | --- | --- | --- | --- |
| 500 / 500 | 1.0–2.4 ms | 0.9–2.6 ms | about 2 ms | 303 |
| 1,000 / 1,000 | 1.3–2.3 ms | 1.6–2.6 ms | about 2 ms | 581 |
| 2,000 / 2,000 | 2.7–4.4 ms | 3.0–4.8 ms | about 3 ms | 1,137 |
| 4,000 / 4,000 | 5.3–7.8 ms | 6.4–9.4 ms | 6–7 ms | 2,331 |
| 8,000 / 800 | 6.4–9.2 ms | 6.8–9.7 ms | about 11 ms | 878 |

- **Per map revision:** the index is computed once and cached per map object. Each idea's walk stops once its band is certain to be high, so the dense maps cost about what the sparse one does.
- **The one slow shape:** untouched suggestions never count toward the band, so a walk through them never stops early. With every idea an untouched suggestion and one link per idea, the review measured 30 ms at 500 ideas, 481 ms at 2,000 and 2.2 s at 4,000. With 3% of ideas explored, 4,000 ideas took 80 ms.
- **Memory:** the index added under 1 MB of heap. The first version kept every idea's full list; it took 2.8 s and 203 MB at 4,000 ideas (measured in review).
- **The overview:** with the High impact, still open filter and its context, it took 1–3 ms on every map above. Its rows come from the index.
- **Why the rows don't show the full sentence:** the full sentence for every listed idea took 7 s at 2,000 ideas and 50 s at 4,000 (any direction). So the rows give the reason, and the sentence stays in the inspector.

These are single local timings, recorded rather than asserted, as the issue asks.

## Writing the views (CORE-2, #193)

Node views no longer carry the map revision, and a save writes a node view only when its text changed. `README.md` names the revision and is written last, every time. Measured 2026-11-28 with Node v24.22.1 on Windows, in a scratch folder under `.test-output/` inside a OneDrive-synced checkout, so absolute times are noisy. The fixture is a four-child tree whose ideas each hold a premise of about 4.75 KB. Each figure is the median of seven runs: rendering every view (`renderViews`), writing them (`project()`, rendering included) when the views are already on disk, and a whole `position` action (read, save and views). "Before" is `main` at `e200fef`.

| Ideas | `renderViews` before / after | `project()` before / after | `position` action before / after | Node files written by a `position` save, before / after |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0.8 / 0.7 ms | 34.0 / 2.5 ms | 48.5 / 16.4 ms | 100 / 0 |
| 500 | 5.8 / 4.0 ms | 176.7 / 11.5 ms | 222.3 / 93.1 ms | 500 / 0 |
| 2,000 | 76.5 / 13.4 ms | 1,083.6 / 27.8 ms | 1,377.0 / 183.6 ms | 2,000 / 0 |

- **What `project()` keeps:** the text it last wrote for each view of each map, so a save compares strings rather than reading files. Without that record (the first write after the server starts, after a change from outside Explore, or after a failed write) it compares with the files on disk, which also replaces views an older Explore stamped with a revision.
- **Rendering:** each idea's links were found by scanning every link in the map, so rendering grew with ideas times links. They are now gathered once, which is the `renderViews` change above.
- **What is left of a `position` save** at 2,000 ideas is reading, checking, hashing and writing `map.json`, outside this issue.

These are local timings, recorded rather than asserted, as the issue asks.

## Checking for parent loops (CORE-16, #206)

`validateMap` runs on every map read. Its parent-loop check walked every idea's ancestors to the top, so a deep map cost ideas × depth. It now remembers, for each idea, whether walking up ends at the top, so every idea is visited once. Measured 2026-11-29 with Node v24.22.1 on Windows: the median of seven `validateMap` calls on a straight chain of ideas, "before" being `main` at `2a68fe5`.

| Ideas in one chain | Before | After |
| ---: | ---: | ---: |
| 1,000 | 12.5 ms | 2.8 ms |
| 5,000 (the import limit) | 335.0 ms | 15.8 ms |

The 5,000-idea figure after the change is the whole validation, not only the loop check. `tests/validate.test.mjs` asserts a generous 200 ms so a slow CI runner does not fail it.

## Idle agent polls and the map list (CORE-4, #195)

While an agent listens, `next --wait` asks the Store for work every 500 ms, and every open tab lists the maps every 2.5 seconds. Each did a full read of every map: decode, validate and hash. The Store now keeps what the list and the search for queued work need from each map, keyed by its `map.json`'s size, modification time in nanoseconds and inode, and reads a map again only when one of them changed (or after it saved the map itself). The search for queued work also runs outside the queue every change waits in, so a listening agent no longer holds up the user's actions. Measured 2026-11-29 with Node v24.22.1 on Windows: the median of five calls after the first, with no work queued, on maps whose ideas each hold a premise of about 1.9 KB. "Before" is `main` at `2a68fe5`.

| Workspace | `list()` before / after | idle `claim()` before / after |
| --- | ---: | ---: |
| 10 maps × 500 ideas | 67.9 / 2.9 ms | 66.5 / 2.4 ms |
| 20 maps × 250 ideas | 66.4 / 2.7 ms | 68.5 / 2.2 ms |

What is left is listing the folder and one `stat` per map. A map changed on disk (a pull, a branch switch) is read and adopted on the next poll, as before.

## How much Undo depth large maps keep (CORE-9, #200)

Version files are now compact JSON; `map.json` stays pretty-printed for readable diffs. Unnamed versions are capped at 50 and 16 MiB per map (`versionLimits`), and on large maps the byte cap decides. Measured 2026-11-29 with Node v24.22.1: a four-child tree whose ideas each hold a premise of about 1.9 KB, saved once and then given 12 `suggest` actions. "Before" is `main` at `2a68fe5`.

| Ideas | Versions kept, before / after | Newest version file, before / after |
| ---: | ---: | ---: |
| 500 | 6 / 7 | 2,480,615 / 2,376,018 bytes |
| 2,000 | 2 / 2 | 9,893,117 / 9,491,520 bytes |

This text-heavy fixture shrinks by about 4%, so a 2,000-idea map still keeps only two unnamed versions: Undo reaches one change back. A structure-heavy map shrinks more: the review measured 29% on the `review-demo.mjs` map. Named versions are kept whatever their size. Leaving `history` out of versions would save more, and is the owner's decision.

## Constellation layout time (UICODE-2, #215)

`constellationLayout` relaxed the map by comparing every pair of ideas in each of its 155 passes, so its cost grew with the square of the map's size. The passes now find close pairs through a grid of 72-pixel cells rebuilt each pass, and the placement search starts a sibling one ring inside the ring its previous sibling landed on, since the rings inside that are already full. Measured 2026-11-29 with Node v24.22.1 on Windows, on four-child trees with `view: null`, three runs each in one process. "Before" is `main` at `5be6b3a`.

| Ideas | Before | After |
| ---: | ---: | ---: |
| 500 | 143–167 ms | 24–29 ms |
| 1,000 | 586–632 ms | 69–76 ms |
| 2,000 | 2,297–2,375 ms | 178–187 ms |
| 4,000 | 8,859–9,210 ms | 544–560 ms |

The layout is not identical to the one before: placement and the order of the separation pass changed, so ideas sit a little differently. `tests/graph.test.mjs` checks that a 2,000-idea tree lays out the same way twice and that no two ideas other than the root end closer than 57 pixels.

These are local timings, recorded rather than asserted.
