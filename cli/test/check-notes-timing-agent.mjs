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
      const checks = /^# pass (\d+)$/m.exec(output)?.[1];
      const ratio = /median 1\.6 MB \/ 400 KB CPU ratio ([\d.]+)×/u.exec(output)?.[1];
      assert.ok(Number(checks) > 0 && ratio, output);
      t.diagnostic(`round ${round}, copy ${index + 1}: ${checks} passed, shortcut links ${ratio}×`);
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
  for (const path of [timing, "cli/test/scan-growth.mjs"]) cpSync(join(root, path), join(cwd, path));
  const parser = join(cwd, scripts, "notes-markdown.mjs");
  const original = readFileSync(parser, "utf8");
  const lookup = "    const near = byLine.get(line) ?? [];";
  assert.ok(original.includes(lookup), "blockFinder lookup changed");
  // Walk backwards through line numbers instead of looking up the line once. A link on
  // every item makes the number of comparisons grow quadratically with the input.
  const regression = original.replace("  return (line, title) => {", `  const lines = [...byLine.keys()];
  return (line, title) => {`).replace(lookup, `    const key = lines.findLast((candidate) => candidate === line);
    const near = byLine.get(key) ?? [];`);
  const attacks = join(cwd, timing);
  const existing = readFileSync(attacks, "utf8");
  const shape = '"a list followed by link lines":';
  assert.ok(existing.includes(shape), "list timing fixture changed");
  const name = "one link per list item";
  writeFileSync(attacks, existing.replace(shape, `"${name}": rep("- [a](https://e.org/x) ${"a".repeat(56)}\\n"),
    ${shape}`));
  const pattern = `--test-name-pattern=AC-1151-1 timing: WHEN the input is ${name} THEN`;
  const control = await runNotesTiming(cwd, pattern);
  assert.equal(control.code, 0, control.output);
  assert.match(control.output, /^# pass 1$/m);
  writeFileSync(parser, regression);
  const injected = await runNotesTiming(cwd, pattern);
  assert.equal(injected.code, 1, injected.output);
  assert.match(injected.output, /not ok \d+ - AC-1151-1 timing/);
  const ratio = /median 1\.6 MB \/ 400 KB CPU ratio ([\d.]+)×/u.exec(injected.output)?.[1];
  assert.ok(Number(ratio) > 8, injected.output);
  t.diagnostic(`injected walk-back grew ${ratio}×`);
});
