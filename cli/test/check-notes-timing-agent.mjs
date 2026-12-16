import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";
import { runNotesTiming, timing } from "./notes-timing-run.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const scripts = ".agents/skills/writing-for-people/scripts";

function passedCases(output) {
  const manifest = /^# expected notes cases (.+)$/m.exec(output)?.[1];
  assert.ok(manifest, output);
  const expected = JSON.parse(manifest.replaceAll("\\#", "#"));
  const passed = [...output.matchAll(/^ok \d+ - (.+)$/gm)]
    .map(([, name]) => name)
    .filter((name) => !/ # (?:SKIP|TODO)\b/.test(name))
    .map((name) => name.replaceAll("\\#", "#"));
  assert.ok(expected.length > 0, output);
  assert.deepEqual(passed, expected, output);
  assert.equal(Number(/^# pass (\d+)$/m.exec(output)?.[1]), expected.length, output);
  return passed.length;
}

function failedGrowthRatio(output) {
  const ratio = Number(/^# growth: .+; unrounded ratio ([\d.]+)$/m.exec(output)?.[1]);
  assert.ok(ratio > 8, output);
  return ratio;
}

test("AC-1162-1 regression: child copies ignore inherited test filters", async () => {
  const cwd = tmp("onrails-notes-filter-");
  mkdirSync(join(cwd, "cli/test"), { recursive: true });
  writeFileSync(join(cwd, timing), `import { test } from "node:test";
test("first", () => {});
test("second", () => {});
`);
  const previous = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = "--test-name-pattern=^first$";
  try {
    const result = await runNotesTiming(cwd);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /^# pass 2$/m);
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
  }
});

test("AC-1162-1 regression: a copy must pass every expected case by name", () => {
  const manifest = '# expected notes cases ["first","second"]\n';
  assert.equal(passedCases(`${manifest}ok 1 - first\nok 2 - second\n# pass 2\n`), 2);
  assert.throws(() => passedCases(`${manifest}ok 1 - first\n# pass 1\n`), { code: "ERR_ASSERTION" });
  assert.throws(() => passedCases(`${manifest}ok 1 - first\nok 2 - other\n# pass 2\n`), { code: "ERR_ASSERTION" });
  assert.throws(() => passedCases(`${manifest}ok 1 - first\nok 2 - second # SKIP\n# pass 1\n`), { code: "ERR_ASSERTION" });
  assert.equal(passedCases('# expected notes cases ["\\#1151 pitfall"]\nok 1 - \\#1151 pitfall\n# pass 1\n'), 1);
});

test("AC-1162-2 regression: a ratio of 8.004 still fails when printed as 8.00", () => {
  const detail = "# growth: median 1.6 MB / 400 KB CPU ratio 8.00×";
  assert.equal(failedGrowthRatio(`${detail}; unrounded ratio 8.004\n`), 8.004);
  assert.throws(() => failedGrowthRatio(`${detail}; unrounded ratio 8\n`), { code: "ERR_ASSERTION" });
});

test("AC-1162-1: four concurrent copies pass three times at load above 15", async (t) => {
  for (let round = 1; round <= 3; round++) {
    const loads = [loadavg()[0]];
    assert.ok(loads[0] > 15, `round ${round} needs a one-minute load average above 15, got ${loads[0]}`);
    const clock = setInterval(() => loads.push(loadavg()[0]), 1_000);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => runNotesTiming(root)))
      .finally(() => clearInterval(clock));
    loads.push(loadavg()[0]);
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") throw result.reason;
      const { code, signal, output } = result.value;
      assert.equal(code, 0, `round ${round}, copy ${index + 1} (${signal ?? code})\n${output}`);
      const checks = passedCases(output);
      const shortcut = /^# median 1\.6 MB \/ 400 KB CPU ratio ([\d.]+)×/mu.exec(output)?.[1];
      assert.ok(checks > 0 && shortcut, output);
      t.diagnostic(`round ${round}, copy ${index + 1}: ${checks} passed, shortcut links ${shortcut}×`);
    }
    const min = Math.min(...loads);
    const max = Math.max(...loads);
    assert.ok(min > 15, `round ${round} load fell to ${min.toFixed(2)}`);
    t.diagnostic(`round ${round} one-minute load average ${min.toFixed(2)}–${max.toFixed(2)}`);
  }
});

test("AC-1162-2: a walk-back quadratic in blockFinder fails a timing test", async (t) => {
  const cwd = tmp("onrails-notes-quadratic-");
  cpSync(join(root, scripts), join(cwd, scripts), { recursive: true });
  mkdirSync(join(cwd, "cli/test"), { recursive: true });
  for (const path of [timing, "cli/test/scan-growth.mjs", "cli/test/timing-reps.mjs"]) cpSync(join(root, path), join(cwd, path));
  const existing = readFileSync(join(cwd, timing), "utf8");
  const shape = '"a list followed by link lines":';
  assert.ok(existing.includes(shape), "list timing fixture changed");
  const parser = join(cwd, scripts, "notes-markdown.mjs");
  const original = readFileSync(parser, "utf8");
  const lookup = "    const near = byLine.get(line) ?? [];";
  assert.ok(original.includes(lookup), "blockFinder lookup changed");
  // Walk backwards through line numbers instead of looking up the line once. A link on
  // every item makes the number of comparisons grow quadratically with the input.
  const regression = original.replace("  return (line, title) => {", `  const lines = [...byLine.keys()];
  return (line, title) => {`).replace(lookup, `    const key = lines.findLast((candidate) => candidate === line);
    const near = byLine.get(key) ?? [];`);
  const name = "one link per list item";
  const title = `AC-1151-1 timing: WHEN the input is ${name} THEN`;
  const pattern = `--test-name-pattern=^${title}`;
  const control = await runNotesTiming(cwd, pattern);
  assert.equal(control.code, 0, control.output);
  assert.match(control.output, /^# pass 1$/m);
  const baseline = /^# growth: median 1\.6 MB \/ 400 KB CPU ratio ([\d.]+)×/mu.exec(control.output)?.[1];
  assert.ok(baseline, control.output);
  writeFileSync(parser, regression);
  const injected = await runNotesTiming(cwd, pattern);
  assert.equal(injected.code, 1, injected.output);
  assert.match(injected.output, new RegExp(`^not ok \\d+ - ${title}`, "m"));
  const ratio = failedGrowthRatio(injected.output);
  t.diagnostic(`shipped "${name}" case: ${baseline}× control, ${ratio.toFixed(2)}× with injected walk-back (limit 8×)`);
});
