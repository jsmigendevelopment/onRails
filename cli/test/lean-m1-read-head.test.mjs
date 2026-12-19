// #3095 slice 2: scripts/lean/read-head.mjs prices the opening excerpt a shell `head` reads. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, excerpt, format, parseHead, readHead } from "../../scripts/lean/read-head.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/read-head.mjs", import.meta.url));
const KIT = "/kit/.agents/skills";
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const readCall = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `${KIT}/${path}` } }] } });
const log = (...lines) => `${[...lines, "private-log-text"].join("\n")}\n`;
// Four lines, 40 UTF-8 bytes: "# Alphé\r\n" is 10 (é is 2 bytes, CRLF kept), then 12, 11 and 7.
const ENTRY = "# Alphé\r\nUse when x.\nthird line\nfourth\n";
const zero = { headReads: 0, excerptLines: 0, excerptBytes: 0, fullBytes: 0, unpriced: 0 };

function fixture(...lines) {
  const dir = tmp("onrails-lean-readhead-");
  put(dir, "skills/alpha/SKILL.md", ENTRY);
  put(dir, "skills/alpha/references/short.md", "x\ny\nz");
  put(dir, "skills/beta/SKILL.md", "b\n");
  put(dir, "logs/run-private-name.jsonl", log(...lines));
  return dir;
}
const run = (dir, ...flags) => spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });

test("AC-12-2: head -n 2 on a four-line skill prices the 22 excerpt bytes apart from the 40-byte full file", () => {
  const dir = fixture(bash(`head -n 2 ${KIT}/alpha/SKILL.md`), bash("head -n 2 /etc/hosts"), readCall("beta/SKILL.md"));
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.label, LABEL);
  assert.equal(r.status, "measured");
  assert.equal(r.files, 1);
  assert.deepEqual(r.skills.alpha, { headReads: 1, excerptLines: 2, excerptBytes: 22, fullBytes: 40, unpriced: 0 });
  assert.deepEqual(r.skills.beta, zero);
  assert.deepEqual(r.totals, { headReads: 1, excerptLines: 2, excerptBytes: 22, fullBytes: 40, unpriced: 0 });
  assert.deepEqual(r.unpriced, { unsupported: 0, unresolved: 0 });
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /Head excerpts: 22 bytes in 2 lines over 1 reads; the full files would be 40 bytes\./);
  assert.match(text.stdout, /\| alpha \| 1 \| 2 \| 22 \| 40 \| 0 \|/);
  assert.doesNotMatch(text.stdout + out.stdout, /private|SKILL\.md|\/kit|hosts|head -n/);
});

test("AC-12-2: other line-count forms are priced exactly and unsupported forms stay unpriced", () => {
  const sentinel = join(tmp("onrails-lean-readhead-"), "ran");
  const dir = fixture(
    bash(`head -3 ${KIT}/alpha/SKILL.md`),
    bash(`head '${KIT}/alpha/references/short.md'`),
    bash(`head -c 20 ${KIT}/alpha/SKILL.md`),
    bash(`cat ${KIT}/alpha/SKILL.md | head -n 2`),
    bash(`head -n -1 ${KIT}/alpha/SKILL.md`),
    bash(`head -n 2 ${KIT}/alpha/SKILL.md ${KIT}/beta/SKILL.md`),
    bash(`head -n 2 $(touch ${sentinel}) ${KIT}/alpha/SKILL.md`),
    bash(`head -n 2 ${KIT}/alpha/references/missing.md`),
  );
  const r = readHead([join(dir, "logs")], join(dir, "skills"));
  assert.equal(r.status, "measured");
  // -3: 10 + 12 + 11 = 33 of 40. Default 10 lines on a 3-line, 5-byte reference without a final newline: all 5.
  assert.deepEqual(r.skills.alpha, { headReads: 2, excerptLines: 6, excerptBytes: 38, fullBytes: 45, unpriced: 6 });
  assert.deepEqual(r.unpriced, { unsupported: 5, unresolved: 1 });
  assert.deepEqual(r.totals, { headReads: 2, excerptLines: 6, excerptBytes: 38, fullBytes: 45, unpriced: 6 });
  assert.equal(existsSync(sentinel), false, "command text must never run");
});

test("AC-12-2: empty input and unsupported-only input are unmeasured, not a zero-byte success", () => {
  for (const dir of [fixture(), fixture(bash(`head -c 5 ${KIT}/alpha/SKILL.md`))]) {
    const out = run(dir, "--json");
    assert.equal(out.status, 0, out.stderr);
    const r = JSON.parse(out.stdout);
    assert.equal(r.status, "unmeasured");
    assert.equal(r.totals.headReads, 0);
    assert.match(format(r), /Head excerpts: unmeasured \(no priced head read in 1 log files\)/);
  }
});

test("AC-12-2: parsing and excerpt helpers", () => {
  assert.deepEqual(parseHead("head --lines=2 skills/alpha/SKILL.md"), { lines: 2, file: "skills/alpha/SKILL.md" });
  assert.deepEqual(parseHead("head --lines 4 -- skills/alpha/SKILL.md"), { lines: 4, file: "skills/alpha/SKILL.md" });
  assert.deepEqual(parseHead("head -n0 skills/alpha/SKILL.md"), { lines: 0, file: "skills/alpha/SKILL.md" });
  assert.equal(parseHead("head -n 2 skills/alpha/SKILL.md > out"), undefined);
  assert.equal(parseHead("head -n 2 'skills/alpha/SKILL.md"), undefined);
  assert.equal(parseHead("head -q -n 2 skills/alpha/SKILL.md"), undefined);
  assert.deepEqual(excerpt(Buffer.from(ENTRY), 2), { lines: 2, bytes: 22 });
  assert.deepEqual(excerpt(Buffer.from(""), 2), { lines: 0, bytes: 0 });
});

test("bad arguments or a missing log path exit 2", () => {
  const none = spawnSync(process.execPath, [SCRIPT, "--json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(none.status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, join(tmp("onrails-lean-readhead-"), "nope")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
});
