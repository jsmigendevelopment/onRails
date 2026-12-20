// #3012 slice 4: scripts/lean/target-pair.mjs compares two saved usage-by-target results host by host. The results are
// made by the existing usage-by-target.mjs counting over synthetic logs, so the pair matches the existing measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { format as targetFormat, usageByTarget } from "../../scripts/lean/usage-by-target.mjs";
import { compareTargets, format, keepSkills, parseResult } from "../../scripts/lean/target-pair.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/target-pair.mjs", import.meta.url));
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const codexRead = (path) => JSON.stringify({
  type: "response_item",
  payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["bash", "-lc", `cat ${path}`] }) },
});
const BUILD_READ = codexRead(".agents/skills/build/SKILL.md");
const CLASSIFICATION = { rows: [
  { kind: "skill", name: "build", decision: "keep", reason: "r" },
  { kind: "skill", name: "qa", decision: "keep", reason: "r" },
  { kind: "skill", name: "ask", decision: "cut", reason: "r" },
  { kind: "rule", name: "build", decision: "enforce", reason: "r" },
] };

/**
 * Before: build invoked once on Claude Code and twice on Codex, Codex read build once, ask invoked once on Claude Code.
 * After: build invoked three times on Claude Code and never on Codex, Codex read build once, qa no longer in the kit.
 * Build's total invocations stay 3, so only the per-host view shows the move.
 */
function fixture() {
  const dir = tmp("onrails-target-pair-");
  for (const side of ["before", "after"]) mkdirSync(join(dir, side), { recursive: true });
  const kit = (side, names) => {
    for (const n of names) mkdirSync(join(dir, side, "skills", n), { recursive: true });
    return names;
  };
  const log = (side, host, lines) => {
    const file = join(dir, side, `${host}.jsonl`);
    writeFileSync(file, lines.length ? `${lines.join("\n")}\n` : "");
    return file;
  };
  const before = usageByTarget({
    claude: [log("before", "claude", [skill("build"), skill("ask")])],
    codex: [log("before", "codex", [skill("build"), skill("build"), BUILD_READ])],
  }, kit("before", ["ask", "build", "qa"]));
  const after = usageByTarget({
    claude: [log("after", "claude", [skill("build"), skill("build"), skill("build")])],
    codex: [log("after", "codex", [BUILD_READ])],
  }, kit("after", ["ask", "build"]));
  const files = {
    before: join(dir, "before.json"),
    after: join(dir, "after.json"),
    afterMd: join(dir, "after.md"),
    keep: join(dir, "keep.json"),
  };
  writeFileSync(files.before, `${JSON.stringify(before, null, 2)}\n`);
  writeFileSync(files.after, `${JSON.stringify(after, null, 2)}\n`);
  writeFileSync(files.afterMd, targetFormat(after));
  writeFileSync(files.keep, `${JSON.stringify(CLASSIFICATION)}\n`);
  return { dir, before, after, files };
}

const ch = (before, after) => ({
  before, after,
  delta: before === null || after === null ? null : after - before,
  direction: before === null || after === null ? "missing" : after > before ? "up" : after < before ? "down" : "same",
});

const EXPECTED_TEXT = [
  "Skill use by host, before: Claude Code 1 log files, Codex 1 log files; after: Claude Code 1 log files, Codex 1 log files.",
  "",
  "| Skill | Host | Invocations | Loads |",
  "|---|---|---|---|",
  "| build | Claude Code | 1 -> 3 (up +2) | 0 -> 0 (same 0) |",
  "| build | Codex | 2 -> 0 (down -2) | 1 -> 1 (same 0) |",
  "| build | Total | 3 -> 3 (same 0) | 1 -> 1 (same 0) |",
  "| qa | Claude Code | 0 -> missing (missing) | 0 -> missing (missing) |",
  "| qa | Codex | 0 -> missing (missing) | 0 -> missing (missing) |",
  "| qa | Total | 0 -> missing (missing) | 0 -> missing (missing) |",
  "",
  "Changed: build on Claude Code, invocations up +2",
  "Changed: build on Codex, invocations down -2",
  "Hidden in the total: build invocations moved between hosts, total unchanged",
  "Missing evidence: skill qa is not in the after result",
  "",
].join("\n");

test("AC-12191104-1: a rise on Claude Code and an equal drop on Codex stay visible per host, though the total is flat", () => {
  const f = fixture();
  // The existing measurement: usage-by-target.mjs counts for build on each side.
  assert.deepEqual(f.before.skills.build, { claude: { invocations: 1, loads: 0 }, codex: { invocations: 2, loads: 1 }, total: { invocations: 3, loads: 1 } });
  assert.deepEqual(f.after.skills.build, { claude: { invocations: 3, loads: 0 }, codex: { invocations: 0, loads: 1 }, total: { invocations: 3, loads: 1 } });

  const r = compareTargets(parseResult(JSON.stringify(f.before), "before"), parseResult(JSON.stringify(f.after), "after"), keepSkills(CLASSIFICATION));
  assert.deepEqual(Object.keys(r.skills), ["build", "qa"], "only the keep skills; ask is cut and (other) is no kit skill");
  assert.deepEqual(r.skills.build, {
    claude: { invocations: ch(1, 3), loads: ch(0, 0) },
    codex: { invocations: ch(2, 0), loads: ch(1, 1) },
    total: { invocations: ch(3, 3), loads: ch(1, 1) },
  });
  // Each host's total matches what usage-by-target.mjs itself reported.
  for (const side of ["before", "after"]) {
    assert.equal(r.skills.build.total.invocations[side], f[side].skills.build.total.invocations);
    assert.equal(r.skills.build.total.loads[side], f[side].skills.build.total.loads);
  }
  assert.deepEqual(r.changed, [
    { skill: "build", host: "claude", measure: "invocations", direction: "up", delta: 2 },
    { skill: "build", host: "codex", measure: "invocations", direction: "down", delta: -2 },
  ]);
  assert.deepEqual(r.offset, [{ skill: "build", measure: "invocations" }]);
  // Loads stay apart from invocations: Codex's read is unchanged, not folded into its invocation drop.
  assert.equal(r.skills.build.codex.loads.direction, "same");
  assert.equal(format(r), EXPECTED_TEXT);
});

