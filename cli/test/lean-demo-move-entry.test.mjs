// #3340 slice 1 (M1, docs/lean-core.md): scripts/lean/examples/m1-move-entry shows a skill entry that shrinks by 80
// bytes and is opened three times in a session that also opens its reference once, replayed with the existing
// scripts/lean/entry-replay.mjs. Synthetic inputs only, no model call. The expected counts are worked out here from
// the example's files and log on disk, never from the CLI's own helpers, and the exit code alone is never the proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/entry-replay.mjs";
const REL = "scripts/lean/examples/m1-move-entry";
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

/** Log lines that open `suffix`: one log line is one call. */
function callsOpening(suffix) {
  return readFileSync(join(EXAMPLE, LOG), "utf8").split("\n").filter((l) => l.includes(`skills/${suffix}`));
}

/** The README's command, run from the repository root as a maintainer would copy it. */
function run(...extra) {
  const args = ["--before", `${REL}/before/skills`, "--after", `${REL}/after/skills`, `${REL}/logs`];
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-3340-1: the example's entry shrinks by 80 bytes, is opened three times, and the reference has one separate call", () => {
  assert.equal(bytes(`before/${ENTRY}`) - bytes(`after/${ENTRY}`), 80);
  assert.notEqual(bytes(`after/${REFERENCE}`), bytes(`before/${REFERENCE}`), "the reference changes, so pricing it would move the figure");
  const entryCalls = callsOpening("demo/SKILL.md");
  const referenceCalls = callsOpening("demo/references/detail.md");
  assert.equal(entryCalls.length, 3);
  assert.equal(referenceCalls.length, 1);
  assert.ok(!referenceCalls[0].includes("SKILL.md"), "the reference call is separate from every entry call");
});

test("AC-3340-1: an entry that shrinks by 80 bytes with three reads and one separate reference call is attributed 240 saved bytes alone", () => {
  const reads = callsOpening("demo/SKILL.md").length;
  const beforeBytes = bytes(`before/${ENTRY}`);
  const afterBytes = bytes(`after/${ENTRY}`);
  const r = JSON.parse(run("--json"));
  assert.equal(r.sessions, 1);
  assert.deepEqual(r.rows, [{ skill: "demo", entryReads: reads, beforeBytes, afterBytes, savedBytes: reads * (beforeBytes - afterBytes) }]);
  assert.deepEqual(r.total, { entryReads: 3, savedBytes: 240 });
  assert.equal(r.referencesExcluded, 1, "the reference read is counted but not priced");
  assert.deepEqual(r.absent, []);
});

test("AC-3340-1: the README's worked result and command match the CLI's text output", () => {
  const out = run();
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  const lines = out.split("\n").filter((l) => /^(\| demo \||Measured saving:)/.test(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "| demo | 3 | 221 | 141 | 240 |");
  assert.equal(lines[1], "Measured saving: 240 bytes from 3 entry reads. Reference reads excluded: 1.");
  for (const line of lines) assert.ok(readme.includes(line), `README shows: ${line}`);
  assert.ok(readme.includes(`node ${SCRIPT} \\\n  --before ${REL}/before/skills \\\n  --after ${REL}/after/skills \\\n  ${REL}/logs`), "README carries the command the test runs");
});
