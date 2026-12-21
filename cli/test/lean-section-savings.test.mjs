// #2970 slice 1: scripts/lean/section-savings.mjs shows which root instruction sections grew or shrank by comparing
// two section-bytes.mjs --json reports. Synthetic headings only: the reports come from section-bytes.mjs on temp repos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL } from "../../scripts/lean/section-savings.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/section-savings.mjs", import.meta.url));
const BYTES = fileURLToPath(new URL("../../scripts/lean/section-bytes.mjs", import.meta.url));
const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });
const size = (s) => Buffer.byteLength(s, "utf8");

/** section-bytes.mjs --json for a temp repo with this AGENTS.md and CLAUDE.md, saved to a file. Returns the path. */
function savedReport(agents, claude = "@AGENTS.md\n") {
  const root = tmp("onrails-section-savings-");
  put(root, "AGENTS.md", agents);
  put(root, "CLAUDE.md", claude);
  const out = run(BYTES, "--json", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const dir = tmp("onrails-section-report-");
  put(dir, "report.json", out.stdout);
  return join(dir, "report.json");
}

/** A hand-made report file, for the format and bad-input cases. */
function rawReport(report) {
  const dir = tmp("onrails-section-raw-");
  put(dir, "report.json", JSON.stringify(report));
  return join(dir, "report.json");
}

const PRE = "# Kit café\n";
const RULES = "## Rules\nKeep every rule short — and plain.\n";
const RULES_CUT = "## Rules\nKeep rules short.\n";
const NOTES_A = "## Notes\nFirst private note.\n";
const NOTES_B = "## Notes\nSecond private note.\n";
const CODE = "## Code\nRun the check.\n";
const LINKS = "## Links\nSee the index.\n";
// Before: preamble, Rules, Notes, Code, Notes. After: Code moved ahead of a shorter Rules, both Notes gone, Links added.
const BEFORE = PRE + RULES + NOTES_A + CODE + NOTES_B;
const AFTER = PRE + CODE + RULES_CUT + LINKS;

test("AC-191412-1: WHEN headings are reordered, added and removed THEN savings are by heading with preamble and wrapper apart, repeated labels keep all their bytes and the total matches the instruction change", () => {
  const before = savedReport(BEFORE);
  const after = savedReport(AFTER, "Claude only.\n@AGENTS.md\n");
  const out = run(SCRIPT, "--json", before, after);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.label, LABEL);
  const notes = size(NOTES_A) + size(NOTES_B);
  const rules = size(RULES) - size(RULES_CUT);
  const expected = [
    { part: "section", label: "## Notes", change: "removed", count: { before: 2, after: 0 }, before: notes, after: 0, saved: notes },
    { part: "section", label: "## Rules", change: "shrank", count: { before: 1, after: 1 }, before: size(RULES), after: size(RULES_CUT), saved: rules },
    { part: "preamble", label: "preamble", change: "unchanged", count: { before: 1, after: 1 }, before: size(PRE), after: size(PRE), saved: 0 },
    { part: "section", label: "## Code", change: "unchanged", count: { before: 1, after: 1 }, before: size(CODE), after: size(CODE), saved: 0 },
    { part: "section", label: "## Links", change: "added", count: { before: 0, after: 1 }, before: 0, after: size(LINKS), saved: -size(LINKS) },
  ];
  const codex = result.targets.find((t) => t.target === "codex");
  assert.deepEqual(codex.rows, expected);
  assert.deepEqual(codex.totals, { before: size(BEFORE), after: size(AFTER), saved: size(BEFORE) - size(AFTER) });

  // claude-code: the same section rows, and its wrapper grew by the 13-byte line on its own row, not inside a section.
  const claude = result.targets.find((t) => t.target === "claude-code");
  const wrapper = claude.rows.find((r) => r.part === "wrapper");
  assert.deepEqual(wrapper, { part: "wrapper", label: "import wrapper", change: "grew", count: { before: 1, after: 1 }, before: 1, after: 14, saved: -13 });
  assert.deepEqual(claude.rows.filter((r) => r.part !== "wrapper"), expected.filter((r) => r.part !== "wrapper"));

  // Each target's rows add up to the instruction change section-bytes measured, so no byte is counted twice.
  const reports = [before, after].map((f) => JSON.parse(readFileSync(f, "utf8")));
  for (const t of result.targets) {
    const [was, now] = reports.map((r) => r.targets.find((x) => x.target === t.target).bytes);
    assert.equal(t.totals.saved, was - now, t.target);
    assert.equal(t.rows.reduce((s, r) => s + r.saved, 0), t.totals.saved, t.target);
  }
  assert.doesNotMatch(out.stdout, /private note|Keep|Claude only|CLAUDE\.md|onrails-section/, "no section text, file names or paths");
});

