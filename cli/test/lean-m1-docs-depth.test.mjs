// #3096 slice 2: scripts/lean/docs-depth.mjs separates overview reads from detailed guide reads. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, countCall, depthOf, emptyReport, format, totalsOf } from "../../scripts/lean/docs-depth.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/docs-depth.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

/** Guide alpha: 700 B README, references one.md 250 B and two.md 130 B, templates/t.md 60 B. Guide beta: 400 B README. Index 90 B. */
function fixture(lines) {
  const dir = tmp("onrails-lean-docsdepth-");
  put(dir, "docs/README.md", "i".repeat(90));
  put(dir, "docs/alpha/README.md", "a".repeat(700));
  put(dir, "docs/alpha/references/one.md", "r".repeat(250));
  put(dir, "docs/alpha/references/two.md", "s".repeat(130));
  put(dir, "docs/alpha/templates/t.md", "t".repeat(60));
  put(dir, "docs/beta/README.md", "b".repeat(400));
  put(dir, "logs/session.jsonl", lines.length ? `${lines.join("\n")}\n` : "");
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--docs", join(dir, "docs"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const report = (lines) => {
  const out = run(fixture(lines), "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};
const ROW0 = { overview: { reads: 0, bytes: 0 }, detail: { reads: 0, bytes: 0, files: 0 }, other: { reads: 0, bytes: 0 }, reads: 0, bytes: 0, unresolved: 0 };

test("AC-12-2: a README and two distinct references reconcile to three reads with their own byte costs", () => {
  const r = report([
    read("docs/alpha/README.md"),
    read("docs/alpha/references/one.md"),
    bash("cat .agents/docs/alpha/references/two.md"),
  ]);
  assert.equal(r.label, LABEL);
  assert.equal(r.calls, 3);
  const alpha = { overview: { reads: 1, bytes: 700 }, detail: { reads: 2, bytes: 380, files: 2 }, other: { reads: 0, bytes: 0 }, reads: 3, bytes: 1080, unresolved: 0 };
  assert.deepEqual(r.guides.alpha, alpha);
  assert.deepEqual(r.guides.beta, ROW0);
  assert.deepEqual(r.totals, alpha);
  assert.equal(r.totals.overview.reads + r.totals.detail.reads + r.totals.other.reads, 3);
  assert.equal(r.totals.overview.bytes + r.totals.detail.bytes + r.totals.other.bytes, r.totals.bytes);
  assert.deepEqual(r.index, { reads: 0, bytes: 0 });
});

test("AC-12-2 contrast: one reference read twice plus README-only guides keeps one distinct detail file", () => {
  const r = report([
    read("docs/alpha/references/one.md"),
    read("docs/alpha/references/one.md"),
    read("docs/beta/README.md"),
    read("docs/alpha/templates/t.md"),
    read("docs/README.md"),
  ]);
  assert.deepEqual(r.guides.alpha, { overview: { reads: 0, bytes: 0 }, detail: { reads: 2, bytes: 500, files: 1 }, other: { reads: 1, bytes: 60 }, reads: 3, bytes: 560, unresolved: 0 });
  assert.deepEqual(r.guides.beta, { overview: { reads: 1, bytes: 400 }, detail: { reads: 0, bytes: 0, files: 0 }, other: { reads: 0, bytes: 0 }, reads: 1, bytes: 400, unresolved: 0 });
  assert.deepEqual(r.totals, { overview: { reads: 1, bytes: 400 }, detail: { reads: 2, bytes: 500, files: 1 }, other: { reads: 1, bytes: 60 }, reads: 4, bytes: 960, unresolved: 0 });
  assert.deepEqual(r.index, { reads: 1, bytes: 90 });
});

test("AC-12-2: empty input is unmeasured, never a zero success", () => {
  const empty = run(fixture([]), "--json");
  assert.equal(empty.status, 3);
  assert.equal(empty.stdout, "");
  assert.match(empty.stderr, /unmeasured/);
  const prompts = run(fixture([JSON.stringify({ type: "user", message: { content: "read .agents/docs/alpha/README.md" } })]), "--json");
  assert.equal(prompts.status, 3);
});

test("tool calls with no guide read report zeros, not unmeasured", () => {
  const r = report([bash("ls"), read("skills/build/SKILL.md")]);
  assert.equal(r.calls, 2);
  assert.deepEqual(r.totals, ROW0);
});

test("one call naming the same file twice counts one read", () => {
  const r = report([bash("head .agents/docs/alpha/README.md; wc -c .agents/docs/alpha/README.md")]);
  assert.deepEqual(r.guides.alpha.overview, { reads: 1, bytes: 700 });
  assert.equal(r.guides.alpha.reads, 1);
});

test("only inventory files are priced; other paths count as unresolved and never print", () => {
  const dir = fixture([
    read("docs/alpha/references/../../../secret-private-path.md"),
    read("docs/alpha/references/missing-private-name.md"),
    read("docs/unknownguide/README.md"),
    bash("cat docs/state.md"),
  ]);
  const json = JSON.parse(run(dir, "--json").stdout);
  assert.equal(json.guides.alpha.unresolved, 2);
  assert.equal(json.totals.bytes, 0);
  assert.equal(json.totals.detail.files, 0);
  assert.equal(Object.hasOwn(json.guides, "unknownguide"), false);
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| 2 \|$/m);
  assert.doesNotMatch(text.stdout, /private|unknownguide|state\.md|\/kit|one\.md|two\.md/);
});

test("depthOf classifies README, references and other guide files", () => {
  assert.equal(depthOf("g/README.md"), "overview");
  assert.equal(depthOf("g/references/x.md"), "detail");
  assert.equal(depthOf("g/references/deep/y.md"), "detail");
  assert.equal(depthOf("g/templates/z.md"), "other");
  assert.equal(depthOf("g/references.md"), "other");
});

test("countCall, totalsOf and format agree on a hand-built inventory", () => {
  const files = new Map([["g/README.md", 5], ["g/references/a.md", 3], ["g/references/b.md", 2]]);
  const r = emptyReport(["g"]);
  countCall(r, files, { tool: "Read", file: "/k/.agents/docs/g/references/a.md." });
  countCall(r, files, { tool: "Bash", command: "cat .agents/docs/g/README.md .agents/docs/g/references/b.md" });
  const t = totalsOf(r.guides);
  assert.deepEqual(t, { overview: { reads: 1, bytes: 5 }, detail: { reads: 2, bytes: 5, files: 2 }, other: { reads: 0, bytes: 0 }, reads: 3, bytes: 10, unresolved: 0 });
  const out = format({ label: LABEL, files: 1, calls: 2, guides: r.guides, totals: t, index: r.index });
  assert.match(out, /^\| Total \| 1 \| 5 \| 2 \| 5 \| 2 \| 0 \| 0 \| 3 \| 10 \| 0 \|$/m);
});

test("bad arguments and a missing log path exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, join(tmp("onrails-lean-docsdepth-"), "absent")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
});
