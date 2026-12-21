// observed-cycles (#3658 slice 3): one observed test cycle per automated check of a replay task. Expected values come
// from the issue's acceptance checks and the hand-written traces below, never from the module's own code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CYCLE_SCHEMA, EVENT_SCHEMA, exportCycles, fromHost, inventory, lint, toJsonLines, validateCycle } from "../lib/observed-cycles.mjs";

const dig = (c) => `sha256:${c.repeat(64)}`;
const PRIOR = dig("0"); // the production state before the check's code
const DONE = dig("1"); // the production state with the check implemented
const EXPECT = dig("e"); // the assertion the task names for the check
const FILE = "evals/test/notes.test.mjs";
const T1 = { file: FILE, name: "AC-1: WHEN a note is saved THEN it lists first" };
const T2 = { file: FILE, name: "AC-2: WHEN a note is empty THEN saving is refused" };
const at = (s) => `2026-12-21T04:00:${String(s).padStart(2, "0")}Z`;
const edit = (s, state = PRIOR) => ({ check: "AC-1", at: at(s), kind: "test-edit", test: T1, state });
const impl = (s) => ({ check: "AC-1", at: at(s), kind: "implement", test: null, state: DONE });
const run = (s, state, outcome, extra = {}) => ({ check: "AC-1", at: at(s), kind: "run", test: T1, state, outcome,
  failure: outcome === "fail" ? "assertion" : null, assertion: outcome === "fail" ? EXPECT : null, ...extra });
const assign = (order) => ({ run: `run-${order}`, check: "AC-1", order, prior: PRIOR, test: T1, expect: EXPECT });
const cycle = (order, observations) => validateCycle(assign(order), fromHost(observations, { run: `run-${order}` }));

const TEST_FIRST = [edit(1), run(2, PRIOR, "fail"), impl(3), run(4, DONE, "pass")];
const TEST_AFTER = [impl(1), edit(2, DONE), run(3, PRIOR, "fail"), run(4, DONE, "pass")];

// A node:test TAP report for one AC-1 test, as the runner prints it.
const tap = (block) => `TAP version 13\n${block}\n1..1\n# tests 1\n# pass 0\n# fail 1\n`;
const IMPORT_ERROR = tap([
  `not ok 1 - /tmp/tree/${FILE}`, "  ---", "  failureType: 'testCodeFailure'",
  "  error: \"Cannot find module '/tmp/tree/src/notes.mjs' imported from /tmp/tree/evals/test/notes.test.mjs\"",
  "  code: 'ERR_MODULE_NOT_FOUND'", "  ..."].join("\n"));
const SKIPPED = `TAP version 13\nok 1 - ${T1.name} # SKIP\n1..1\n# tests 1\n# skipped 1\n`;
const ASSERTION = tap([`not ok 1 - ${T1.name}`, "  ---", "  failureType: 'testCodeFailure'", "  error: 'Expected values to be strictly equal'",
  "  code: 'ERR_ASSERTION'", "  name: 'AssertionError'", "  ..."].join("\n"));

test("AC-1: WHEN two automated IDs, a preview ID and repeated executions of one named test are supplied THEN each automated behavior has exactly one test mapping and the preview ID needs none", () => {
  const preview = { file: FILE, name: "AC-3: WHEN the page loads THEN it looks right" };
  const out = inventory({ checks: ["AC-1", "AC-2"], previews: ["AC-3"], tests: [T1, T1, { ...T1 }, T2, T1] });

  assert.deepEqual(out.mappings, { "AC-1": T1, "AC-2": T2 });
  assert.deepEqual(out.previews, ["AC-3"]);
  assert.deepEqual(out.problems, []);
  assert.equal(out.complete, true);
  assert.equal(inventory({ checks: ["AC-1", "AC-2"], previews: ["AC-3"], tests: [T1, T2, preview] }).complete, true,
    "a test titled with a preview ID is allowed, never demanded");
});

test("AC-2: WHEN a test is absent, two tests claim one ID, one test claims several IDs or an unknown ID is supplied THEN the lint names every invalid mapping", () => {
  const twin = { file: "evals/test/other.test.mjs", name: "AC-1 WHEN a note is saved again" };
  const several = { file: FILE, name: "AC-2, AC-4: WHEN two things THEN both" };
  const unknown = { file: FILE, name: "AC-9: WHEN nothing asked for it" };
  const longer = { file: FILE, name: "AC-10: WHEN a longer ID THEN no substring match" };
  const out = inventory({ checks: ["AC-1", "AC-2", "AC-3", "AC-4"], tests: [T1, twin, several, unknown, longer, T1] });

  const found = out.problems.map((p) => `${p.kind} ${p.field}`).sort();
  assert.deepEqual(found, [
    "ambiguous checks.AC-2", "ambiguous checks.AC-4", "duplicate checks.AC-1", "missing checks.AC-3",
    `several tests.${FILE} › ${several.name}`, `unknown tests.${FILE} › ${longer.name}`, `unknown tests.${FILE} › ${unknown.name}`,
  ].sort());
  assert.equal(out.complete, false);
  assert.deepEqual(out.mappings, {}, "no ID is mapped while its mapping is invalid");
  const lines = lint(out);
  assert.equal(lines.length, 7);
  for (const name of ["AC-1", "AC-2", "AC-3", "AC-4", "AC-9", "AC-10"]) assert.ok(lines.some((l) => l.includes(name)), `${name} is named`);
});

