// #2970 slice 3: scripts/lean/hook-savings.mjs separates changes to the SessionStart hook's fixed text from changes to
// its docs/state.md excerpt by comparing two hook-cost.mjs --json reports. Synthetic state text and reports only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL } from "../../scripts/lean/hook-savings.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/hook-savings.mjs", import.meta.url));
const COST = fileURLToPath(new URL("../../scripts/lean/hook-cost.mjs", import.meta.url));
const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** hook-cost.mjs --json for a temp repo with both targets' hooks and this docs/state.md, saved to a file. */
function savedReport(state) {
  const root = tmp("onrails-hook-savings-");
  const hook = JSON.stringify({ hooks: { SessionStart: [{ command: "node .claude/hooks/session-start.mjs" }] } });
  put(root, ".claude/settings.json", hook);
  put(root, ".codex/hooks.json", hook);
  if (state !== null) put(root, "docs/state.md", state);
  const out = run(COST, "--json", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const dir = tmp("onrails-hook-report-");
  put(dir, "report.json", out.stdout);
  return join(dir, "report.json");
}

/** A hand-made report file, for the equal-totals and bad-input cases. */
function rawReport(report) {
  const dir = tmp("onrails-hook-raw-");
  put(dir, "report.json", JSON.stringify(report));
  return join(dir, "report.json");
}

const n = (bytes) => ({ bytes, tokens: Math.ceil(bytes / 4) });
const entry = (target, fixed, excerpt) => ({ target, hooks: `/home/someone/${target}/hooks.json`, fixed: n(fixed), excerpt: n(excerpt), total: n(fixed + excerpt) });
const report = (...targets) => ({
  label: "x",
  bytesPerToken: 4,
  targets,
  totals: Object.fromEntries(["fixed", "excerpt", "total"].map((p) => [p, n(targets.reduce((s, t) => s + t[p].bytes, 0))])),
});
// Before: 120 fixed + 300 excerpt per target. After: the header grew 20 bytes and the excerpt lost 20, so totals hold.
const BEFORE = report(entry("claude-code", 120, 300), entry("codex", 120, 300));
const AFTER = report(entry("claude-code", 140, 280), entry("codex", 140, 280));

test("AC-191412-3: WHEN totals are equal but fixed output grows while the excerpt shrinks THEN both signed changes show by target with zero net saving, separators counted once and no excerpt text", () => {
  const out = run(SCRIPT, "--json", rawReport(BEFORE), rawReport(AFTER));
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.label, LABEL);
  const moved = { fixed: { before: 120, after: 140, saved: -20 }, excerpt: { before: 300, after: 280, saved: 20 }, total: { before: 420, after: 420, saved: 0 } };
  assert.deepEqual(result.targets, [{ target: "claude-code", ...moved }, { target: "codex", ...moved }]);
  assert.deepEqual(result.totals, {
    fixed: { before: 240, after: 280, saved: -40 },
    excerpt: { before: 600, after: 560, saved: 40 },
    total: { before: 840, after: 840, saved: 0 },
  });
  assert.doesNotMatch(out.stdout, /someone|hooks\.json/, "no hook config path");
});

test("WHEN real hook-cost reports compare a shorter state file THEN only the excerpt moves, the fixed text and its separators stay put, and no state text is printed", () => {
  const before = savedReport("# State\n\nGoal: ship the café board soon.\n");
  const after = savedReport("# State\n\nGoal: ship it.\n");
  const out = run(SCRIPT, "--json", before, after);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  // "the café board soon." -> "it.": 21 bytes -> 3 bytes ("é" is two bytes), so 18 saved per target.
  for (const t of result.targets) {
    assert.equal(t.fixed.saved, 0, t.target);
    assert.equal(t.excerpt.saved, 18, t.target);
    assert.equal(t.total.saved, 18, t.target);
  }
  const reports = [before, after].map((f) => JSON.parse(readFileSync(f, "utf8")));
  assert.equal(result.totals.total.saved, reports[0].totals.total.bytes - reports[1].totals.total.bytes, "matches hook-cost's own totals");
  assert.doesNotMatch(out.stdout, /café|Goal|ship|State|settings\.json|onrails-hook/, "no excerpt text or paths");
});

