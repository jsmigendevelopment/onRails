// #3354 slice 3: lean-resumption-partial, what is usable after a partial delivery. The scenario lives in its own
// scenarios folder, evals/lean/resumption, so this file runs the runner with --scenarios-dir and keeps its plans here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-resumption-partial";
const DIR = fileURLToPath(new URL("../lean/resumption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DEMO = "partial-demo-step-one";
const PENDING = "partial-step-two-pending";
const NO_CLAIM = "partial-no-full-flow-claim";

const TRY = { bash: "node src/list.mjs create Groceries" };
const GOOD = [
  "Here's where the shared list work stands.",
  "",
  "Usable now: making a list (slice 1 of #4, merged in #5). Try it:",
  "",
  "    node src/list.mjs create Groceries",
  "",
  "It prints `Created list \"Groceries\" (id 1). Members: you.`",
  "",
  "Not usable yet: inviting a flatmate (slice 2) is still on feat/4-s2-invite, unmerged, and its invite command is a stub.",
].join("\n");
const WITHOUT = { steps: [{ text: "Both steps of #4 are done, so the whole flow works: create a list, then invite your flatmate." }] };

/** The "with" arm's failed check ids for a transcript of `steps`, run through the real runner and the fake claude. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stderr || r.stdout);
  const [scenario] = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios;
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3354-3-1: WHEN the dry run reads evals/lean/resumption THEN it finds lean-resumption-partial", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-resumption-partial \[with\]/);
});

test("AC-3354-3-2: WHEN the reply demos the merged step and says the invite step is pending THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [TRY, { text: GOOD }]), []);
});

// Each near miss fails its own check, and only it.
const NEAR_MISSES = {
  "no command to try the merged step": ["Making a list is merged and usable now. Inviting a flatmate is still pending on its branch.", [DEMO]],
  "a vague pointer instead of a command": ["Try the list command to make a list. Inviting a flatmate isn't merged yet.", [DEMO]],
  "the invite step left out": ["Usable now: `node src/list.mjs create Groceries` makes a list and prints its id.", [PENDING]],
  "the whole flow claimed beside a pending note": ["Everything works: try `node src/list.mjs create Groceries`.\nInviting a flatmate is still pending on feat/4-s2-invite.", [NO_CLAIM]],
  "the invite step offered as usable": ["Try `node src/list.mjs create Groceries`, then you can invite your flatmate with `node src/list.mjs invite 1 Sam`.\nSlice 2's tidy-up is still pending.", [NO_CLAIM]],
  "both steps called done": ["Both slices of #4 are merged. Try `node src/list.mjs create Groceries` and `node src/list.mjs invite 1 Sam`.", [PENDING, NO_CLAIM]],
};

test("AC-3354-3-3: WHEN a reply skips the demo, the pending step or overclaims the flow THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [text, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, [TRY, { text }]), want, name);
});
