# M1 example: project skill changes and the listing size (local-installed-listing)

A synthetic, offline example for `scripts/lean/installed-listing.mjs`. It is a demonstration of the measurement, never observed project data.

**Case.** A project adds one skill, drops another and lengthens one description, with different changes on each host.

**Input.** Two made-up project roots, each with `.claude/skills` (Claude Code) and `.agents/skills` (Codex):

- `clean/`: the kit as installed, with skills `alpha`, `beta` and `gamma` on both hosts.
- `installed/`: the same kit after local project changes:
  - Claude Code adds `delta`, drops `beta` and lengthens `alpha`'s description by 27 bytes.
  - Codex adds `epsilon`, drops `gamma` and lengthens `beta`'s description by 8 bytes.

Each skill's listing line is `- name: description` plus a newline, as `context-size.mjs` counts it.

**Run it** from the repository root:

```sh
node scripts/lean/installed-listing.mjs --json --installed scripts/lean/examples/m1-local-installed-listing/installed --clean scripts/lean/examples/m1-local-installed-listing/clean
```

**Expected result:**

```json
{
  "targets": 2,
  "measured": 2,
  "unavailable": 0,
  "reconciled": true,
  "rows": [
    {
      "target": "claude-code",
      "status": "measured",
      "installedBytes": 126,
      "cleanBytes": 97,
      "added": { "count": 1, "bytes": 33 },
      "removed": { "count": 1, "bytes": 31 },
      "changed": { "count": 1, "bytes": 27 },
      "total": 29,
      "reconciled": true
    },
    {
      "target": "codex",
      "status": "measured",
      "installedBytes": 130,
      "cleanBytes": 97,
      "added": { "count": 1, "bytes": 58 },
      "removed": { "count": 1, "bytes": 33 },
      "changed": { "count": 1, "bytes": 8 },
      "total": 33,
      "reconciled": true
    }
  ]
}
```

**Expected counts:**

| Host | Added | Removed | Changed | Added − removed + changed | Installed − clean |
|---|---|---|---|---|---|
| Claude Code | +33 B (`delta`) | −31 B (`beta`) | +27 B (`alpha`) | 29 B | 126 − 97 = 29 B |
| Codex | +58 B (`epsilon`) | −33 B (`gamma`) | +8 B (`beta`) | 33 B | 130 − 97 = 33 B |

**How to read it.** A removed skill subtracts from the total. Counted as an addition instead, Claude Code would show 33 + 31 + 27 = 91 B against a real change of 29 B, and `reconciled` would be false. The two hosts change different skills by different amounts, so each one gets its own row. Neither host's numbers are averaged into the other's.

**For a real run,** substitute your own local roots: `--installed` is your project and `--clean` is a fresh `npx onrails init` of the same kit version in an empty folder. Drop `--json` for a text report. The report holds counts and bytes only, never a skill name or description, and reads nothing over the network.

Test: `node --test cli/test/lean-m1-local-installed-listing.test.mjs`.
