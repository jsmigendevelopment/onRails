// #1727: a new failure in a timing file that then passes alone is cleared, under the rule in gate-tests.mjs. A fake
// step stands in for gate.mjs's, as in gate-tests-order.test.mjs: the first run of a suite is the full run, and each
// later call with one file is that file's run alone. One end-to-end run of the real gate covers the printed rerun line.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runTests } from "../../.agents/skills/coordinate/scripts/gate-tests.mjs";
import { tmp } from "./helpers.mjs";
import { LINUX, fail, fixture, run as runGate } from "./kit-gate-fixture.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));

function tree(files) {
  const root = tmp("onrails-gate-alone-");
  for (const file of files) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

// kit-gate and map are on main's timing list; a, b and the look-alikes are not.
const FIXTURE = ["cli/test/a.test.mjs", "cli/test/b.test.mjs", "cli/test/kit-gate.test.mjs", "cli/test/map.test.mjs",
  "cli/test/latest.test.mjs", "evals/test/e.test.mjs"];

const COUNTS = (tests, failed, cancelled = 0) => ({ tests, passed: tests - failed - cancelled, failed, cancelled, skipped: 0, todo: 0 });

/**
 * A fake gate step. `full` maps a file's name to the tests that fail in the full run, and `report` optionally to the
 * path the reporter gives for them. `alone` maps a file's name to its run alone: pass, fail, cancelled, incomplete,
 * none (no tests), or timeout. A file not in `alone` passes alone. `lostTap` loses the evals TAP file.
 */
function fakeStep(root, { full = {}, report = {}, alone = {}, lostTap = false }) {
  const calls = [];
  const seen = new Set();
  const step = async (name, file, args, folder, onLine) => {
    const destination = args.find((a) => a.startsWith("--test-reporter-destination=")).split("=")[1];
    const files = args.filter((a) => a.startsWith("./") && a.endsWith(".test.mjs"));
    const first = !seen.has(name);
    seen.add(name);
    calls.push({ name, files, first });
    if (destination !== "stderr" && !lostTap) writeFileSync(destination, `TAP version 13\nok 1 - ${name}\n`);
    const line = (test, path, testFailure = true) => onLine(JSON.stringify({ file: path, names: [test], aggregate: false, testFailure }));
    if (first) {
      let failed = 0;
      for (const path of files) {
        const own = basename(path);
        for (const test of full[own] ?? []) {
          line(test, report[own] ? join(root, report[own]) : join(root, folder, path));
          failed++;
        }
      }
      onLine(JSON.stringify({ counts: COUNTS(files.length * 2, failed) }));
      return { code: failed ? 1 : 0, problem: failed ? "exit 1" : "" };
    }
    const path = join(root, folder, files[0]);
    const outcome = alone[basename(path)] ?? "pass";
    if (outcome === "timeout") return { code: null, problem: "timed out" };
    if (outcome === "incomplete") return { code: 0, problem: "" };
    if (outcome === "none") onLine(JSON.stringify({ counts: COUNTS(0, 0) }));
    if (outcome === "pass") onLine(JSON.stringify({ counts: COUNTS(2, 0) }));
    if (outcome === "fail") {
      line("slow path", path);
      onLine(JSON.stringify({ counts: COUNTS(2, 1) }));
    }
    if (outcome === "cancelled") {
      line("slow path", path, false);
      onLine(JSON.stringify({ counts: COUNTS(2, 0, 1) }));
    }
    return outcome === "pass" || outcome === "none" ? { code: 0, problem: "" } : { code: 1, problem: "exit 1" };
  };
  return { step, calls };
}

async function run(options, files = FIXTURE) {
  const root = tree(files);
  const fake = fakeStep(root, options);
  const lines = [];
  const problems = await runTests(root, fake.step, new Map(), (line) => lines.push(line), { now: () => 0 });
  return { ...fake, lines, problems, alone: fake.calls.filter((c) => !c.first).map((c) => c.files[0]) };
}

const CLEARED = (file) => `cleared, passed alone (timing file): cli/test/${file}`;

test("AC-1727-1: WHEN the only new failures are in one or two timing files and each passes alone THEN they leave no problems, each is logged as cleared, and the gate passes", async () => {
  const one = await run({ full: { "kit-gate.test.mjs": ["ratio 8.05 against 8"] } });
  assert.deepEqual(one.problems, []);
  assert.ok(one.lines.includes("passed alone: cli/test/kit-gate.test.mjs"), one.lines.join("\n"));
  assert.ok(one.lines.includes(CLEARED("kit-gate.test.mjs")), one.lines.join("\n"));
  assert.equal(one.lines.at(-1), "Failures: 1 new, all in timing files, all passed alone: cleared.");
  assert.ok(!one.lines.some((l) => /The gate still fails/.test(l)), one.lines.join("\n"));

  const two = await run({ full: { "kit-gate.test.mjs": ["one", "two"], "map.test.mjs": ["three"] } });
  assert.deepEqual(two.problems, []);
  assert.deepEqual(two.alone, ["./test/kit-gate.test.mjs", "./test/map.test.mjs"], "each file once, alone");
  assert.ok(two.lines.includes(CLEARED("kit-gate.test.mjs")) && two.lines.includes(CLEARED("map.test.mjs")), two.lines.join("\n"));
  assert.equal(two.lines.at(-1), "Failures: 3 new, all in timing files, all passed alone: cleared.");
});

test("AC-1727-2: WHEN a timing file fails in the full run and fails alone THEN the gate fails as today", async () => {
  const { problems, lines } = await run({ full: { "kit-gate.test.mjs": ["quadratic"] }, alone: { "kit-gate.test.mjs": "fail" } });
  assert.deepEqual(problems, ["cli/test/kit-gate.test.mjs > quadratic"]);
  assert.ok(lines.includes("failed alone: cli/test/kit-gate.test.mjs"), lines.join("\n"));
  assert.ok(lines.includes("Failures: 1 new: each failing file runs again alone, for the record. The gate still fails."), lines.join("\n"));
  assert.ok(!lines.some((l) => l.startsWith("cleared")), lines.join("\n"));

  // One of two timing files fails alone: nothing is cleared, not even the one that passed alone.
  const mixed = await run({ full: { "kit-gate.test.mjs": ["slow"], "map.test.mjs": ["noisy"] }, alone: { "kit-gate.test.mjs": "fail" } });
  assert.deepEqual(mixed.problems, ["cli/test/kit-gate.test.mjs > slow", "cli/test/map.test.mjs > noisy"]);
  assert.ok(mixed.lines.includes("passed alone: cli/test/map.test.mjs"), mixed.lines.join("\n"));
  assert.ok(!mixed.lines.some((l) => l.startsWith("cleared")), mixed.lines.join("\n"));
});

test("AC-1727-3: WHEN a timing file fails and passes alone, and a file outside the timing list fails in the same run THEN nothing is cleared and the gate fails", async () => {
  for (const other of [{ "a.test.mjs": ["real bug"] }, { "e.test.mjs": ["real bug"] }]) {
    const { problems, lines, alone } = await run({ full: { "kit-gate.test.mjs": ["ratio"], ...other } });
    const [file] = Object.keys(other);
    assert.equal(problems.length, 2, JSON.stringify(problems));
    assert.ok(problems.includes("cli/test/kit-gate.test.mjs > ratio"), JSON.stringify(problems));
    assert.ok(problems.some((p) => p.endsWith(`${file} > real bug`)), JSON.stringify(problems));
    assert.equal(alone.length, 2, "each file still runs alone, for the record");
    assert.ok(lines.includes("passed alone: cli/test/kit-gate.test.mjs"), lines.join("\n"));
    assert.ok(lines.includes("Failures: 2 new: each failing file runs again alone, for the record. The gate still fails."), lines.join("\n"));
    assert.ok(!lines.some((l) => l.startsWith("cleared")), lines.join("\n"));
  }
});

test("AC-1727-4: WHEN three timing files fail and each passes alone THEN nothing is cleared and the gate fails", async () => {
  const { problems, lines, alone } = await run({ full: { "kit-gate.test.mjs": ["one"], "map.test.mjs": ["two"], "latest.test.mjs": ["three"] } });
  assert.equal(problems.length, 3, JSON.stringify(problems));
  assert.equal(alone.length, 3, "each file still runs alone, for the record");
  assert.equal(lines.filter((l) => l.startsWith("passed alone: ")).length, 3, lines.join("\n"));
  assert.ok(!lines.some((l) => l.startsWith("cleared")), lines.join("\n"));
});

test("AC-1727-5: WHEN the run alone is incomplete, cancelled, times out or reports no tests THEN the failure stays", async () => {
  for (const outcome of ["incomplete", "cancelled", "timeout", "none"]) {
    const { problems, lines } = await run({ full: { "kit-gate.test.mjs": ["ratio"] }, alone: { "kit-gate.test.mjs": outcome } });
    assert.deepEqual(problems, ["cli/test/kit-gate.test.mjs > ratio"], outcome);
    assert.ok(!lines.some((l) => l.startsWith("cleared")), `${outcome}: ${lines.join("\n")}`);
    assert.ok(lines.includes("Failures: 1 new: each failing file runs again alone, for the record. The gate still fails."), outcome);
  }
});

test("#1727: WHEN a suite gives incomplete results THEN a timing failure that passes alone is not cleared", async () => {
  const { problems, lines } = await run({ full: { "kit-gate.test.mjs": ["ratio"] }, lostTap: true });
  assert.deepEqual(problems, ["evals gave incomplete results", "cli/test/kit-gate.test.mjs > ratio"]);
  assert.ok(lines.includes("passed alone: cli/test/kit-gate.test.mjs"), lines.join("\n"));
  assert.ok(!lines.some((l) => l.startsWith("cleared")), lines.join("\n"));
});

test("AC-1727-6: WHEN the head's tree adds a test file that isn't on main's timing list THEN a failure in it is never cleared", async () => {
  // Look-alikes of listed names run in the CLI suite, and pass alone, but stay failures.
  for (const name of ["kit-gate-timing.test.mjs", "xkit-gate.test.mjs", "my-timing.test.mjs"]) {
    const { problems, lines } = await run({ full: { [name]: ["ratio"] } }, [...FIXTURE, `cli/test/${name}`]);
    assert.deepEqual(problems, [`cli/test/${name} > ratio`], name);
    assert.ok(lines.includes(`passed alone: cli/test/${name}`), lines.join("\n"));
    assert.ok(!lines.some((l) => l.startsWith("cleared")), `${name}: ${lines.join("\n")}`);
  }
  // A failure the timing suite reports under a listed name, but at a path outside cli/test, or for a file the suite never
  // ran, is not cleared either.
  for (const [own, path] of [["kit-gate.test.mjs", "evals/test/kit-gate.test.mjs"], ["map.test.mjs", "cli/test/figures-svg.test.mjs"]]) {
    const { problems, lines } = await run({ full: { [own]: ["ratio"] }, report: { [own]: path } });
    assert.deepEqual(problems, [`${path} > ratio`], path);
    assert.ok(!lines.some((l) => l.startsWith("cleared")), `${path}: ${lines.join("\n")}`);
  }
});

test("AC-1727-7: WHEN more than 5 new failures happen THEN no file runs alone and the gate asks for a whole quiet re-run, as today", async () => {
  const { problems, lines, alone } = await run({ full: { "kit-gate.test.mjs": ["1", "2", "3"], "map.test.mjs": ["4", "5", "6"] } });
  assert.deepEqual(alone, []);
  assert.equal(problems.at(-1), "more than 5 failures: a whole quiet re-run is needed");
  assert.equal(problems.length, 7);
  assert.equal(lines.at(-1), "Failures: 6 new, more than 5: no file runs again alone; a whole quiet re-run is needed.");
  assert.ok(!lines.some((l) => /alone:|cleared/.test(l)), lines.join("\n"));
});

test("AC-1727-8: WHEN the gate passes after a clearing THEN it prints the rerun line before GATE PASS <sha>", LINUX, () => {
  // gate-acs is on main's timing list. Its test fails in the full run only: the first run leaves a mark in the gate's
  // private run folder, two levels above each step's HOME, as in kit-gate-quiet.test.mjs's AC-1257-3.
  const flaky = `import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
test("cli timing", () => {
  const seen = join(dirname(dirname(homedir())), "timing-seen");
  if (existsSync(seen)) return;
  writeFileSync(seen, "");
  throw new Error("8.05 against 8");
});`;
  const f = fixture({ files: { "cli/test/gate-acs.test.mjs": flaky } });
  const result = runGate(f);
  assert.equal(result.stdout, `rerun: true (cleared 1 timing files alone)\nGATE PASS ${f.sha}\n`, result.stderr);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /^new: cli\/test\/gate-acs\.test\.mjs > cli timing$/m);
  assert.match(result.stderr, /^passed alone: cli\/test\/gate-acs\.test\.mjs$/m);
  assert.match(result.stderr, /^cleared, passed alone \(timing file\): cli\/test\/gate-acs\.test\.mjs$/m);
  assert.match(result.stderr, /^Failures: 1 new, all in timing files, all passed alone: cleared\.$/m);

  // The same flaky test outside the timing list stays a failure, with no rerun line.
  const outside = fixture({ files: { "cli/test/flaky.test.mjs": flaky } });
  const failed = runGate(outside);
  fail(outside, failed, /cli\/test\/flaky\.test\.mjs > cli timing$/m);
  assert.doesNotMatch(failed.stdout, /rerun/);
  assert.match(failed.stderr, /^passed alone: cli\/test\/flaky\.test\.mjs$/m);
});

