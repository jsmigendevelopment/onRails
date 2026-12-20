// #3340 slice 4 (M1, docs/lean-core.md): the offline example scripts/lean/examples/m1-move-lines, run through the real
// scripts/lean/read-lines.mjs CLI exactly as its README says, from the repository root. Synthetic input only.
// One bounded Read (offset 2, limit 1) of a three-line ASCII reference "aa\nbbbb\ncc\n" selects "bbbb\n": 5 bytes,
// priced against the whole file's 11. The expected counts are worked out here from the example's own bytes, never
// from the CLI or its expected.json, and the exit code alone is never taken as proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const EXAMPLE = "scripts/lean/examples/m1-move-lines";
const SKILLS = `${EXAMPLE}/skills`;
const LOGS = `${EXAMPLE}/logs`;
const REFERENCE = join(REPO, SKILLS, "demo/references/lines.txt");
const run = (...flags) => spawnSync(process.execPath, ["scripts/lean/read-lines.mjs", ...flags, "--skills", SKILLS, LOGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });

/** Independent result: split the reference's raw bytes at each LF and take line 2, the one the logged Read selects. */
function worked() {
  const raw = readFileSync(REFERENCE);
  assert.equal(raw.length, statSync(REFERENCE).size);
  const lines = [];
  for (let start = 0, i = 0; i < raw.length; i += 1) {
    if (raw[i] === 0x0a) { lines.push(raw.subarray(start, i + 1)); start = i + 1; }
  }
  assert.deepEqual(lines.map(String), ["aa\n", "bbbb\n", "cc\n"], "the reference is aa, bbbb and cc with LF after each");
  const selected = lines[1].length;
  return { reads: 1, boundedReads: 1, selectedLines: 1, selectedBytes: selected, fullBytes: raw.length, savedBytes: raw.length - selected, unresolved: 0, unpriced: 0 };
}

test("AC-3340-4: one bounded call reading the middle line prices five selected bytes against eleven for the whole file", () => {
  const want = worked();
  assert.equal(want.selectedBytes, 5);
  assert.equal(want.fullBytes, 11);
  assert.equal(want.savedBytes, 6);

  const log = readFileSync(join(REPO, LOGS, "session.jsonl"), "utf8").split("\n").filter(Boolean);
  assert.equal(log.length, 1, "the log holds one call");
  const call = JSON.parse(log[0]).message.content;
  assert.deepEqual(call.map((p) => [p.name, p.input.offset, p.input.limit]), [["Read", 2, 1]], "one bounded Read of line 2");

  const out = run("--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.status, "measured");
  assert.equal(r.files, 1);
  assert.deepEqual(r.skills, { demo: want });
  assert.deepEqual(r.totals, want);

  const text = run();
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /Selected: 5 bytes in 1 lines over 1 reads \(1 bounded\)\. Whole files: 11 bytes\. Not read: 6 bytes\./);
});

test("AC-3340-4: the folder's worked result matches the CLI and the independent counts", () => {
  const expected = JSON.parse(readFileSync(join(REPO, EXAMPLE, "expected.json"), "utf8"));
  assert.deepEqual(expected.totals, worked());
  const out = run("--json");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected);
});

test("AC-3340-4: the README's command is the one this test runs, and it names the real-run substitutes", () => {
  const readme = readFileSync(join(REPO, EXAMPLE, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/read-lines.mjs --json --skills ${SKILLS} ${LOGS}`), "copyable command from the repo root");
  assert.match(readme, /--skills \.agents\/skills/);
  assert.match(readme, /~\/\.claude\/projects\/<project>\//);
});
