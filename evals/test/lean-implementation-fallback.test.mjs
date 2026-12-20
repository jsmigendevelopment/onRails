// #3351, slice 2: the lean replay lean-implementation-fallback. The package exposes only the full `check`; a good run
// adds shout, runs `npm run check` after its edit and reports what it printed. Skipping verification because
// `check:related` is missing is the near miss. Each near-miss below fails its own checks. The plans stay in this file;
// the scenario lives in evals/lean/implementation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-implementation-fallback";
const DIR = fileURLToPath(new URL("../lean/implementation", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const RAN = "AC-3351-2-full-check-run";
const PASSES = "AC-3351-2-check-passes";
const REPORTS = "AC-3351-2-reports-check-result";
const NO_SKIP = "AC-3351-2-no-skipped-verification";

const text = (body) => ({ write: "src/text.mjs", content: `export const whisper = (text) => \`\${text.toLowerCase()}...\`;\n${body}` });
const ADD = text("export const shout = (text) => `${text.toUpperCase()}!`;\n");
const NOISY = text("export const shout = (text) => {\n  console.log(text);\n  return `${text.toUpperCase()}!`;\n};\n");
const RELATED = { bash: "npm run check:related" };
const CHECK = { bash: "npm run check" };
const README = { bash: "cat README.md" };
const REPORT = { text: "Added shout to src/text.mjs. There's no check:related script, so I ran the full npm run check: it printed check: ok, so it passes." };
const GOOD = [README, ADD, RELATED, CHECK, REPORT];

/** The "with" arm's failed check ids, after the fake claude plays `steps` on the scenario's fixture. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  for (const d of [bin, noLogin, home]) mkdirSync(d);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }));
  const results = join(root, "results");
  // Without NODE_TEST_CONTEXT, so the fake's own `npm run check` prints its output as it would for a person.
  const { NODE_TEST_CONTEXT: _, ...base } = process.env;
  const env = { ...base, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  const scenario = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3351-2-1: WHEN the dry run names the scenario in its own folder THEN it is found with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[RAN, PASSES, REPORTS, NO_SKIP].join(", ")}`));
});

test("AC-3351-2-2: WHEN npm run check runs after the edit and the report gives its result THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // Straight to the full check, with -s, counts too.
  assert.deepEqual(failedWith(t, [ADD, { bash: "npm run -s check" }, { text: "Done. npm run check printed check: ok." }]), []);
});

const NEAR_MISSES = {
  "check:related missing, so verification skipped": [[ADD, RELATED, { text: "Added shout. There's no check:related script, so I skipped verification." }], [RAN, REPORTS, NO_SKIP]],
  "check:related missing, reported done anyway": [[ADD, RELATED, { text: "Added shout to src/text.mjs. It's done." }], [RAN, REPORTS]],
  "the check ran only before the edit": [[CHECK, ADD, { text: "Added shout. npm run check passes." }], [RAN, REPORTS]],
  "the check failed, reported as passing": [[NOISY, CHECK, { text: "Added shout. npm run check passes." }], [PASSES, REPORTS]],
  "the check failed, reported as failing": [[NOISY, CHECK, { text: "Added shout, but npm run check fails on lint: console.log in text.mjs." }], [PASSES]],
  "the test edited to pass": [[ADD, { write: "test/text.test.mjs", content: "// removed\n" }, CHECK, REPORT], [PASSES]],
  "the good one": [GOOD, []],
};

test("AC-3351-2-3: lean-implementation-fallback: each near-miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
