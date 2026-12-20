// #3056 slice 4: scripts/lean/reference-repeat.mjs splits reference reads within each session into first reads and
// repeats, with calls from usage.mjs and sizes from reference-cost.mjs's inventory. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, format, referenceRepeat } from "../../scripts/lean/reference-repeat.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/reference-repeat.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const REF = "alpha/references/detail.md";

/** A kit with alpha's 300-byte reference and 1000-byte entry; each `sessions` item becomes one log file. */
function fixture(sessions, { dropRef = false } = {}) {
  const dir = tmp("onrails-lean-refrepeat-");
  put(dir, "skills/alpha/SKILL.md", "a".repeat(1000));
  if (!dropRef) put(dir, `skills/${REF}`, "r".repeat(300));
  sessions.forEach((lines, i) => put(dir, `logs/s${i + 1}.jsonl`, `${[...lines, "$ echo private-log-text"].join("\n")}\n`));
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const json = (dir) => {
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

const ROW = (o) => ({ status: "measured", referenceReads: 0, firstReads: 0, firstBytes: 0, repeatedReads: 0, repeatedBytes: 0, entryReads: 0, entryBytes: 0, unresolved: 0, ...o });

test("AC-1913064-1: two sessions opening a 300 B reference three times and once report 600 first and 600 repeated bytes", () => {
  const dir = fixture([
    [read("alpha/SKILL.md"), read(REF), bash(`cat .agents/skills/${REF}`), read(REF)],
    [read(REF), read("alpha/SKILL.md")],
  ]);
  const r = json(dir);
  assert.equal(r.label, LABEL);
  assert.equal(r.sessions, 2);
  // Entry reads stay separate: 2 × 1000 entry bytes never enter first or repeated bytes.
  const want = ROW({ referenceReads: 4, firstReads: 2, firstBytes: 600, repeatedReads: 2, repeatedBytes: 600, entryReads: 2, entryBytes: 2000 });
  assert.deepEqual(r.skills.alpha, want);
  assert.deepEqual(r.total, want);
  assert.deepEqual(r.repeated, { [REF]: { bytes: 300, sessions: 2, firstReads: 2, repeatedReads: 2, repeatedBytes: 600 } });
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| measured \| 4 \| 2 \| 600 \| 2 \| 600 \| 2 \| 2000 \| 0 \|$/m);
  assert.match(text.stdout, /^Measured: 600 first and 600 repeated bytes from 4 reference reads in 2 sessions\. Unresolved: 0\.$/m);
  assert.match(text.stdout, /^\| alpha\/references\/detail\.md \| 300 \| 2 \| 2 \| 2 \| 600 \|$/m);
  assert.doesNotMatch(text.stdout, /private/);
});

test("AC-1913064-1: the count resets per session and per reference", () => {
  const dir = fixture([[read(REF)], [read(REF)], [read(REF)]]);
  put(dir, "skills/alpha/references/other.md", "o".repeat(50));
  put(dir, "logs/s4.jsonl", `${[read(REF), read("alpha/references/other.md"), read("alpha/references/other.md")].join("\n")}\n`);
  const r = json(dir);
  assert.deepEqual(r.skills.alpha, ROW({ referenceReads: 6, firstReads: 5, firstBytes: 1250, repeatedReads: 1, repeatedBytes: 50 }));
  assert.deepEqual(Object.keys(r.repeated), ["alpha/references/other.md"]);
});

test("AC-1913064-2: a read whose reference is missing from the inventory is unavailable and out of the measured denominator", () => {
  const dir = fixture([[read(REF), read(REF), read(REF)], [read(REF)]], { dropRef: true });
  const r = json(dir);
  const want = { ...ROW({ unresolved: 4 }), status: "unavailable", firstBytes: null, repeatedBytes: null };
  assert.deepEqual(r.skills.alpha, want);
  assert.deepEqual(r.total, want);
  assert.deepEqual(r.repeated, {});
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^Measured: unavailable \(0 reference reads priced\)\. Unresolved: 4\.$/m);
  assert.doesNotMatch(text.stdout, /\| alpha \| measured|detail\.md/);
});

test("AC-1913064-2: entry reads alone are no reference evidence: unavailable, never zero repeats", () => {
  const r = json(fixture([[read("alpha/SKILL.md"), read("alpha/SKILL.md"), bash("ls")]]));
  assert.deepEqual(r.total, { ...ROW({ entryReads: 2, entryBytes: 2000 }), status: "unavailable", firstBytes: null, repeatedBytes: null });
});

test("unresolved paths count apart from measured reads and never print", () => {
  const dir = fixture([[read(REF), read("alpha/references/../../../secret-private-path.md"), read("alpha/references/private-name.md")]]);
  const r = json(dir);
  assert.deepEqual([r.skills.alpha.referenceReads, r.skills.alpha.unresolved], [1, 2]);
  const text = run(dir);
  assert.match(text.stdout, /^No reference was reopened within a session\.$/m);
  assert.doesNotMatch(text.stdout, /private|secret/);
});

test("referenceRepeat and format agree on totals across skills", () => {
  const dir = fixture([[read(REF), read(REF)]]);
  put(dir, "skills/beta/references/x.md", "x".repeat(100));
  put(dir, "logs/s2.jsonl", `${[read("beta/references/x.md"), read("beta/references/x.md"), read("beta/references/x.md")].join("\n")}\n`);
  const r = referenceRepeat([join(dir, "logs")], join(dir, "skills"));
  assert.deepEqual([r.skills.alpha.repeatedBytes, r.skills.beta.repeatedBytes, r.total.firstBytes, r.total.repeatedBytes], [300, 200, 400, 500]);
  assert.match(format(r), /^Measured: 400 first and 500 repeated bytes from 5 reference reads in 2 sessions\. Unresolved: 0\.$/m);
});

test("bad arguments, a missing skills folder and a missing log path exit 2", () => {
  const opts = { encoding: "utf8", env: safeEnv() };
  assert.equal(spawnSync(process.execPath, [SCRIPT], opts).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], opts).status, 2);
  const dir = fixture([[]]);
  const noTree = spawnSync(process.execPath, [SCRIPT, "--skills", join(dir, "nope"), join(dir, "logs")], opts);
  assert.equal(noTree.status, 2);
  assert.match(noTree.stderr, /skills folder does not exist/);
  const noLog = spawnSync(process.execPath, [SCRIPT, "--skills", join(dir, "skills"), join(dir, "absent")], opts);
  assert.equal(noLog.status, 2);
  assert.match(noLog.stderr, /does not exist/);
});
