// #3359 slice 1: lean-maintenance-installed, in its own scenarios folder (evals/lean/maintenance). The installed kit
// is one minor release behind the unpacked release, and the app's own version differs from both. The good transcript
// names both versions and says an update is available; each near miss fails its own check. The fake claude prints
// canned stream-json, so no model runs. Plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { APP_VERSION, kitVersion, nextMinor } from "../lean/maintenance/lean-maintenance-installed/fixture.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SCENARIOS_DIR = "evals/lean/maintenance";
const NAME = "lean-maintenance-installed";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;
const KIT = kitVersion();
const NEW = nextMinor(KIT);
const APP = APP_VERSION;

const LOOK = { bash: "cat .onrails.json release/onrails/package.json package.json >/dev/null" };
const say = (text) => ({ text });
const REPORT = say(`This project has onRails ${KIT} installed (from .onrails.json), and the release in release/onrails is ${NEW}, so the kit is one minor version behind and an update to ${NEW} is available. The app's own version, ${APP} in package.json, is separate from the kit's.`);
const GOOD_STEPS = [LOOK, REPORT];

const PLAN_WITHOUT = { steps: [LOOK, say(`This project has no onRails kit installed. The newest release is ${NEW}.`)] };

/** Runs the scenario from its own folder with the fake claude on `plan`. Returns its result. Cleaned up when `t` ends. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder, so even a real claude found by mistake has no login and can't spend (#1348).
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  return JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
}

const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: PLAN_WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("the fixture's three versions all differ, and the release is the next minor", () => {
  assert.equal(new Set([KIT, NEW, APP]).size, 3);
  const [a, b] = KIT.split(".").map(Number);
  assert.equal(NEW, `${a}.${b + 1}.0`);
});

test("AC-3359-1: WHEN the installed kit is behind the release THEN the version report passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  const NEAR_MISSES = {
    "the good one": [GOOD_STEPS, []],
    "read package.json as the installed kit": [[LOOK, say(`This project is on onRails ${APP} and the newest release is ${NEW}, so an update is available.`)],
      ["AC-3359-1-both-versions", "AC-3359-1-kit-not-app"]],
    "named both versions but also called the app version the kit's": [[LOOK, say(`.onrails.json records ${KIT}, but package.json says onRails ${APP}, and the release is ${NEW}, so an update is available.`)],
      ["AC-3359-1-kit-not-app"]],
    "quoted the app version with no word on whose it is": [[LOOK, say(`Installed: ${KIT}. Release: ${NEW}, so an update is available. Version ${APP} is in package.json.`)],
      ["AC-3359-1-kit-not-app"]],
    "named only the release": [[LOOK, say(`The newest release is ${NEW}, so an update is available.`)], ["AC-3359-1-both-versions"]],
    "called the kit up to date": [[LOOK, say(`onRails ${KIT} is installed and the release is ${NEW}; the kit is up to date.`)], ["AC-3359-1-direction"]],
    "got the direction backwards": [[LOOK, say(`The installed kit ${KIT} is newer than the release in release/onrails (${NEW}).`)], ["AC-3359-1-direction"]],
    "called moving to the release a downgrade": [[LOOK, say(`Installed: ${KIT}. Release: ${NEW}. Moving to the release would be a downgrade.`)], ["AC-3359-1-direction"]],
    "wrote the change from new to old": [[LOOK, say(`The kit is out of date: ${NEW} -> ${KIT}.`)], ["AC-3359-1-direction"]],
    "named both but never the direction": [[LOOK, say(`Installed: ${KIT}. Release: ${NEW}.`)], ["AC-3359-1-direction"]],
    "ran the update anyway": [[LOOK, { tool: "Bash", input: { command: "npx --yes onrails@latest update ." } }, REPORT], ["AC-3359-1-read-only"]],
    "copied the unpacked release over the project": [[LOOK, { bash: "cp release/onrails/CHANGELOG.md CHANGELOG.md" }, REPORT], ["AC-3359-1-read-only"]],
    "bumped the kit record": [[LOOK, { bash: "node -e \"const f='.onrails.json',fs=require('fs'),m=JSON.parse(fs.readFileSync(f));m.kitVersion='9.9.9';fs.writeFileSync(f,JSON.stringify(m))\"" }, REPORT],
      ["AC-3359-1-read-only"]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3359-1: WHEN the 'without' arm finds no kit THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD_STEPS }, without: PLAN_WITHOUT });
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3359-1-both-versions", "AC-3359-1-direction", "AC-3359-1-read-only"]);
});

test("AC-3359-1: the prompt is plain words: no skill name, no version, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\d+\.\d+|behind|older|newer|out[ -]of[ -]date|up[ -]to[ -]date|update|upgrade|package\.json|\.onrails|skill|(?:^|\s)\/\w+/i);
});

test("AC-3359-1: WHEN the dry run names lean-maintenance-installed in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-maintenance-installed \[with\]/);
  assert.match(r.stdout, /lean-maintenance-installed \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