test("AC-1727-9: WHEN coordinate step 6.1.3 is read THEN its kit gate line clears a timing file that passes alone, and a failure otherwise stays a failure", () => {
  const skill = coordinateText();
  const kitGate = skill.split("\n").find((line) => line.includes("**On a kit gate machine approved for unfenced checks,**"));
  assert.ok(kitGate, "step 6.1.3 names the kit gate machine");
  const text = "With up to 5 new failures, the gate runs each failing file again alone and logs `passed alone` or `failed alone`. " +
    "When every new failure is in a timing file (`TIMING` in `gate-tests.mjs`), at most 2 files fail, and each passes alone, " +
    "the gate clears them and logs `cleared, passed alone`: the run alone takes the same measurement again, and a real slow " +
    "path fails it too. Put each cleared file in the `Checks:` comment. Apart from that, a failure stays a failure, and only " +
    "the baseline excuses one.";
  assert.ok(kitGate.includes(text), "the line holds the new text word for word");
  assert.ok(!kitGate.includes("for the record only"), "the old words are gone");
  const exception = kitGate.indexOf("the gate clears them");
  assert.ok(exception >= 0 && kitGate.indexOf("a failure stays a failure, and only the baseline excuses one") > exception);
});

test("AC-1727-11: WHEN the skills are synced and bundled THEN every copy of the changed gate files matches its source", () => {
  const copies = [".claude/skills/coordinate", "plugin/cli/kit/files/core/.agents/skills/coordinate",
    "plugin/cli/kit/files/core/.claude/skills/coordinate"];
  for (const file of ["scripts/gate-tests.mjs", "scripts/gate.mjs", "SKILL.md"]) {
    const source = readFileSync(join(REPO, ".agents/skills/coordinate", file), "utf8");
    for (const copy of copies) assert.equal(readFileSync(join(REPO, copy, file), "utf8"), source, `${copy}/${file}`);
  }
});
