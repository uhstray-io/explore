# Explore

Explore helps a person think an idea through with their agent: a map of ideas, the questions the agent asks, the research it does, and the directions the person chooses. A map can be reopened and continued across sessions and understood by other agents.

## Language

Each term is the word the app shows, with a one-line definition. *Retired* lists words that meant the same thing before and must not come back in what a person reads (`scripts/check.mjs` fails on the retired words it can find). Internal identifiers and JSON fields keep their names: an idea is still a `node`, a suggested idea has `status: "suggested"`, Explore this branch is the `activate` action, Project context is the `project-brief` job and the Stress-test mode is stored as `challenge`.

### In the code

What each word is called in the code and in `map.json`. Field shapes are in [format.md](skills/explore/references/format.md).

| The app says | The code has |
| --- | --- |
| Map | `ideas/map-<id>/map.json`; the Store's `map` |
| Idea | a node, in `map.nodes[]` |
| Branch | a node and everything below it through `contains` edges |
| Premise / Notes & findings | a node's `prompt` / its `summary` and `body` |
| Unexplored, Queued, Researching, Needs your answer, Explored, Ready to retry | node `status`: `suggested`, `queued`, `running`, `awaiting-answer`, `explored`, `interrupted` (`workLabels` in `assets/graph.js`) |
| Explore this branch | the `activate` action, which queues a job with no `type` (an `investigate` job) |
| Add / Jot a direction | the `suggest` action |
| Accept finding | `reviewState: "accepted"` |
| Flagged (needs review) | `stale: true`, with why in `reviewCauses` |
| How sure / Answer later / Dismiss | a question's `answerState` / `deferredAt` / `dismissedAt` |
| Connection | an edge: `depends_on`, `supports`, `contradicts` or `related_to` |
| A Map tools job (Review my answers, handoff) | a job with `nodeId: null`; its result is in `map.proposals` |
| Version / named version / checkpoint | a file in `ideas/<map-id>/versions/` / one with a `name` / one with `checkpoint: true` |
| Hide its directions / Pinned answer | `view.collapsed` / `view.pinnedAnswers` |
| Discussion | `map.discussions.threads` |
| Project context / Stress-test mode | the `project-brief` job and `map.projectBrief` / `mode: "challenge"` |
| Listening | an agent polling `GET /api/next` (`scripts/listeners.mjs`) |

### The map

**Map**:
Everything about one idea's exploration: its ideas, questions, answers, findings and history, saved in the repository under `ideas/`. It stays useful while exploration goes on and needs no final handoff.
*Retired:* exploration (for the whole map), mind map, Constellation.

**Idea**:
One point on the map: the starting idea or anything below it.
*Retired:* node.

**Branch**:
An idea together with everything below it, as in Explore this branch and Show only this branch.

**Direction**:
A new idea below another, proposed by the agent or added by the person (Add a direction, Jot a direction). A direction starts as a suggested idea.

**Suggested idea**:
An idea nobody has chosen to explore yet. Its state is Unexplored, and nothing runs until someone chooses Explore this branch.
*Retired:* suggested branch, a possible direction.

**Explore this branch**:
The person's choice that queues the agent's research on a suggested idea. Only the person makes it; a suggestion never starts itself.
*Retired:* activate, activation, investigation (in what a person reads).

**Kind**:
What an idea is: idea, question, research, decision, risk or hypothesis.

**State**:
Where an idea's work stands: Unexplored, Queued, Researching, Needs your answer, Explored or Ready to retry.
*Retired:* Needs you.

**Session**:
A period of working with a map. Ending one does not finish the map or stop a later session from continuing it.

### Questions and answers

**Question**:
Something the agent asks the person because the research cannot go on without their view.

**Answer**:
What the person wrote. An agent never answers for the person or accepts its own conclusion.

**How sure (certainty)**:
How settled an answer is: Tentative, Decided or Assumption.

**Importance**:
How much a question matters, with a Why? that says what it affects.

**Answer later**:
Saves a question for later so the branch can continue without it.

**Dismiss / Bring back**:
Dismiss takes a question away; Bring back returns a dismissed question.
*Retired:* Restore (for a dismissed question).

**Change answer**:
Replaces a saved answer; findings that relied on it are flagged for review.

