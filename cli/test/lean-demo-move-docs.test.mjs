// #3340 slice 5 (M1, docs/lean-core.md): scripts/lean/examples/m1-move-docs shows a session that reads a 90-byte indexed
// guide twice and a skill entry once, priced with the existing scripts/lean/docs-entry-cost.mjs. Synthetic inputs only,
// no model call. The expected counts are worked out here from the example's files and log on disk, never from the CLI's
// own helpers, and the exit code alone is never the proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/docs-entry-cost.mjs";
const REL = "scripts/lean/examples/m1-move-docs";
const EXAMPLE = join(REPO, REL);
const GUIDE = "docs/demo/GUIDE.md";
const LOG = "logs/session-1.txt";

/** UTF-8 bytes of an example file, cross-checked against its stat size. */
function bytes(rel) {
  const path = join(EXAMPLE, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** Calls in the log that open `path`: one log line is one call. */
function opens(path) {
  return readFileSync(join(EXAMPLE, LOG), "utf8").split("\n").filter((l) => l.includes(path)).length;
}

/** The README's command, run from the repository root as a maintainer would copy it. */
function run(...extra) {
  const args = ["--docs", `${REL}/docs`, `${REL}/logs`];
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-3340-5: the example's guide is 90 bytes and indexed, and the session reads it twice and a skill entry once", () => {
  assert.equal(bytes(GUIDE), 90);
  assert.match(readFileSync(join(EXAMPLE, "docs/README.md"), "utf8"), /demo\/GUIDE\.md/, "the docs index lists the guide");
  assert.equal(opens(".agents/docs/demo/GUIDE.md"), 2);
  assert.equal(opens(".agents/skills/demo/SKILL.md"), 1);
  assert.equal(opens(".agents/docs/README.md"), 0, "the session never opens the index");
  assert.equal(readFileSync(join(EXAMPLE, LOG), "utf8").trim().split("\n").length, 3, "three calls, nothing else");
});

test("AC-3340-5: two reads of a 90-byte guide and one skill entry read attribute 180 bytes to the guide alone", () => {
  const reads = opens(".agents/docs/demo/GUIDE.md");
  const guide = { reads, bytes: reads * bytes(GUIDE), unresolved: 0 };
  const r = JSON.parse(run("--json"));
  assert.equal(r.files, 1);
  assert.equal(r.calls, 3);
  assert.deepEqual(Object.keys(r.guides), ["demo"]);
  assert.deepEqual(r.guides.demo, guide);
  assert.deepEqual(r.totals, guide);
  assert.equal(r.totals.bytes, 180, "2 reads × 90 bytes");
  assert.equal(r.skillReads, 1, "the skill entry read is counted beside the guides");
  assert.equal(r.totals.reads, 2, "the skill entry read is not in the guide subtotal");
  assert.deepEqual(r.index, { reads: 0, bytes: 0 });
});

test("AC-3340-5: the README's worked result and command match the CLI's text output", () => {
  const out = run();
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  const lines = out.split("\n").filter((l) => /^(\| (demo|Total) \||Docs index:)/.test(l));
  assert.deepEqual(lines, [
    "| demo | 2 | 180 | 0 |",
    "| Total | 2 | 180 | 0 |",
    "Docs index: 0 reads, 0 bytes. Skill-file reads, outside the guide total: 1.",
  ]);
  for (const line of lines) assert.ok(readme.includes(line), `README shows: ${line}`);
  assert.ok(readme.includes(`node ${SCRIPT} \\\n  --docs ${REL}/docs \\\n  ${REL}/logs`), "README carries the command the test runs");
  assert.ok(readme.includes(`| \`docs/README.md\` | ${bytes("docs/README.md")} |`), "README states the index's real size");
});
