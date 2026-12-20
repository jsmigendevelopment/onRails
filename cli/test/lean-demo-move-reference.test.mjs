// #3340 slice 2 (M1, docs/lean-core.md): scripts/lean/examples/m1-move-reference shows a reference that grows by 50
// bytes and is opened twice in a session that also opens its skill entry, replayed with the existing
// scripts/lean/reference-replay.mjs. Synthetic inputs only, no model call. The expected counts are worked out here from
// the example's files and log on disk, never from the CLI's own helpers, and the exit code alone is never the proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/reference-replay.mjs";
const REL = "scripts/lean/examples/m1-move-reference";
const EXAMPLE = join(REPO, REL);
const ENTRY = "skills/demo/SKILL.md";
const REFERENCE = "skills/demo/references/detail.md";
const LOG = "logs/session-1.txt";

/** UTF-8 bytes of an example file, cross-checked against its stat size. */
function bytes(rel) {
  const path = join(EXAMPLE, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** Calls in the log that open `suffix`: one log line is one call. */
function opens(suffix) {
  return readFileSync(join(EXAMPLE, LOG), "utf8").split("\n").filter((l) => l.includes(`skills/${suffix}`)).length;
}

/** The README's command, run from the repository root as a maintainer would copy it. */
function run(...extra) {
  const args = ["--before", `${REL}/before/skills`, "--after", `${REL}/after/skills`, `${REL}/logs`];
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-3340-2: the example's reference grows by 50 bytes, the entry is unchanged, and the session opens both", () => {
  assert.equal(bytes(`after/${REFERENCE}`) - bytes(`before/${REFERENCE}`), 50);
  assert.equal(readFileSync(join(EXAMPLE, "before", ENTRY), "utf8"), readFileSync(join(EXAMPLE, "after", ENTRY), "utf8"));
  assert.ok(bytes(`before/${ENTRY}`) > 0, "the entry has bytes that would show up if it were wrongly priced");
  assert.equal(opens("demo/SKILL.md"), 1);
  assert.equal(opens("demo/references/detail.md"), 2);
});

test("AC-3340-2: a reference that grows by 50 bytes and is opened twice alongside a skill entry is attributed 100 extra bytes alone", () => {
  const reads = opens("demo/references/detail.md");
  const beforeBytes = reads * bytes(`before/${REFERENCE}`);
  const afterBytes = reads * bytes(`after/${REFERENCE}`);
  const r = JSON.parse(run("--json"));
  assert.equal(r.sessions, 1);
  assert.deepEqual(Object.keys(r.skills), ["demo"]);
  const want = { status: "measured", referenceReads: reads, beforeBytes, afterBytes, savedBytes: beforeBytes - afterBytes, missingReads: 0, unresolved: 0 };
  assert.deepEqual(r.skills.demo, want);
  assert.deepEqual(r.total, want);
  assert.equal(r.total.savedBytes, -100, "100 extra bytes, a negative saving");
  assert.equal(r.total.beforeBytes, 60, "the entry's bytes are not in the reference subtotal");
});

test("AC-3340-2: the README's worked result and command match the CLI's text output", () => {
  const out = run();
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  const lines = out.split("\n").filter((l) => /^(\| demo \||Measured saving:)/.test(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "| demo | measured | 2 | 60 | 160 | -100 | 0 | 0 |");
  assert.match(lines[1], /^Measured saving: -100 bytes from 2 reference reads priced on both sides\./);
  for (const line of lines) assert.ok(readme.includes(line), `README shows: ${line}`);
  assert.ok(readme.includes(`node ${SCRIPT} \\\n  --before ${REL}/before/skills \\\n  --after ${REL}/after/skills \\\n  ${REL}/logs`), "README carries the command the test runs");
});
