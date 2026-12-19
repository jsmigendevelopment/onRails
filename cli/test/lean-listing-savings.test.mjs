// #2970 slice 2: scripts/lean/listing-savings.mjs attributes skill listing savings to individual skills by comparing two
// listing-cost.mjs --json reports. Synthetic skills only: the reports come from listing-cost.mjs run on temp repos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL } from "../../scripts/lean/listing-savings.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/listing-savings.mjs", import.meta.url));
const COST = fileURLToPath(new URL("../../scripts/lean/listing-cost.mjs", import.meta.url));
const skill = (name, desc) => `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody text the listing never counts.\n`;
const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** listing-cost.mjs --json for a temp repo holding these skills, saved to a file. Returns the file path. */
function savedReport(skills, target = "codex") {
  const root = tmp("onrails-listing-savings-");
  for (const [name, desc] of Object.entries(skills)) put(root, `.agents/skills/${name}/SKILL.md`, skill(name, desc));
  const out = run(COST, "--json", "--target", target, "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const dir = tmp("onrails-listing-report-");
  put(dir, "report.json", out.stdout);
  return join(dir, "report.json");
}

/** A hand-made report file, for the bad-input cases. */
function rawReport(report) {
  const dir = tmp("onrails-listing-raw-");
  put(dir, "report.json", JSON.stringify(report));
  return join(dir, "report.json");
}

// Lines: "- ask: Go further\n" 18, "- build: Build\n" 15, "- retro: Look back\n" 19 -> 52 bytes.
const BEFORE = { ask: "Go further", build: "Build", retro: "Look back" };
// ask shortened to "- ask: Go\n" 10, retro removed, "- qa: Check\n" 12 added -> 37 bytes.
const AFTER = { ask: "Go", build: "Build", qa: "Check" };

test("AC-191412-2: WHEN one description shortens, one skill goes and one arrives THEN each is matched by name with its newline and rows add up to the listing delta", () => {
  const before = savedReport(BEFORE);
  const after = savedReport(AFTER);
  const out = run(SCRIPT, "--json", before, after);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.label, LABEL);
  assert.equal(result.target, "codex");
  assert.deepEqual(result.rows, [
    { skill: "retro", change: "removed", before: 19, after: 0, saved: 19 },
    { skill: "ask", change: "shortened", before: 18, after: 10, saved: 8 },
    { skill: "build", change: "unchanged", before: 15, after: 15, saved: 0 },
    { skill: "qa", change: "added", before: 0, after: 12, saved: -12 },
  ]);
  assert.deepEqual(result.totals, { before: 52, after: 37, saved: 15 });
  const costs = [before, after].map((f) => JSON.parse(readFileSync(f, "utf8")));
  assert.equal(result.totals.saved, costs[0].totals.bytes - costs[1].totals.bytes, "the rows add up to the listing delta");
  assert.equal(result.rows.reduce((s, r) => s + r.saved, 0), result.totals.saved);
  assert.doesNotMatch(out.stdout, /Go further|Look back|Check|Body text|onrails-listing/, "no descriptions or paths");
});

test("WHEN the same report is on both sides THEN every skill is unchanged and nothing is saved (control)", () => {
  const report = savedReport(BEFORE);
  const out = run(SCRIPT, "--json", report, report);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.rows.map((r) => [r.skill, r.change, r.saved]), [["ask", "unchanged", 0], ["build", "unchanged", 0], ["retro", "unchanged", 0]]);
  assert.deepEqual(result.totals, { before: 52, after: 52, saved: 0 });
});

test("WHEN a description holds multibyte text THEN sizes are UTF-8 bytes, not characters", () => {
  const out = run(SCRIPT, "--json", savedReport({ ask: "Go — now" }), savedReport({ ask: "Go now" }));
  assert.equal(out.status, 0, out.stderr);
  // "—" is 3 bytes, and dropping " —" removes 4 bytes, not 2 characters.
  assert.deepEqual(JSON.parse(out.stdout).rows, [{ skill: "ask", change: "shortened", before: 18, after: 14, saved: 4 }]);
});

test("WHEN the report prints as text THEN it matches the header example: names, counts and the total only", () => {
  const out = run(SCRIPT, savedReport(BEFORE), savedReport(AFTER));
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "Listing bytes saved per skill, target codex (before minus after; negative means it grew)",
    "  before     after     saved  change     skill",
    "      19         0       +19  removed    retro",
    "      18        10        +8  shortened  ask",
    "      15        15         0  unchanged  build",
    "       0        12       -12  added      qa",
    "      52        37       +15  total",
    "",
  ].join("\n"));
  const source = readFileSync(SCRIPT, "utf8");
  const example = source.slice(source.indexOf("qa added"), source.indexOf("// The no-change control")).split("\n").slice(1, -1);
  assert.deepEqual(example.map((l) => l.replace(/^\/\/ {3}/, "")), out.stdout.trimEnd().split("\n"), "the script header shows this output");
});

test("WHEN a skill is listed twice, totals don't add up or the targets differ THEN the input is refused with exit 2", () => {
  const good = savedReport(BEFORE);
  const row = (skill, bytes) => ({ skill, bytes, tokens: Math.ceil(bytes / 4) });
  const cases = [
    [rawReport({ target: "codex", rows: [row("ask", 10), row("ask", 10)], totals: { skills: 2, bytes: 20 } }), /ask is listed twice/],
    [rawReport({ target: "codex", rows: [row("ask", 10)], totals: { skills: 1, bytes: 11 } }), /total 11 is not the sum of its rows \(10\)/],
    [rawReport({ target: "codex", rows: [row("ask", 10)], totals: { skills: 2, bytes: 10 } }), /totals\.skills 2 is not the row count/],
    [rawReport({ target: "codex", rows: [row("ask", 1.5)], totals: { bytes: 1.5 } }), /bytes: expected a whole number/],
    [rawReport({ target: "codex", rows: [row("/home/someone/secret", 10)], totals: { bytes: 10 } }), /expected a kit skill name/],
    [savedReport(BEFORE, "claude-code"), /before is target codex but after is target claude-code/],
    [rawReport({ rows: [] }), /expected listing-cost --json output/],
  ];
  for (const [after, reason] of cases) {
    const out = run(SCRIPT, good, after);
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
    assert.match(out.stderr, /usage: listing-savings\.mjs/);
  }
  const missing = run(SCRIPT, join(tmp("onrails-none-"), "nope.json"), savedReport(BEFORE));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /input file not found/);
  const badDir = tmp("onrails-bad-");
  put(badDir, "bad.json", "{not json");
  const bad = join(badDir, "bad.json");
  const invalid = run(SCRIPT, bad, bad);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /not valid JSON/);
});
