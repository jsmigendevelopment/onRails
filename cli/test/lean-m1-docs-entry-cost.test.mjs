// #3096 slice 1: scripts/lean/docs-entry-cost.mjs prices direct reads of the .agents/docs guides. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, countCall, docsFiles, emptyReport, format } from "../../scripts/lean/docs-entry-cost.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/docs-entry-cost.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

/** A docs folder with guides alpha (700-byte README, 250-byte reference) and beta (400-byte README), a 90-byte index. */
function fixture(lines) {
  const dir = tmp("onrails-lean-docscost-");
  put(dir, "docs/README.md", "i".repeat(90));
  put(dir, "docs/alpha/README.md", "a".repeat(700));
  put(dir, "docs/alpha/references/detail.md", "r".repeat(250));
  put(dir, "docs/beta/README.md", "b".repeat(400));
  put(dir, "logs/run.jsonl", lines.length ? `${lines.join("\n")}\n` : "");
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--docs", join(dir, "docs"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const report = (lines) => {
  const out = run(fixture(lines), "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};
const ZERO = { reads: 0, bytes: 0, unresolved: 0 };

test("AC-12-1: two calls opening the same guide count twice its bytes; a SKILL.md read stays outside the guide total", () => {
  const r = report([read("docs/alpha/README.md"), bash("cat .agents/docs/alpha/README.md"), read("skills/build/SKILL.md")]);
  assert.equal(r.label, LABEL);
  assert.equal(r.calls, 3);
  assert.deepEqual(r.guides.alpha, { reads: 2, bytes: 1400, unresolved: 0 });
  assert.deepEqual(r.guides.beta, ZERO);
  assert.deepEqual(r.totals, { reads: 2, bytes: 1400, unresolved: 0 });
  assert.equal(r.skillReads, 1);
  assert.deepEqual(r.index, { reads: 0, bytes: 0 });
});

test("AC-12-1 contrast: skill reads and an index read with no guide read leave the guide total at zero", () => {
  const r = report([read("skills/build/SKILL.md"), read("skills/qa/references/x.md"), read("docs/README.md"), bash("ls")]);
  assert.equal(r.calls, 4);
  assert.deepEqual(r.totals, ZERO);
  assert.equal(r.skillReads, 2);
  assert.deepEqual(r.index, { reads: 1, bytes: 90 });
});

test("AC-12-1: each file is priced by its own bytes, across guides", () => {
  const r = report([read("docs/alpha/references/detail.md"), read("docs/beta/README.md"), read("docs/alpha/README.md")]);
  assert.deepEqual(r.guides.alpha, { reads: 2, bytes: 950, unresolved: 0 });
  assert.deepEqual(r.guides.beta, { reads: 1, bytes: 400, unresolved: 0 });
  assert.deepEqual(r.totals, { reads: 3, bytes: 1350, unresolved: 0 });
});

test("AC-12-1: empty input is unmeasured, never a zero success", () => {
  const empty = run(fixture([]), "--json");
  assert.equal(empty.status, 3);
  assert.equal(empty.stdout, "");
  assert.match(empty.stderr, /unmeasured/);
  const prompts = run(fixture([JSON.stringify({ type: "user", message: { content: "read .agents/docs/alpha/README.md" } })]), "--json");
  assert.equal(prompts.status, 3);
});

test("one call naming the same file twice counts one read", () => {
  const r = report([bash("head .agents/docs/alpha/README.md; wc -c .agents/docs/alpha/README.md")]);
  assert.deepEqual(r.guides.alpha, { reads: 1, bytes: 700, unresolved: 0 });
});

test("only inventory files are priced; other paths count as unresolved and never print", () => {
  const dir = fixture([
    read("docs/alpha/../../secret-private-path.md"),
    read("docs/alpha/missing-private-name.md"),
    read("docs/unknownguide/README.md"),
    bash("cat docs/state.md"),
  ]);
  const json = JSON.parse(run(dir, "--json").stdout);
  assert.equal(json.guides.alpha.unresolved, 2);
  assert.equal(json.totals.bytes, 0);
  assert.equal(Object.hasOwn(json.guides, "unknownguide"), false);
  const text = run(dir);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| 0 \| 0 \| 2 \|$/m);
  assert.doesNotMatch(text.stdout, /private|unknownguide|state\.md|\/kit/);
});

test("the inventory holds every guide file and the index with UTF-8 byte sizes", () => {
  const dir = tmp("onrails-lean-docscost-");
  put(dir, "README.md", "é");
  put(dir, "g/README.md", "xy");
  put(dir, "g/references/deep/x.md", "xyz");
  const files = docsFiles(dir, ["g"]);
  assert.deepEqual([...files], [["g/README.md", 2], ["g/references/deep/x.md", 3], ["README.md", 2]]);
  const r = emptyReport(["g"]);
  countCall(r, files, { tool: "Read", file: "/k/.agents/docs/g/references/deep/x.md." });
  assert.equal(r.guides.g.bytes, 3);
  const out = format({ label: LABEL, files: 1, calls: 1, guides: r.guides, totals: r.guides.g, index: r.index, skillReads: 0 });
  assert.match(out, /^\| Total \| 1 \| 3 \| 0 \|$/m);
});

test("bad arguments and a missing log path exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, join(tmp("onrails-lean-docscost-"), "absent")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
});
