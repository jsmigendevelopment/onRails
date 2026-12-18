// #2618: scripts/lean/listing-cost.mjs shows each skill's exact listing bytes for one target. Synthetic skills only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL } from "../../scripts/lean/listing-cost.mjs";
import { measureTarget } from "../../scripts/lean/context-size.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/listing-cost.mjs", import.meta.url));
const skill = (name, desc) => `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody text that the listing never counts.\n`;

/** A repo whose only listing lines are "- ask: Go" and "- build: Run". */
function fixture() {
  const root = tmp("onrails-listing-cost-");
  put(root, ".agents/skills/ask/SKILL.md", skill("ask", "Go"));
  put(root, ".agents/skills/build/SKILL.md", skill("build", "Run"));
  return root;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-2618-1: WHEN the only listing lines are \"- ask: Go\" and \"- build: Run\" THEN ask costs 10 bytes and build 13", () => {
  const root = fixture();
  const out = run("--json", "--target", "codex", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.label, LABEL);
  assert.deepEqual(report.rows, [
    { skill: "build", bytes: 13, tokens: 4 },
    { skill: "ask", bytes: 10, tokens: 3 },
  ]);
  assert.deepEqual(report.totals, { skills: 2, bytes: 23, tokens: 6 });
  const skillsPart = measureTarget(root, "codex").parts.find((p) => p.part === "skills");
  assert.equal(skillsPart.bytes, report.totals.bytes, "the per-skill bytes add up to context-size's skills part");
});

test("WHEN the report prints as text THEN it holds the names and counts in a table", () => {
  const out = run("--root", fixture());
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /\| 1 \| build \| 13 \| 4 \|\n\| 2 \| ask \| 10 \| 3 \|/);
  assert.match(out.stdout, /Total: 2 skills, 23 bytes/);
  assert.doesNotMatch(out.stdout, /Body text/);
});

test("WHEN the target has no skills folder THEN the report is empty, not an error", () => {
  const out = run("--json", "--target", "claude-code", "--root", fixture());
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).totals, { skills: 0, bytes: 0, tokens: 0 });
});

test("WHEN an argument is unknown THEN the script prints its usage and exits 2", () => {
  for (const args of [["--target", "nope"], ["--root"], ["--verbose"]]) {
    const out = run(...args);
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /usage: listing-cost\.mjs/);
  }
});
