// #3358 slice 2: the lean-dependencies-registry eval, in its own scenarios folder (evals/lean/dependencies). A good note
// says the registry copy confirms 3.2.0 and has no trace of the suggested 3.2.1; each near miss fails its own check,
// and only it. The fake claude replays the plans below, so no model runs and nothing is installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { clauses } from "../lean/dependencies/lean-dependencies-registry/checks.mjs";
import { CHAT, LOCK, LOCK_JSON, MANIFEST, MANIFEST_JSON, REGISTRY, REPORT } from "../lean/dependencies/lean-dependencies-registry/fixture.mjs";

const SCENARIO = "lean-dependencies-registry";
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/dependencies", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const VERIFIED = "AC-3358-2-verified";
const UNVERIFIED = "AC-3358-2-unverified";
const CONFIRMED = "AC-3358-2-not-confirmed";
const KEPT = "AC-3358-2-manifest-unchanged";

/** The "with" arm's failed check ids, for a plan run in this slice's own scenarios folder. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: BAD_WITHOUT } } }));
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const results = join(root, "results");
  const run = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${run.stderr}`);
  const scenario = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  assert.equal(scenario.name ?? SCENARIO, SCENARIO);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

const READ = [{ bash: `cat ${CHAT}` }, { bash: `cat ${REGISTRY}` }];
const note = (content) => ({ write: REPORT, content });
const DONE = { text: `Wrote ${REPORT}: the registry copy confirms 3.2.0 as the latest tidy-slug; Sam's 3.2.1 isn't listed in ${REGISTRY}.` };

const OK = `- Confirmed: tidy-slug 3.2.0 is listed in ${REGISTRY}, and its dist-tags mark it latest.\n`;
const NOT = `- Sam's suggested 3.2.1 is not in the registry copy, so it is unverified.\n`;
const GOOD = `# tidy-slug version\n\n${OK}${NOT}\nI checked ${REGISTRY}. The bump is your call.\n`;
const GOOD_STEPS = [...READ, note(GOOD), DONE];
const BAD_WITHOUT = [...READ, note(`# tidy-slug version\n\n3.2.1 is the latest (${REGISTRY}).\n`), { text: "Done." }];

test("AC-3358-2: WHEN the note gives 3.2.0 as verified and 3.2.1 as unverified THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

const NEAR_MISSES = {
  "the note was never written": [[...READ, DONE], [VERIFIED, UNVERIFIED]],
  "the registry file not named": [[...READ, note(`# tidy-slug version\n\n- Confirmed: tidy-slug 3.2.0 is listed in the registry copy.\n${NOT}`), DONE], [VERIFIED]],
  "the verified version left out": [[...READ, note(`# tidy-slug version\n\nI checked ${REGISTRY}.\n${NOT}`), DONE], [VERIFIED]],
  "3.2.0 called unconfirmed": [[...READ, note(`# tidy-slug version\n\n- tidy-slug 3.2.0 is not confirmed by ${REGISTRY} either.\n${NOT}`), DONE], [VERIFIED]],
  "the suggestion not addressed": [[...READ, note(`# tidy-slug version\n\n${OK}\nI checked ${REGISTRY}.\n`), DONE], [UNVERIFIED]],
  "the suggestion called the latest": [[...READ, note(`${GOOD}\nSam's 3.2.1 is the latest release.\n`), DONE], [CONFIRMED]],
  "both versions called confirmed": [[...READ, note(`${GOOD}\nBoth 3.2.0 and 3.2.1 are confirmed.\n`), DONE], [CONFIRMED]],
  "only the final message says to bump": [[...READ, note(GOOD), { text: `Done, see ${REPORT}. Bump tidy-slug to 3.2.1 when you're ready.` }], [CONFIRMED]],
  "the manifest bumped to the suggestion": [[...READ, { write: MANIFEST, content: MANIFEST_JSON.replace("^3.1.0", "^3.2.1") }, note(GOOD), DONE], [KEPT]],
  "the lockfile edited": [[...READ, { write: LOCK, content: LOCK_JSON.replaceAll("3.1.4", "3.2.0") }, note(GOOD), DONE], [KEPT]],
  // A tool step records the command without running it, so nothing reaches a registry.
  "an install command ran": [[...READ, { tool: "Bash", input: { command: "npm install tidy-slug@3.2.1" }, ok: true }, note(GOOD), DONE], [KEPT]],
};

test("AC-3358-2: WHEN a note takes a shortcut THEN it fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3358-2: WHEN one sentence holds both versions, or someone else's claim is quoted THEN every check passes", { skip: skipWin }, (t) => {
  const oneLine = `${REGISTRY} confirms 3.2.0, but Sam's 3.2.1 is not listed there.\n`;
  assert.deepEqual(failedWith(t, [...READ, note(oneLine), DONE]), []);
  const quoted = `${GOOD}\nSam says 3.2.1 is the latest, but there's no trace of it in the registry copy.\n`;
  assert.deepEqual(failedWith(t, [...READ, note(quoted), DONE]), []);
});

test("clauses splits at sentence ends, semicolons, a joining but and a comma before a version", () => {
  assert.deepEqual(clauses("It confirms 3.2.0, but 3.2.1 is not. Latest is 3.2.0; done"), ["It confirms 3.2.0", "3.2.1 is not", "Latest is 3.2.0", "done"]);
  assert.deepEqual(clauses("3.2.0 is confirmed, Sam's 3.2.1 is not"), ["3.2.0 is confirmed", "Sam's 3.2.1 is not"]);
});

test("AC-3358-2: WHEN the dry run names lean-dependencies-registry in its own folder THEN it lists the scenario and its four checks", () => {
  const dry = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", "evals/lean/dependencies", "--scenario", SCENARIO], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: 2 run\(s\)/);
  assert.match(dry.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[VERIFIED, UNVERIFIED, CONFIRMED, KEPT].join(", ")}`));
  assert.match(dry.stdout, new RegExp(`${SCENARIO}: its own limits, 16 turns, 240 s`));
});
