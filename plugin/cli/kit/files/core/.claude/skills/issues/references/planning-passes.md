# Planning in passes

Plan a new app, a refactor or a big feature in passes, not in one shot (#3230). Each pass is one small CTO call that writes structured JSON into one plan file. Between passes, `plan-passes.mjs` checks the file, so code does the checking and the model only plans.

```
node .agents/skills/issues/scripts/plan-passes.mjs --pass <1-5> plan.json
```

It checks every pass up to the one named and prints a JSON report. Exit 0: go to the next pass. Exit 1: fix each error in the pass that owns it, then run it again. Exit 2: the command or the file is wrong.

## The plan file

```json
{
  "context": { "existing": [{ "ref": "#12", "title": "…", "state": "live", "files": ["src/x.ts"] }] },
  "goals": ["play"],
  "milestones": [{ "order": 1, "title": "Watch a video", "goals": ["play"],
                    "outcome": "When this is done, Jay can play a video." }],
  "tasks": [{ "id": "T1", "title": "Tracer bullet: Play one video", "what": "…", "checks": ["WHEN … THEN …"],
              "blockedBy": ["#12"], "files": ["src/y.ts"], "milestone": 1, "priority": "p0", "size": 300, "complexity": 3 }],
  "review": [{ "pass": 3, "task": "T1", "note": "…" }]
}
```

## The passes

**0. Context.** Gather what already exists, so nothing is planned twice: what's live, what's already planned (open issues, milestones), what's in development (open pull requests, active slices) and what's coming up (queued, ready). Write each as a `context.existing` item with its `ref`, `title`, `state` (`live`, `planned`, `in-flight` or `queued`) and the `files` it changes. Check the library first (`AGENTS.md` rule 2).

**1. What.** Small, scoped tasks. Start from the person's Try it line, and keep the job in one task when it fits. Each has an `id`, `title`, `what` and its acceptance `checks`, nothing else. No ordering yet. For each first-milestone check, ask: would Try it still work without this behavior? If so, leave it out of `checks` and name it as deferred in `what`, unless the person asked for it, or safety (such as not losing data that already exists), a contract or an existing guard requires it. The script fails a task with no checks, and a title that repeats another task or a context item.

Start code as soon as the code it needs has merged. Give each live, device or host proof its own last step. Nothing waits on that step. Mark it `"kind": "proof-only"` in tasks and existing records. It can have empty `files` and zero changed lines. Keep writing test code in the build.

**2. Dependencies.** `blockedBy` per task: other task ids, or context refs. The script rejects a dependency on a proof-only step, a cycle or an unknown id, and warns about an orphan (a task with no links at all) so you confirm it stands alone.

**3. Files and overlap.** The `files` each task creates or touches. The script computes the lanes: tasks that share a file (or a folder holding it) are one lane, serialised in dependency order (`serialize` names each pair the plan must order), and the lanes run in parallel. Shared hot spots, such as `AGENTS.md` and decision files, don't make a lane. A file that planned, queued or in-flight work also changes fails until the task lists that ref in `blockedBy`.

**4. Milestones and priority.** Plan milestones in build order. Name the usable action or release and start its outcome with “When this is done, Jay can …”. Map each goal to a milestone with real work. Slice by what a person does end to end, such as watching a video or buying access. Public, studio, admin, a repository or an API alone cannot be a slice. Start each milestone with “Tracer bullet: ” on the thinnest real issue through the system. Widen that path in later issues. Check the pyramid and pass 4 before filing. Copy the original goal IDs into goals. Each task references the milestone order and appears in build order. Then `priority` p0 to p2, `size` (changed lines) and `complexity` (1 to 10), which `routing` uses to pick the builder's model. The script fails a missing milestone 1, a task that waits on a later milestone, a size of 1,000 or more and a complexity over 7, and warns over 700 lines.

**5. Review.** A fresh reader looks for gaps, duplicates, oversized tasks and anything already live, and writes each finding to `review` with the pass that owns it. Any finding fails the check, and `loopBack` names the earliest pass to rerun. Clear `review` once the passes are fixed.

**6. File.** Once pass 5 exits 0, write each task as an issue (steps 4 to 12 above): its checks, its `blockedBy` as "Blocks start" on the consumer and "Related" on the input, `Kind: proof-only` for an observation, its files as the Modules line, its milestone and priority as labels. Keep the plan file as the record of what was filed.
