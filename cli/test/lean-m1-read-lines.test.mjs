// #3095 slice 1: scripts/lean/read-lines.mjs prices bounded Read calls by the lines they select. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, readLines, selection } from "../../scripts/lean/read-lines.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/read-lines.mjs", import.meta.url));
// Four lines with their actual endings: "one\n" 4 B, "twö\r\n" 6 B (ö is 2 B), "three\n" 6 B, "four" 4 B (no ending) = 20 B.
const KIT = "one\ntwö\r\nthree\nfour";
const read = (path, extra = {}) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/home/private-project/.agents/skills/${path}`, ...extra } }] } });
const log = (...lines) => `${[...lines, "$ echo private-log-text"].join("\n")}\n`;

function fixture(...lines) {
  const dir = tmp("onrails-lean-readlines-");
  put(dir, "skills/alpha/SKILL.md", "entry\n");
  put(dir, "skills/alpha/references/kit.md", KIT);
  put(dir, "logs/session-private.jsonl", log(...lines));
  return dir;
}
const run = (dir, ...flags) => spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const totals = (over) => ({ reads: 1, boundedReads: 0, selectedLines: 0, selectedBytes: 0, fullBytes: 20, savedBytes: 0, unresolved: 0, unpriced: 0, ...over });

test("AC-12-1: a Read of lines two and three of a four-line kit file counts only those lines and their line endings", () => {
  const dir = fixture(read("alpha/references/kit.md", { offset: 2, limit: 2 }));
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.label, LABEL);
  assert.equal(r.status, "measured");
  assert.equal(r.files, 1);
  const want = totals({ boundedReads: 1, selectedLines: 2, selectedBytes: 12, savedBytes: 8 });
  assert.deepEqual(r.totals, want);
  assert.deepEqual(r.skills, { alpha: want });
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /Selected: 12 bytes in 2 lines over 1 reads \(1 bounded\)\. Whole files: 20 bytes\. Not read: 8 bytes\./);
  assert.doesNotMatch(`${out.stdout}${text.stdout}`, /private|kit\.md|references|home|session/);
});

test("AC-12-1 control: a full read of the same file counts all four lines, 20 bytes", () => {
  const r = readLines([join(fixture(read("alpha/references/kit.md")), "logs")], join(fixture(), "skills"));
  assert.equal(r.status, "measured");
  assert.deepEqual(r.totals, totals({ selectedLines: 4, selectedBytes: 20 }));
});

test("AC-12-1: both reads in one session add up, and a limit past the end stops at the last line", () => {
  const dir = fixture(read("alpha/references/kit.md", { offset: 2, limit: 2 }), read("alpha/references/kit.md", { offset: 4, limit: 10 }));
  const r = readLines([join(dir, "logs")], join(dir, "skills"));
  assert.deepEqual(r.totals, { reads: 2, boundedReads: 2, selectedLines: 3, selectedBytes: 16, fullBytes: 40, savedBytes: 24, unresolved: 0, unpriced: 0 });
});

test("AC-12-1: empty input is unavailable, not a measured zero", () => {
  for (const dir of [fixture(), fixture(read("alpha/references/missing.md", { offset: 2, limit: 2 }))]) {
    const out = run(dir, "--json");
    assert.equal(out.status, 0, out.stderr);
    const r = JSON.parse(out.stdout);
    assert.equal(r.status, "unavailable");
    assert.equal(r.totals.reads, 0);
    assert.equal(r.totals.selectedBytes, 0);
    assert.match(run(dir).stdout, /Selected bytes: unavailable/);
  }
  const missing = readLines([join(fixture(read("alpha/references/missing.md")), "logs")], join(fixture(), "skills"));
  assert.equal(missing.totals.unresolved, 1);
});

test("AC-12-1: an invalid offset or limit is unpriced, and non-kit reads are ignored", () => {
  const dir = fixture(
    read("alpha/references/kit.md", { offset: -1, limit: 2 }),
    read("alpha/references/kit.md", { offset: 2, limit: 0 }),
    read("alpha/references/kit.md", { offset: "2", limit: 2 }),
    read("nope/SKILL.md", { offset: 2, limit: 2 }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/tmp/other.md", offset: 2, limit: 2 } }] } }),
  );
  const r = readLines([join(dir, "logs")], join(dir, "skills"));
  assert.equal(r.status, "unavailable");
  assert.deepEqual(r.totals, { reads: 0, boundedReads: 0, selectedLines: 0, selectedBytes: 0, fullBytes: 0, savedBytes: 0, unresolved: 0, unpriced: 3 });
  assert.deepEqual(Object.keys(r.skills), ["alpha"]);
});

test("selection: offset 0 reads from line 1; offset past the end selects nothing", () => {
  assert.deepEqual(selection(KIT, 0, 1), { lines: 1, bytes: 4 });
  assert.deepEqual(selection(KIT, 9, 2), { lines: 0, bytes: 0 });
  assert.equal(selection(KIT, 1.5, 2), undefined);
});

test("bad arguments exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus", "x"], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "/nonexistent-log-path"], { encoding: "utf8", env: safeEnv() }).status, 2);
});
