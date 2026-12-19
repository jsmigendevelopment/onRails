// #2971 slice 1: scripts/lean/reference-cost.mjs prices each skill-file read by the file it opened. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, countCall, emptyCosts, format, kitFiles } from "../../scripts/lean/reference-cost.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/reference-cost.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

/** A kit with alpha (2000-byte entry, 200-byte reference) and beta (300-byte entry), and one log of `lines`. */
function fixture(lines) {
  const dir = tmp("onrails-lean-refcost-");
  put(dir, "skills/alpha/SKILL.md", "a".repeat(2000));
  put(dir, "skills/alpha/references/detail.md", "r".repeat(200));
  put(dir, "skills/beta/SKILL.md", "b".repeat(300));
  put(dir, "logs/run.jsonl", `${[...lines, "$ echo private-log-text"].join("\n")}\n`);
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const report = (lines) => {
  const out = run(fixture(lines), "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

test("AC-191413-1: a 200-byte reference read twice and a 2000-byte entry once report 400 reference and 2000 entry bytes", () => {
  const r = report([read("alpha/SKILL.md"), read("alpha/references/detail.md"), bash("cat .agents/skills/alpha/references/detail.md")]);
  assert.equal(r.label, LABEL);
  assert.deepEqual(r.skills.alpha, { entryReads: 1, entryBytes: 2000, referenceReads: 2, referenceBytes: 400, unresolved: 0, loadWeighted: 6000 });
  assert.deepEqual(r.skills.beta, { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 });
  assert.deepEqual(r.totals, { entryReads: 1, entryBytes: 2000, referenceReads: 2, referenceBytes: 400, unresolved: 0, loadWeighted: 6000 });
});

test("AC-191413-1 control: an unchanged log with no skill reads reports zero bytes everywhere", () => {
  const r = report([bash("ls"), read("../notes.md")]);
  assert.deepEqual(r.totals, { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 });
});

test("AC-191413-1: reference bytes are not charged to the entry, nor entry bytes to another skill", () => {
  const r = report([read("beta/SKILL.md"), read("alpha/references/detail.md")]);
  assert.deepEqual([r.skills.alpha.entryBytes, r.skills.alpha.referenceBytes, r.skills.beta.entryBytes], [0, 200, 300]);
});

test("AC-191413-1: one call naming the same file twice counts one read", () => {
  const r = report([bash("sed -n 1,9p .agents/skills/alpha/references/detail.md; wc -c .agents/skills/alpha/references/detail.md")]);
  assert.deepEqual([r.skills.alpha.referenceReads, r.skills.alpha.referenceBytes], [1, 200]);
});

test("AC-191413-1: only inventory files are priced; other paths count as unresolved and never print", () => {
  const dir = fixture([
    read("alpha/references/../../../secret-private-path.md"),
    read("alpha/references/missing-private-name.md"),
    read("unknownskill/SKILL.md"),
  ]);
  const json = JSON.parse(run(dir, "--json").stdout);
  assert.equal(json.skills.alpha.unresolved, 2);
  assert.equal(json.totals.referenceBytes, 0);
  assert.equal(Object.hasOwn(json.skills, "unknownskill"), false);
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| 0 \| 0 \| 0 \| 0 \| 2 \| 0 \|$/m);
  assert.doesNotMatch(text.stdout, /private|detail\.md|unknownskill/);
});

test("the inventory holds entries and nested references with UTF-8 byte sizes", () => {
  const dir = tmp("onrails-lean-refcost-");
  put(dir, "s/SKILL.md", "é");
  put(dir, "s/references/deep/x.md", "xyz");
  assert.deepEqual([...kitFiles(dir, ["s"])], [["s/SKILL.md", 2], ["s/references/deep/x.md", 3]]);
  const costs = emptyCosts(["s"]);
  countCall(costs, kitFiles(dir, ["s"]), { tool: "Read", file: "skills/s/references/deep/x.md." });
  assert.equal(costs.s.referenceBytes, 3);
  assert.match(format({ files: 0, skills: costs, totals: costs.s }), /^\| Total \| 0 \| 0 \| 1 \| 3 \| 0 \| 0 \|$/m);
});

test("bad arguments and a missing log path exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, join(tmp("onrails-lean-refcost-"), "absent")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
});