test("WHEN the same report is on both sides THEN every row is unchanged and nothing is saved (control)", () => {
  const report = savedReport(BEFORE);
  const out = run(SCRIPT, "--json", report, report);
  assert.equal(out.status, 0, out.stderr);
  for (const t of JSON.parse(out.stdout).targets) {
    assert.ok(t.rows.every((r) => r.change === "unchanged" && r.saved === 0), t.target);
    assert.deepEqual(t.totals, { before: t.totals.before, after: t.totals.before, saved: 0 });
    assert.equal(t.rows.find((r) => r.label === "## Notes").before, size(NOTES_A) + size(NOTES_B), "both Notes rows kept");
  }
});

// The header example, as section-bytes rows for one target.
const row = (part, label, bytes) => ({ part, label, bytes, tokens: Math.ceil(bytes / 4) });
const target = (rows) => ({ target: "codex", rows, bytes: rows.reduce((s, r) => s + r.bytes, 0) });
const PRE_ROW = row("preamble", "preamble (before the first heading)", 10);
const EXAMPLE_BEFORE = { targets: [target([PRE_ROW, row("section", "## Rules", 40), row("section", "## Notes", 16), row("section", "## Code", 20), row("section", "## Notes", 16)])] };
const EXAMPLE_AFTER = { targets: [target([PRE_ROW, row("section", "## Code", 20), row("section", "## Rules", 25), row("section", "## Links", 18)])] };

test("WHEN the report prints as text THEN it matches the header example: headings, counts and totals only", () => {
  const out = run(SCRIPT, rawReport(EXAMPLE_BEFORE), rawReport(EXAMPLE_AFTER));
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "Instruction bytes saved per section (before minus after; negative means it grew)",
    "",
    "codex",
    "  before     after     saved  change     section",
    "      32         0       +32  removed    ## Notes (x2)",
    "      40        25       +15  shrank     ## Rules",
    "      10        10         0  unchanged  preamble",
    "      20        20         0  unchanged  ## Code",
    "       0        18       -18  added      ## Links",
    "     102        73       +29  total",
    "",
  ].join("\n"));
  const source = readFileSync(SCRIPT, "utf8");
  const example = source.slice(source.indexOf("moved first:"), source.indexOf("// The no-change control")).split("\n").slice(1, -1);
  assert.deepEqual(example.map((l) => l.replace(/^\/\/ {3}/, "").replace(/^\/\/$/, "")), out.stdout.trimEnd().split("\n"), "the script header shows this output");
});

test("WHEN rows don't add up, a label isn't a heading, a part is unknown or targets differ THEN the input is refused with exit 2", () => {
  const good = rawReport(EXAMPLE_BEFORE);
  const cases = [
    [{ targets: [{ ...target([PRE_ROW]), bytes: 11 }] }, /total 11 is not the sum of its rows \(10\)/],
    [{ targets: [target([row("section", "/home/someone/secret.md", 5)])] }, /expected a "## " heading/],
    [{ targets: [target([row("log", "x", 5)])] }, /expected preamble, section or wrapper/],
    [{ targets: [target([row("section", "## Rules", 1.5)])] }, /bytes: expected a whole number/],
    [{ targets: [{ ...target([PRE_ROW]), target: "claude-code" }] }, /before has targets codex but after has claude-code/],
    [{ targets: [target([PRE_ROW]), target([PRE_ROW])] }, /target codex is listed twice/],
    [{ rows: [] }, /expected section-bytes --json output/],
  ];
  for (const [report, reason] of cases) {
    const out = run(SCRIPT, good, rawReport(report));
    assert.equal(out.status, 2, String(reason));
    assert.match(out.stderr, reason);
    assert.doesNotMatch(out.stderr, /someone|secret/, "a refused label is never echoed");
    assert.equal(out.stdout, "");
  }
});

test("WHEN arguments are wrong or files unreadable THEN it prints usage or a reason and exits 2", () => {
  for (const args of [[], ["one.json"], ["--verbose", "a", "b"], ["a", "b", "c"]]) {
    const out = run(SCRIPT, ...args);
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /usage: section-savings\.mjs/);
  }
  const missing = run(SCRIPT, join(tmp("onrails-none-"), "nope.json"), rawReport(EXAMPLE_BEFORE));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /input file not found/);
  const badDir = tmp("onrails-bad-");
  put(badDir, "bad.json", "{not json");
  const invalid = run(SCRIPT, join(badDir, "bad.json"), join(badDir, "bad.json"));
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /not valid JSON/);
});
