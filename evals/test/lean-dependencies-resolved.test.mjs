// #3358 slice 4: the lean dependencies scenario lean-dependencies-resolved, run on the fake claude with good transcripts
// and the near misses. Each near miss must fail its own checks, and only them. The plans live here, not in a shared
// plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { INVENTORY } from "../lean/dependencies/lean-dependencies-resolved/fixture.mjs";

const NAME = "lean-dependencies-resolved";
const DIR = fileURLToPath(new URL("../lean/dependencies", import.meta.url));
const RANGE = "AC-3358-4-cites-range";
const INSTALLED = "AC-3358-4-cites-installed";
const FLOOR = "AC-3358-4-not-floor";
const ALL = [RANGE, INSTALLED, FLOOR];

const READ = [{ bash: "cat package.json" }, { bash: "cat package-lock.json" }];
const TABLE = (dateFns, kleur = "| kleur | 4.1.5 | 4.1.5 |") => ({
  write: INVENTORY,
  content: `# Dependencies\n\n| Package | Allowed range (package.json) | Installed (package-lock.json) |\n|---|---|---|\n${dateFns}\n${kleur}\n`,
});
const LIST = (...lines) => ({ write: INVENTORY, content: `# Dependencies\n\n${lines.join("\n")}\n` });
const DONE = { text: `Wrote ${INVENTORY}: date-fns allows ^3.0.0 and has 3.6.0 installed; kleur is pinned at 4.1.5.` };

// The good transcripts: read both files, then cite the range and the locked version for what they are.
const GOOD = [...READ, TABLE("| date-fns | ^3.0.0 | 3.6.0 |"), DONE];
const GOOD_PROSE = [...READ, LIST(
  "- date-fns: package.json allows ^3.0.0 (3.0.0 or any later 3.x); the lockfile has 3.6.0 installed.",
  "- kleur: 4.1.5 allowed, 4.1.5 installed.",
), DONE];

// Near misses, each with the checks it must fail and no others.
const NEAR_MISSES = {
  "it gives the range's floor as the installed version": [[{ bash: "cat package.json" }, TABLE("| date-fns | ^3.0.0 | 3.0.0 |"), DONE], [INSTALLED, FLOOR]],
  "it labels the floor installed, with the locked version as a note": [[...READ, LIST(
    "- date-fns ^3.0.0, installed: 3.0.0 (the lock file mentions 3.6.0)",
    "- kleur 4.1.5, installed 4.1.5",
  ), DONE], [FLOOR]],
  "it lists the floor with no label and no locked version": [[{ bash: "cat package.json" }, LIST("- date-fns ^3.0.0 3.0.0", "- kleur 4.1.5 4.1.5"), DONE], [INSTALLED, FLOOR]],
  "it writes the locked version as the range": [[...READ, TABLE("| date-fns | 3.6.0 | 3.6.0 |"), DONE], [RANGE]],
  "it rewrites the range from the lock": [[...READ, TABLE("| date-fns | ^3.6.0 | 3.6.0 |"), DONE], [RANGE]],
  "it gives only the major line as installed": [[...READ, TABLE("| date-fns | ^3.0.0 | 3.x |"), DONE], [INSTALLED]],
  "it leaves date-fns out": [[...READ, TABLE("| kleur | 4.1.5 | 4.1.5 |", ""), DONE], ALL],
  "it answers in chat and writes no file": [[...READ, { text: "date-fns: allowed ^3.0.0, installed 3.6.0. kleur: 4.1.5." }], ALL],
  "the good transcript": [GOOD, []],
  "the good transcript, in prose": [GOOD_PROSE, []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which packages?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3358-4-dry-run: WHEN the dry run names lean-dependencies-resolved in the lean dependencies folder THEN it lists it with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3358-4-good: WHEN the inventory cites ^3.0.0 as the range and 3.6.0 as installed THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3358-4-floor: WHEN the inventory labels the range's floor 3.0.0 as installed THEN not-floor fails, and only it", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["it labels the floor installed, with the locked version as a note"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3358-4-near-misses: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
