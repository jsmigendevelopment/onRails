# Planning in passes

Plan a new app, a refactor or a big feature in passes, not in one shot (#3230). Each pass is one small CTO call that writes JSON into one plan file; between passes code checks it:

```
node .agents/skills/issues/scripts/plan-passes.mjs --pass <1-5> plan.json
```

It checks every pass up to the one named and prints a JSON report. Exit 0: next pass. Exit 1: fix each error in the pass that owns it, then rerun. Exit 2: the command or file is wrong.

## The plan file

```json
{
  "context": { "existing": [{ "ref": "#12", "title": "…", "state": "live", "files": ["src/x.ts"] }] },
  "tasks": [{ "id": "T1", "title": "…", "what": "…", "checks": ["WHEN … THEN …"],
              "blockedBy": ["#12"], "files": ["src/y.ts"], "milestone": 1, "priority": "p0", "size": 300, "complexity": 3 }],
  "review": [{ "pass": 3, "task": "T1", "note": "…" }]
}
```

## The passes

**0. Context.** Check the library first (`AGENTS.md` rule 2). List what exists so nothing is planned twice, each as a `context.existing` item with `ref`, `title`, `state` (`live`, `planned` for open issues and milestones, `in-flight` for open PRs and active slices, `queued` for ready work) and the `files` it changes.

**1. What.** Small, scoped tasks: `id`, `title`, `what` and acceptance `checks` only, unordered. Fails: a task with no checks; a title repeating another task or a context item.

**2. Dependencies.** `blockedBy` per task: task ids or context refs. Fails: a cycle, an unknown id. Warns: an orphan (no links), so you confirm it stands alone.

**3. Files and overlap.** The `files` each task creates or touches. Tasks sharing a file (or its folder) form one lane, serialised in dependency order (`serialize` names each pair to order); lanes run in parallel. Hot spots such as `AGENTS.md` and decision files make no lane. Fails: a file that planned, queued or in-flight work also changes, until the task lists that ref in `blockedBy`.

**4. Milestones and priority.** Tracer-bullet slices: milestone 1 is the thinnest end-to-end path the person can use. Then `priority` p0 to p2, `size` (changed lines) and `complexity` (1 to 10), which `routing` uses to pick the builder's model. Fails: no milestone 1, a task waiting on a later milestone, size 1,000 or more, complexity over 7. Warns: over 700 lines.

**5. Review.** A fresh reader looks for gaps, duplicates, oversized tasks and anything already live, and writes each finding to `review` with the pass (1 to 4) that owns it. Any finding fails the check. Back to the owning pass: when findings name different passes, `loopBack` is the earliest; rerun from that pass, fixing each finding in its own pass, through every later pass. Clear `review`, then run `--pass 5` again.

**6. File.** Only once pass 5 exits 0, write each task as an issue (steps 4 to 12 above): its checks, its `blockedBy` as "Blocks start" lines both ways, its files as the Modules line, its milestone and priority as labels. Keep the plan file as the record of what was filed.
