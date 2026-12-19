// #3056 slice 1: scripts/lean/reference-replay.mjs replays the same observed reference reads against two kit trees,
// pricing each side with reference-cost.mjs. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, format, referenceReplay } from "../../scripts/lean/reference-replay.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/reference-replay.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

/** Two kit trees: alpha's reference shrinks from 400 to 250 bytes; `after` options drop files from the after tree. */
function fixture(lines, { dropAfterRef = false, extraBeforeRef = false } = {}) {
  const dir = tmp("onrails-lean-refreplay-");
  put(dir, "before/alpha/SKILL.md", "a".repeat(2000));
  put(dir, "before/alpha/references/detail.md", "r".repeat(400));
  if (extraBeforeRef) put(dir, "before/alpha/references/gone.md", "g".repeat(700));
  put(dir, "after/alpha/SKILL.md", "a".repeat(1500));
  if (!dropAfterRef) put(dir, "after/alpha/references/detail.md", "r".repeat(250));
  put(dir, "logs/session.jsonl", `${[...lines, "$ echo private-log-text"].join("\n")}\n`);
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--before", join(dir, "before"), "--after", join(dir, "after"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const json = (dir) => {
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

test("AC-1913061-1: one session reading a reference twice that shrinks 400 → 250 bytes saves 300 estimated bytes", () => {
  const r = json(fixture([read("alpha/SKILL.md"), read("alpha/references/detail.md"), bash("cat .agents/skills/alpha/references/detail.md")]));
  assert.equal(r.label, LABEL);
  assert.equal(r.sessions, 1);
  assert.deepEqual(r.skills.alpha, { status: "measured", referenceReads: 2, beforeBytes: 800, afterBytes: 500, savedBytes: 300, missingReads: 0, unresolved: 0 });
  assert.deepEqual(r.total, { status: "measured", referenceReads: 2, beforeBytes: 800, afterBytes: 500, savedBytes: 300, missingReads: 0, unresolved: 0 });
  // Entry reads are not reference reads: the entry shrinking 2000 → 1500 adds nothing here.
});

test("AC-1913061-1: a reference missing from one tree stays unpriced on both sides and is counted separately", () => {
  const r = json(fixture([read("alpha/references/detail.md"), read("alpha/references/detail.md"), read("alpha/references/gone.md")], { extraBeforeRef: true }));
  assert.deepEqual(r.skills.alpha, { status: "measured", referenceReads: 2, beforeBytes: 800, afterBytes: 500, savedBytes: 300, missingReads: 1, unresolved: 0 });
  assert.equal(r.total.missingReads, 1);
});

test("AC-1913061-2: with the after-tree reference missing, the result is unavailable and out of the measured denominator", () => {
  const r = json(fixture([read("alpha/references/detail.md"), read("alpha/references/detail.md")], { dropAfterRef: true }));
  assert.deepEqual(r.skills.alpha, { status: "unavailable", referenceReads: 0, beforeBytes: 0, afterBytes: 0, savedBytes: null, missingReads: 2, unresolved: 0 });
  assert.deepEqual(r.total, { status: "unavailable", referenceReads: 0, beforeBytes: 0, afterBytes: 0, savedBytes: null, missingReads: 2, unresolved: 0 });
  const text = run(fixture([read("alpha/references/detail.md")], { dropAfterRef: true }));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^Measured saving: unavailable \(0 reference reads priced on both sides\)\. Missing on a side: 1\. Unresolved: 0\.$/m);
  assert.doesNotMatch(text.stdout, /\| alpha \| measured/);
});

test("AC-1913061-2: no observed reference reads at all is unavailable, never a zero saving", () => {
  const r = json(fixture([read("alpha/SKILL.md"), bash("ls")]));
  assert.equal(r.total.status, "unavailable");
  assert.equal(r.total.savedBytes, null);
  assert.equal(r.skills.alpha.status, "unavailable");
});

test("paths outside either inventory count as unresolved, apart from missing, and never print", () => {
  const dir = fixture([read("alpha/references/detail.md"), read("alpha/references/../../../secret-private-path.md"), read("alpha/references/private-name.md")]);
  const r = json(dir);
  assert.deepEqual([r.skills.alpha.referenceReads, r.skills.alpha.missingReads, r.skills.alpha.unresolved], [1, 0, 2]);
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| measured \| 1 \| 400 \| 250 \| 150 \| 0 \| 2 \|$/m);
  assert.doesNotMatch(text.stdout, /private|detail\.md/);
});

test("referenceReplay and format agree on totals across skills", () => {
  const dir = fixture([read("alpha/references/detail.md")]);
  put(dir, "before/beta/references/x.md", "x".repeat(100));
  put(dir, "after/beta/references/x.md", "x".repeat(160));
  put(dir, "logs/second.jsonl", `${read("beta/references/x.md")}\n`);
  const r = referenceReplay([join(dir, "logs")], join(dir, "before"), join(dir, "after"));
  assert.equal(r.sessions, 2);
  assert.deepEqual([r.skills.alpha.savedBytes, r.skills.beta.savedBytes, r.total.savedBytes, r.total.referenceReads], [150, -60, 90, 2]);
  assert.match(format(r), /^Measured saving: 90 bytes from 2 reference reads priced on both sides\. Missing on a side: 0\. Unresolved: 0\.$/m);
});

test("bad arguments, a missing skills folder and a missing log path exit 2", () => {
  const opts = { encoding: "utf8", env: safeEnv() };
  assert.equal(spawnSync(process.execPath, [SCRIPT], opts).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], opts).status, 2);
  const dir = fixture([]);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--before", join(dir, "before"), join(dir, "logs")], opts).status, 2);
  const noTree = spawnSync(process.execPath, [SCRIPT, "--before", join(dir, "nope"), "--after", join(dir, "after"), join(dir, "logs")], opts);
  assert.equal(noTree.status, 2);
  assert.match(noTree.stderr, /skills folder does not exist/);
  const noLog = spawnSync(process.execPath, [SCRIPT, "--before", join(dir, "before"), "--after", join(dir, "after"), join(dir, "absent")], opts);
  assert.equal(noLog.status, 2);
  assert.match(noLog.stderr, /does not exist/);
});
