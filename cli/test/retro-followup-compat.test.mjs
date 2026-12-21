// #3632 slice 2, AC-4: older Actions tables still carry over, and no finding prose leaves through the follow-up record or view.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv } from "./helpers.mjs";
import { parseActions, retroActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";
import { dueLines, followupFile, followupLines, recordFacts } from "../../.agents/skills/retro/scripts/retro-actions.mjs";
import { NOW, fact, repo, retro } from "./retro-followup-fixtures.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/retro/scripts/retro-actions.mjs", import.meta.url));
const PRIVATE = "Quillmoor"; // a made-up private name, planted in a finding and in the facts
const LEGACY = "# Retro\n\n## Actions\n\n| Finding | Action | Owner | Check on a future run | Link |\n|---|---|---|---|---|\n| Slow | project: cache | loop | under 10 min | #7 |\n";

function setup() {
  return repo({
    "docs/retros/2026-12-08-run.md": LEGACY,
    "docs/retros/2026-12-10-run.md": retro([["RA-20261210-1", `${PRIVATE} sync stalls`, `project: fix the ${PRIVATE} step`, "loop", "next run", "act", "stalls: 0", "#42", ""]]),
  });
}

test("AC-4: WHEN a legacy table sits beside the current one THEN the old row still parses and carry-over and the due list are unchanged", () => {
  const dir = setup();
  const [old] = parseActions(LEGACY);
  assert.deepEqual([old.id, old.owner, old.refs], ["", "loop", [7]]);
  assert.deepEqual(retroActions(dir, "2026-12-20").actions.map((a) => a.id), ["RA-20261210-1"], "the older table is read, not carried");
  const due = dueLines({ dir, now: NOW, issues: [{ number: 42, state: "CLOSED" }] });
  assert.equal(due[0], "due retro actions: 1");
  assert.match(due[1], /owner loop · due next run · act · issue closed; not verified/);
});

test("AC-4: WHEN facts carry finding prose or a sentence as evidence THEN the record keeps only the known fields and the view shows no prose", () => {
  const dir = setup();
  const counts = recordFacts(dir, [
    { ...fact(), finding: `${PRIVATE} sync stalls`, lesson: `The ${PRIVATE} step`, action: "fix it" },
    fact({ evidence: `the ${PRIVATE} run looked fine`, checked: "2026-12-16" }),
  ]);
  assert.deepEqual(counts, { added: 1, repeated: 0, skipped: 1 });
  const kept = readFileSync(followupFile(dir), "utf8");
  assert.doesNotMatch(kept, new RegExp(PRIVATE, "i"));
  assert.deepEqual(Object.keys(JSON.parse(kept)), ["id", "repo", "issue", "commit", "checked", "result", "evidence"]);
  assert.match(followupFile(dir), /[\\/]\.git[\\/]onrails[\\/]retro-followup\.jsonl$/, "kept in the clone's git folder, never committed");
  assert.doesNotMatch(followupLines({ dir, now: NOW }).join("\n"), new RegExp(PRIVATE, "i"));
});

test("AC-4: WHEN the command runs THEN record and followup work, due keeps its usage, and a bad facts file names no content", () => {
  const dir = setup();
  const env = safeEnv({ GIT_CONFIG_NOSYSTEM: "1" });
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--dir", dir], { cwd: dir, encoding: "utf8", env });
  put(dir, "facts.json", JSON.stringify([fact()]));
  assert.match(run("record", "--evidence", join(dir, "facts.json")).stdout, /1 added, 0 already kept, 0 not facts/);
  assert.match(run("followup", "--now", "2026-12-20T12:00:00Z").stdout, /verified 1 of 1 rechecked/);
  assert.equal(run("due", "--evidence", join(dir, "facts.json")).status, 2, "due takes no facts");
  put(dir, "bad.json", `[{"finding": "${PRIVATE}"`);
  const bad = run("record", "--evidence", join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.doesNotMatch(bad.stderr, new RegExp(PRIVATE, "i"));
});