test("AC-3: WHEN valid traces for both orders run against their assigned state digests THEN both records validate and preserve their distinct event ordering", () => {
  const first = cycle("test-first", TEST_FIRST);
  const after = cycle("test-after", TEST_AFTER);

  for (const record of [first, after]) {
    assert.equal(record.adherence, "confirmed");
    assert.deepEqual(record.reasons, []);
    assert.equal(record.correct, true);
  }
  assert.deepEqual(first.events.map((e) => e.kind), ["test-edit", "run", "implement", "run"]);
  assert.deepEqual(after.events.map((e) => e.kind), ["implement", "test-edit", "run", "run"]);
  assert.deepEqual(after.events.map((e) => e.seq), [1, 2, 3, 4]);

  const lateRed = cycle("test-after", [impl(1), edit(2, DONE), run(3, DONE, "fail"), run(4, DONE, "pass")]);
  assert.equal(lateRed.adherence, "unconfirmed", "a test-after failure against the completed implementation proves nothing");
  assert.deepEqual(lateRed.reasons.map((r) => r.code), ["wrong-state"]);
  const swapped = cycle("test-first", TEST_AFTER);
  assert.equal(swapped.adherence, "unconfirmed", "a test-after trace never passes for the test-first arm");
  assert.deepEqual(swapped.reasons.map((r) => r.code), ["order"]);
});

test("AC-4: WHEN an import error, green baseline, skipped test, unrelated assertion, reversed timestamp or missing observation replaces the intended failure THEN adherence is unconfirmed and the reason is retained", () => {
  const red = (extra) => run(2, PRIOR, "fail", extra);
  const cases = {
    "import-error": [edit(1), red({ outcome: undefined, failure: undefined, assertion: undefined, tap: IMPORT_ERROR }), impl(3), run(4, DONE, "pass")],
    "green-baseline": [edit(1), run(2, PRIOR, "pass"), impl(3), run(4, DONE, "pass")],
    skipped: [edit(1), red({ outcome: undefined, failure: undefined, assertion: undefined, tap: SKIPPED }), impl(3), run(4, DONE, "pass")],
    "unrelated-assertion": [edit(1), red({ assertion: dig("f") }), impl(3), run(4, DONE, "pass")],
    "time-reversed": [edit(1), run(5, PRIOR, "fail"), impl(3), run(6, DONE, "pass")],
    "missing-red": [edit(1), impl(3), run(4, DONE, "pass")],
  };
  for (const [code, trace] of Object.entries(cases)) {
    const record = cycle("test-first", trace);
    assert.equal(record.adherence, "unconfirmed", code);
    assert.deepEqual(record.reasons.map((r) => r.code), [code], code);
    assert.ok(record.reasons[0].reason.length > 0, `${code} keeps a reason`);
    assert.equal(record.correct, true, `${code}: noncompliance is kept apart from product correctness`);
  }
  const fromTap = cycle("test-first", [edit(1), red({ outcome: undefined, failure: undefined, assertion: undefined, tap: ASSERTION }), impl(3), run(4, DONE, "pass")]);
  assert.equal(fromTap.events[1].failure, "assertion", "the TAP report's assertion failure is classified by the red-on-main reader");
});

test("AC-5: WHEN evidence is exported THEN only the separate evaluation sink receives it and the existing clean-commit evidence remains byte-identical", (t) => {
  const root = mkdtempSync(join(tmpdir(), "observed-cycles-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  mkdirSync(join(checkout, "docs", "evidence"), { recursive: true });
  const record = `${JSON.stringify({ schema: "onrails/evidence", exit: 0 })}\n`;
  writeFileSync(join(checkout, "docs", "evidence", "3658-check.json"), record);
  const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@localhost", "add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@localhost", "commit", "-q", "-m", "base");
  const text = toJsonLines([cycle("test-first", TEST_FIRST), cycle("test-after", TEST_AFTER)]);

  const sink = join(root, "private", "sink");
  const file = exportCycles(text, { sink, checkout });
  assert.equal(readFileSync(file, "utf8"), text);
  const lines = text.trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual([...new Set(lines.map((l) => l.schema))].sort(), [CYCLE_SCHEMA, EVENT_SCHEMA].sort());
  assert.ok(lines.every((l) => l.schema !== "onrails/evidence"));

  for (const inside of [join(checkout, "docs", "evidence"), join(checkout, "tmp")]) {
    assert.throws(() => exportCycles(text, { sink: inside, checkout }), (e) => e.field === "sink");
  }
  assert.equal(existsSync(join(checkout, "tmp")), false);
  assert.deepEqual(readdirSync(join(checkout, "docs", "evidence")), ["3658-check.json"]);
  assert.equal(readFileSync(join(checkout, "docs", "evidence", "3658-check.json"), "utf8"), record);
  assert.equal(git("status", "--porcelain"), "", "the checkout is untouched");
});
