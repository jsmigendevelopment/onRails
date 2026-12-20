# M1 example: entry reads and reference reads (busy-refs)

A synthetic, offline example for `scripts/lean/load-kinds.mjs`. It is a demonstration of the measurement, never observed release evidence.

**Case.** One session reads the `build` skill entry once and two of its references once each.

**Input.** `session.jsonl` is one made-up Claude Code transcript with three `Read` calls:

1. `.agents/skills/build/SKILL.md` (the entry)
2. `.agents/skills/build/references/code-style.md` (a reference)
3. `.agents/skills/build/references/evidence.md` (a reference)

**Run it** from the repository root:

```sh
node scripts/lean/load-kinds.mjs --json --skill build scripts/lean/examples/m1-busy-refs/session.jsonl
```

**Expected result:**

```json
{
  "files": 1,
  "skills": {
    "build": {
      "loads": 3,
      "entry": 1,
      "reference": 2
    }
  }
}
```

**How to read it.** `loads` is every file the session opened under `skills/build/`. `entry` counts reads of `SKILL.md`; `reference` counts reads under `references/`. Entry plus reference always equals loads, and loads matches `usage.mjs`'s "File loads" for the same logs. Here 1 entry read + 2 reference reads = 3 loads: the session opened the entry once, then went into the references for detail. If moving text from an entry into a reference worked, a real run shows the reference count rising only for the sessions that needed that detail.

**For a real run,** substitute your own local inputs:

- the log path: one transcript file, or a folder of them (Claude Code `.jsonl`, Codex rollout `.jsonl`, or `$ command` shell logs);
- `--skill <name>`: the skill to report, or drop it to list every kit skill plus `(other)`;
- `--skills <dir>`: only if your skills folder is not this checkout's `.agents/skills`.

Drop `--json` for a table. The report holds kit skill names and counts only, and reads nothing over the network.

Test: `node --test cli/test/lean-demo-busy-refs.test.mjs`.
