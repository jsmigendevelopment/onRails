# Retro: <scope name>, <from> to <to> UTC

**Scope:** <thread | run | window | project> · **Numbers:** `<date>-<scope>.json`
**The owner's condition:** <what they wanted by the end, in their words>
**Outcome:** <met | partly met | not met>, <one line why>

## What happened

<!-- One line per fact, each with a source: #812, docs/insights/<day>/<file>.json, a commit, or "owner message 7". Drop a line with no source. -->
- <fact> [<source>]

## The one moment

<what happened, as it happened> [<source>]

Inference: <why it happened. A guess until a record says so.>

## Went well

- <what to keep> [<source>]

## Went wrong

- <what hurt> [<source>]

## Actions

<!-- At most 5 new, worst first, plus one row per carried action (same ID, same owner). Start Action with project:, kit: or tool:.
ID: RA-<yyyymmdd>-<n>, set once by the retro that opens it. Due: a date or a trigger ("next release"). Disposition: act, defer, accept risk or retire.
Link: an issue number, or "draft for the kit" (kept locally). Verified: yes, no, no eligible case, or blank. It is the check's result, never the issue's state. -->

| ID | Finding | Action | Owner | Due | Disposition | Check on a future run | Link | Verified |
|---|---|---|---|---|---|---|---|---|
| RA-<yyyymmdd>-1 | <finding> | project: <one action> | <person, loop or skill> | <date or trigger> | act | <a number or command, and what it should show> | #<n> | |

## Previous retro

Carried actions from `retro-actions.mjs due` and the gatherer: for each, worked (Verified yes), didn't work (no), no eligible case yet, or not due, with the evidence. "Issue closed" alone is not "worked". Or "no previous retro".

## Decisions made

- <a decision, in general terms> (also in `docs/decisions.md`)

## Next time

- <one thing to do differently>
