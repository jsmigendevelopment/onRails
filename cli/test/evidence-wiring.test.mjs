// #1349: the skill text names the evidence commands, docs/evidence/ is a hot spot and a generated path, and the
// record writer accepts the claim-mismatch send-back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { safeEnv } from "./helpers.mjs";
import { HOT_SPOTS } from "../../.agents/skills/coordinate/scripts/overlap.mjs";
import { measure } from "../../.agents/skills/coordinate/scripts/pr-size.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const path = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const read = (p) => readFileSync(path(p), "utf8");
const SHA = "a".repeat(40);

test("AC-1349-8: build step 12 names evidence.mjs run, and coordinate 6.1 names evidence.mjs verify and its exits", () => {
  const build = read(".agents/skills/build/SKILL.md");
  const step12 = build.slice(build.indexOf("\n12. "), build.indexOf("\n13. "));
  assert.match(step12, /evidence\.mjs run --issue <n>/);
  assert.match(step12, /`Checks:`/);
  assert.match(step12, /Commit the records last/);
  const coordinate = coordinateText();
  assert.match(coordinate, /evidence\.mjs verify <n> --repo <owner>\/<repo> --sha <sha>/);
  assert.match(coordinate, /Exit 0: go on\. Exit 1: post `Checks: fail @ <sha>`/);
  assert.match(coordinate, /Exit 2 \(a usage or API error\)/);
  assert.match(coordinate, /send_back=claim-mismatch/);
  assert.match(coordinate, /A catch-up merge of main into the branch keeps the record valid/);
});

test("AC-1349-8: the synced copies carry the same text", () => {
  for (const copy of [".claude/skills/build/SKILL.md", ".claude/skills/coordinate/references/checks.md"]) {
    assert.match(read(copy), /evidence\.mjs (run|verify)/, copy);
  }
});

test("overlap: docs/evidence/ is a hot spot", () => {
  assert.ok(HOT_SPOTS.some(([pattern]) => pattern.test(`docs/evidence/7/${SHA}.jsonl`)));
  assert.ok(!HOT_SPOTS.some(([pattern]) => pattern.test("docs/evidences.md")));
});

test("pr-size: an evidence record isn't counted, any other file under docs/evidence/ is", () => {
  const file = (filename) => ({ filename, additions: 300, deletions: 0 });
  assert.equal(measure([file(`docs/evidence/7/${SHA}.jsonl`)], new Set()).total, 0);
  assert.equal(measure([file("docs/evidence/7/run.sh")], new Set()).total, 300);
  assert.equal(measure([file(`docs/evidence/x/${SHA}.jsonl`)], new Set()).total, 300);
});

test("AC-1349-7: the record writer accepts send_back=claim-mismatch on a failed job", () => {
  const args = ["line", "job", "job=build", "issue=7", "outcome=fail", "send_back=claim-mismatch", "model=m", "effort=e", "tool=t"];
  const r = spawnSync(process.execPath, [path(".agents/skills/coordinate/scripts/insights.mjs"), ...args], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  const bad = spawnSync(process.execPath, [path(".agents/skills/coordinate/scripts/insights.mjs"), ...args.map((a) => a.replace("claim-mismatch", "made-up"))], { encoding: "utf8", env: safeEnv() });
  assert.notEqual(bad.status, 0);
});