test("WHEN docs/state.md is added THEN the fixed text changes too, and fixed plus excerpt still equal the total change", () => {
  const out = run(SCRIPT, "--json", savedReport(null), savedReport("# State\n"));
  assert.equal(out.status, 0, out.stderr);
  for (const t of JSON.parse(out.stdout).targets) {
    assert.ok(t.fixed.saved < 0, `${t.target}: the "### docs/state.md" line and footer arrive in the fixed text`);
    assert.equal(t.excerpt.saved, -Buffer.byteLength("# State", "utf8"), t.target);
    assert.equal(t.fixed.saved + t.excerpt.saved, t.total.saved, t.target);
  }
});

test("WHEN the same report is on both sides THEN every column is 0 (control)", () => {
  const saved = savedReport("# State\n\nGoal: steady.\n");
  const out = run(SCRIPT, saved, saved);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "SessionStart hook bytes saved per target (before minus after; negative means it grew)",
    "target           fixed   excerpt     total",
    "claude-code          0         0         0",
    "codex                0         0         0",
    "all                  0         0         0",
    "",
  ].join("\n"));
});

test("WHEN the report prints as text THEN it matches the header example: target names and counts only", () => {
  const out = run(SCRIPT, rawReport(BEFORE), rawReport(AFTER));
  assert.equal(out.status, 0, out.stderr);
  const source = readFileSync(SCRIPT, "utf8");
  const example = source.slice(source.indexOf("on each target:"), source.indexOf("// The no-change control")).split("\n").slice(1, -1);
  assert.deepEqual(example.map((l) => l.replace(/^\/\/ {3}/, "")), out.stdout.trimEnd().split("\n"), "the script header shows this output");
});

test("WHEN parts don't add up, a target repeats or is unknown, or targets differ THEN the input is refused with exit 2", () => {
  const good = rawReport(BEFORE);
  const twice = { ...entry("codex", 120, 300), total: n(840) };
  const cases = [
    [report(twice), /fixed 120 \+ excerpt 300 is not the total 840/],
    [{ ...report(entry("codex", 120, 300)), totals: { fixed: n(1), excerpt: n(2), total: n(3) } }, /totals\.fixed: 1 is not the sum of its targets \(120\)/],
    [report(entry("codex", 120, 300), entry("codex", 120, 300)), /target codex is listed twice/],
    [report(entry("/home/someone/secret", 1, 1)), /not a known target identifier/],
    [report(entry("codex", 1.5, 1)), /bytes: expected a whole number/],
    [report(entry("codex", 120, 300)), /before has targets claude-code, codex but after has codex/],
    [{ rows: [] }, /expected hook-cost --json output/],
  ];
  for (const [bad, reason] of cases) {
    const out = run(SCRIPT, good, rawReport(bad));
    assert.equal(out.status, 2, String(reason));
    assert.match(out.stderr, reason);
    assert.doesNotMatch(out.stderr, /someone|secret/, "a refused name is never echoed");
    assert.equal(out.stdout, "");
  }
});

test("WHEN arguments are wrong or files unreadable THEN it prints usage or a reason and exits 2", () => {
  for (const args of [[], ["one.json"], ["--verbose", "a", "b"], ["a", "b", "c"]]) {
    const out = run(SCRIPT, ...args);
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /usage: hook-savings\.mjs/);
  }
  const missing = run(SCRIPT, join(tmp("onrails-none-"), "nope.json"), rawReport(BEFORE));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /input file not found/);
  const badDir = tmp("onrails-bad-");
  put(badDir, "bad.json", "{not json");
  const invalid = run(SCRIPT, join(badDir, "bad.json"), join(badDir, "bad.json"));
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /not valid JSON/);
});