test("AC-12191104-1: the CLI prints the same report from the saved JSON, and the Markdown table reads the same", () => {
  const f = fixture();
  const run = (after) => spawnSync(process.execPath, [SCRIPT, "--keep", f.files.keep, f.files.before, after], { encoding: "utf8", env: safeEnv() });
  const res = run(f.files.after);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, EXPECTED_TEXT);
  const md = run(f.files.afterMd);
  assert.equal(md.status, 0, md.stderr);
  assert.equal(md.stdout, EXPECTED_TEXT);
  const json = spawnSync(process.execPath, [SCRIPT, "--json", "--keep", f.files.keep, f.files.before, f.files.after], { encoding: "utf8", env: safeEnv() });
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).changed.map((c) => `${c.host}:${c.direction}:${c.delta}`), ["claude:up:2", "codex:down:-2"]);
});

test("AC-12191104-1: without --keep every skill in either result is compared, and a measured zero is not missing", () => {
  const f = fixture();
  const r = compareTargets(parseResult(JSON.stringify(f.before), "before"), parseResult(JSON.stringify(f.after), "after"));
  assert.deepEqual(Object.keys(r.skills), ["ask", "build", "qa"]);
  assert.deepEqual(r.skills.ask.claude.invocations, ch(1, 0));
  assert.deepEqual(r.skills.ask.codex.invocations, ch(0, 0), "instrumented zero on both sides, not missing");
});

test("AC-12191104-2: a skill absent from one result is named as missing evidence, never counted as zero", () => {
  const f = fixture();
  const r = compareTargets(parseResult(JSON.stringify(f.before), "before"), parseResult(JSON.stringify(f.after), "after"), ["build", "qa", "docs"]);
  assert.deepEqual(r.skills.qa.claude.invocations, { before: 0, after: null, delta: null, direction: "missing" });
  assert.deepEqual(r.skills.docs.total.loads, { before: null, after: null, delta: null, direction: "missing" });
  assert.deepEqual(r.missing, [
    { side: "before", skill: "docs" },
    { side: "after", skill: "docs" },
    { side: "after", skill: "qa" },
  ]);
  assert.ok(!r.changed.some((c) => c.skill !== "build"), "no change is invented for a missing skill");
});

test("AC-12191104-2: a host absent from one result leaves that host and the total unmeasured", () => {
  const f = fixture();
  const after = JSON.parse(JSON.stringify(f.after));
  delete after.logs.codex;
  for (const row of Object.values(after.skills)) delete row.codex;
  const r = compareTargets(parseResult(JSON.stringify(f.before), "before"), parseResult(JSON.stringify(after), "after"), ["build"]);
  assert.deepEqual(r.missing, [{ side: "after", host: "codex" }]);
  assert.deepEqual(r.skills.build.codex.invocations, { before: 2, after: null, delta: null, direction: "missing" });
  assert.deepEqual(r.skills.build.total.invocations, { before: 3, after: null, delta: null, direction: "missing" });
  assert.deepEqual(r.skills.build.claude.invocations, ch(1, 3), "the host that was measured still shows");
  assert.deepEqual(r.offset, [], "no hidden-move claim without both hosts");
  assert.match(format(r), /^Missing evidence: host Codex is not in the after result$/m);
});

test("AC-12191104-2: an omitted result, a missing file or a bad result is refused with exit 2 and named", () => {
  const f = fixture();
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const one = run(f.files.before);
  assert.equal(one.status, 2);
  assert.equal(one.stdout, "");
  assert.match(one.stderr, /^target-pair: missing the after result; usage:/);
  const none = run();
  assert.equal(none.status, 2);
  assert.match(none.stderr, /missing the before and after results/);
  const gone = run(f.files.before, join(f.dir, "nope.json"));
  assert.equal(gone.status, 2);
  assert.equal(gone.stderr, "target-pair: after result: file not found\n");
  writeFileSync(join(f.dir, "bad.json"), JSON.stringify({ logs: {}, skills: { build: { claude: { invocations: -1, loads: 0 } } } }));
  const bad = run(f.files.before, join(f.dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /after: build\.claude\.invocations: expected a whole number/);
  assert.throws(() => keepSkills({ rows: [{ kind: "skill", name: "a", decision: "keep" }, { kind: "skill", name: "a", decision: "cut" }] }), /classified twice/);
});
