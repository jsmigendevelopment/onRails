// #2971 slice 4: scripts/lean/entry-replay.mjs prices the same observed entry reads against two kit revisions.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, replay } from "../../scripts/lean/entry-replay.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/entry-replay.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/private/kit/.agents/skills/${path}` } }] } });
const slash = (name) => JSON.stringify({ type: "user", message: { content: `<command-name>/${name}</command-name>` } });

/**
 * Two revisions: alpha 1200 → 900 bytes, beta unchanged at 500 (the control), gone only before, fresh only after.
 * Session one reads alpha's entry twice and two references; session two reads alpha's entry once and beta's twice.
 */
function fixture({ alphaAfter = 900 } = {}) {
  const dir = tmp("onrails-lean-replay-");
  put(dir, "before/alpha/SKILL.md", "a".repeat(1200));
  put(dir, "before/alpha/references/x.md", "r".repeat(5000));
  put(dir, "after/alpha/SKILL.md", "a".repeat(alphaAfter));
  put(dir, "after/alpha/references/x.md", "r".repeat(100));
  put(dir, "before/beta/SKILL.md", "b".repeat(500));
  put(dir, "after/beta/SKILL.md", "b".repeat(500));
  put(dir, "before/gone/SKILL.md", "g".repeat(700));
  put(dir, "after/fresh/SKILL.md", "f".repeat(300));
  put(dir, "logs/one.jsonl", `${[read("alpha/SKILL.md"), read("alpha/references/x.md"), read("alpha/SKILL.md"), read("alpha/references/x.md"), slash("alpha"), "$ echo private-log-text"].join("\n")}\n`);
  put(dir, "logs/two.jsonl", `${[read("alpha/SKILL.md"), read("beta/SKILL.md"), read("beta/SKILL.md"), read("gone/SKILL.md"), read("fresh/SKILL.md")].join("\n")}\n`);
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--before", join(dir, "before"), "--after", join(dir, "after"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });

test("AC-191413-4: three entry reads priced at 1200 and 900 bytes save 900 bytes, reference reads excluded", () => {
  const out = run(fixture(), "--json");
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.label, LABEL);
  assert.equal(report.sessions, 2);
  assert.deepEqual(report.rows, [
    { skill: "alpha", entryReads: 3, beforeBytes: 1200, afterBytes: 900, savedBytes: 900 },
    { skill: "beta", entryReads: 2, beforeBytes: 500, afterBytes: 500, savedBytes: 0 },
  ]);
  assert.deepEqual(report.total, { entryReads: 5, savedBytes: 900 });
  // The reference shrank by 4,900 bytes and was read twice: none of that may reach the entry saving.
  assert.equal(report.referencesExcluded, 2);
});

test("AC-191413-4: skills absent on either side are marked apart and never priced", () => {
  const report = JSON.parse(run(fixture(), "--json").stdout);
  assert.deepEqual(report.absent, [
    { skill: "fresh", entryReads: 1, missing: "before" },
    { skill: "gone", entryReads: 1, missing: "after" },
  ]);
  assert.ok(report.rows.every((r) => r.skill !== "gone" && r.skill !== "fresh"));
});

test("AC-191413-4 control: an unchanged entry saves nothing, so the saving comes from the change", () => {
  const report = JSON.parse(run(fixture({ alphaAfter: 1200 }), "--json").stdout);
  assert.deepEqual(report.total, { entryReads: 5, savedBytes: 0 });
  assert.ok(report.rows.every((r) => r.savedBytes === 0));
});

test("AC-191413-4: a slash invocation adds no entry read, and each read counts once", () => {
  const report = replay({ alpha: { first: 1, repeat: 2, references: 0, commands: 5 } }, ...(() => {
    const dir = fixture();
    return [join(dir, "before"), join(dir, "after")];
  })());
  assert.equal(report.rows.find((r) => r.skill === "alpha").entryReads, 3);
  assert.equal(report.total.savedBytes, 900);
});

test("the text report is labelled and holds kit skill names and numbers only", () => {
  const out = run(fixture());
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Entry replay estimate: .*Reference reads excluded\. Not startup context, not billed tokens\.$/m);
  assert.match(out.stdout, /^\| alpha \| 3 \| 1200 \| 900 \| 900 \|$/m);
  assert.match(out.stdout, /^Measured saving: 900 bytes from 5 entry reads\. Reference reads excluded: 2\.$/m);
  assert.match(out.stdout, /^\| gone \| after \| 1 \|$/m);
  assert.doesNotMatch(out.stdout, /private|echo|\/kit\//);
});

test("bad arguments, a missing skills folder or a missing log path exit 2", () => {
  const dir = fixture();
  const bare = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  assert.equal(bare("--before", join(dir, "before"), join(dir, "logs")).status, 2);
  assert.equal(bare("--before", join(dir, "nope"), "--after", join(dir, "after"), join(dir, "logs")).status, 2);
  assert.equal(bare("--before", join(dir, "before"), "--after", join(dir, "after"), join(dir, "missing")).status, 2);
});