**Try a different answer**:
Explores another answer beside the original as a sibling idea, keeping the original as it is.

**Restart from this answer**:
On a finished branch, replaces the answer and deletes what grew from it, after a preview and a saved checkpoint.

**Pinned answer**:
An answer kept in view while working elsewhere on the map.

### Findings and review

**Notes & findings**:
What the agent found while exploring an idea. Findings stay provisional until the person accepts them.

**Accept finding**:
The person's acceptance of an idea's findings.

**Flagged (needs review)**:
Findings whose earlier premise or answer changed, waiting for the person to look again (Review this, Review flagged).

**Sources & evidence**:
The links a finding rests on. **Claims** tie key statements to passages of those sources; a finding with no sources is labelled as reasoning.

**Limitations**:
What the agent could not settle: Sources disagree, or Evidence not found.

**Premise**:
What an idea sets out to explore. Revise this premise changes it before the branch finishes; Explore a changed premise starts a new idea after.

**Hypothesis**:
A claim to test. Its outcome is the answer to "What did the test show?".

**Impact**:
How many other ideas a change to this one would reach, and how.

**Connection**:
A link between two ideas: depends on, supports, contradicts or related to (Add a connection, Connected thinking).

**When it's done (stopping point)**:
An optional point at which the agent stops exploring an idea.

### History

**History**:
One panel over the map's saved versions, with the growth steps from before the first one.

**Version**:
A saved state of the whole map. Restoring one (the whole map, or one branch) makes a new version and never starts research.

**Undo**:
Goes back over the last change, as a new version.

**Recover a version**:
Opens an earlier version of a map that cannot be opened as it is.

**Resolve the Git conflict**:
Chooses, in Recover, between the two sides Git left in a map.

### Map tools

**Map tools**:
The tools that read the whole map, grouped as Review, Write up and Share.

**Review my answers**:
The agent reads the saved answers through one lens: Look for tensions and open choices, or Argue against them. What it finds can be kept or dismissed; answers never change.
*Retired:* Check answers, Challenge decisions.

**Assumptions**:
What the map rests on without proof.

**Glossary**:
Terms the person and the agent agreed on.

**Implementation handoff**:
A write-up for whoever implements the outcome: a brief, spec, plan, prompt, task list or architecture decision record.
*Retired:* Decision record (as a tool of its own).

**Project context**:
What the agent read in the project's files, reviewed and approved by the person before it reaches the agent's research.
*Retired:* Project brief.

**Export**:
A copy of the map to import again, a diagram, a printable page or a read-only viewer.

**Answer in a file**:
Open questions exported to any editor and their answers imported back.

### Briefs

**Map brief**:
A portable summary of what the map has recorded. While History shows an earlier step, it is the Map brief for today.
*Retired:* Today's brief.

**Branch brief**:
The same summary for one branch.

### Goal

**Goal**:
What the person wants from the map: a mode, an objective and success criteria, all optional.

**Mode**:
How the agent approaches the map: Understand, Decide, Design, Diagnose or Stress-test.
*Retired:* Challenge (as a mode).

### Working with others

**Discussion**:
A thread on an idea, optionally for someone (Start a discussion). It answers nothing and never changes findings.
*Retired:* assignment, Ask someone to look at this branch.

**Jot a direction**:
Adds a suggested idea at once, under the chosen idea.
*Retired:* inbox, sort my thoughts.

**Queued in another copy**:
Work that arrived queued in a pulled map. It runs here only after Run here.

**Pin / Archive (a map)**:
Keeps a map at the top of the list, or out of it.

**Since you were last here**:
What changed on a map since this browser last showed it.

**Usage**:
How often each feature was used in this workspace.

### Views

**Map / Outline**:
The map as a canvas of ideas, or as an indented list.

**Minimap**:
A small overview of the canvas for moving the view.

**Find an idea**:
Search by title and other text.

**Commands**:
The command palette (Ctrl+K or ⌘K).

**Hide its directions / Show only this branch**:
Folds that hide part of the map while working; Find an idea still finds what they hide.

### Your agent

**Connect your agent**:
How to start the agent that does the research. The app stores and queues work; it never runs a model itself.

**Listening**:
Whether an agent is waiting for queued work right now.
*Retired:* command bridge, activated branches (in what a person reads).
