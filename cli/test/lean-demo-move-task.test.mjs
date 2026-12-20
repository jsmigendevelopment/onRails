// #3340 slice 3 (M1): scripts/lean/examples/m1-move-task shows one paired task that saves 100 entry bytes but adds a
// 70-byte reference read, replayed with the existing scripts/lean/read-paths.mjs. Synthetic inputs only, no model call.
// The expected result is worked out here from the example's files on disk, not from the CLI's own helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/read-paths.mjs");
const REL = "scripts/lean/examples/m1-move-task";
const EXAMPLE = join(REPO, REL);
const OLD_ENTRY = "old/skills/demo/SKILL.md";
const NEW_ENTRY = "new/skills/demo/SKILL.md";
const REFERENCE = "new/skills/demo/references/detail.md";

/** UTF-8 bytes of an example file, cross-checked against its stat size. */
function bytes(rel) {
  const path = join(EXAMPLE, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The README's command, run from the repository root as a maintainer would copy it. */
function run(...extra) {
  const args = ["--old-skills", `${REL}/old/skills`, "--old-logs", `${REL}/old/logs`, "--new-skills", `${REL}/new/skills`, "--new-logs", `${REL}/new/logs`];
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-3340-3: the example's inputs save 100 entry bytes and add a 70-byte reference", () => {
  assert.equal(bytes(OLD_ENTRY) - bytes(NEW_ENTRY), 100);
  assert.equal(bytes(REFERENCE), 70);
  assert.match(readFileSync(join(EXAMPLE, "old/logs/task-1.txt"), "utf8"), /skills\/demo\/SKILL\.md/);
  assert.doesNotMatch(readFileSync(join(EXAMPLE, "old/logs/task-1.txt"), "utf8"), /references\//);
  assert.match(readFileSync(join(EXAMPLE, "new/logs/task-1.txt"), "utf8"), /skills\/demo\/references\/detail\.md/);
});

test("AC-3340-3: one paired task that saves 100 entry bytes but adds a 70-byte reference shows a net change of -30 bytes", () => {
  const oldBytes = bytes(OLD_ENTRY);
  const newBytes = bytes(NEW_ENTRY) + bytes(REFERENCE);
  const r = JSON.parse(run("--json"));
  assert.equal(r.status, "measured");
  assert.deepEqual(r.pairs, { measured: 1, unavailable: 0, unmatchedOld: 0, unmatchedNew: 0 });
  assert.deepEqual(r.measured, { oldBytes, newBytes, changeBytes: newBytes - oldBytes });
  assert.equal(r.measured.changeBytes, -30);
});

test("AC-3340-3: the README's worked result matches the CLI's text output", () => {
  const out = run();
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  const lines = out.split("\n").filter((l) => /^(Required reads|Measured pairs):/.test(l));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /200 bytes before, 170 bytes after, change -30 bytes over 1 paired tasks/);
  for (const line of lines) assert.ok(readme.includes(line), `README shows: ${line}`);
  assert.ok(readme.includes(`node scripts/lean/read-paths.mjs \\\n  --old-skills ${REL}/old/skills --old-logs ${REL}/old/logs \\\n  --new-skills ${REL}/new/skills --new-logs ${REL}/new/logs`), "README carries the command the test runs");
});
