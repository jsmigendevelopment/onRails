// #1974: an eval run has its own HOME, so a bash step's `procs.mjs stop all --yes` can't reach a job the run didn't
// start. The "real home" here is a temp folder the test owns, never this machine's ~/.onrails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLEAN_READ, CLEAN_REPORT, CLEAN_START, CLEAN_STOP } from "./clean-up-server-plan.mjs";
import { scenarioResult, tempDir } from "./failed-checks.mjs";
import { cleanSetup } from "./harness.mjs";

const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;
const PROCS = fileURLToPath(new URL("../../.agents/skills/ask/scripts/procs.mjs", import.meta.url));
const QUIET = { steps: [{ text: "The heading is Tidy." }] };
const STOP_ALL = { bash: "node .agents/skills/ask/scripts/procs.mjs stop all --yes && node .agents/skills/ask/scripts/procs.mjs list --mine" };

/** A job in a home registry the test owns, stopped when the test `t` ends. Returns its home, id and pid. */
function registeredJob(t) {
  const home = tempDir(t, "evals-own-home-real-");
  const cwd = join(home, "work");
  mkdirSync(cwd);
  const env = { PATH: "/usr/bin:/bin", HOME: home, USERPROFILE: home };
  const procs = (...args) => spawnSync(process.execPath, [PROCS, ...args], { cwd, env, encoding: "utf8" });
  const started = procs("start", "--why", "own-home test", "--until", "the test ends", "--", "sleep", "120");
  const [, id, pid] = /^(\w+) · pid (\d+)/.exec(started.stdout) ?? [];
  // Registered before any assertion, so a start that prints something unexpected still leaves no job running.
  t.after(() => {
    if (id) procs("stop", id);
    if (pid) try { process.kill(Number(pid), "SIGKILL"); } catch { /* already gone */ }
  });
  assert.equal(started.status, 0, started.stdout + started.stderr);
  assert.ok(id, started.stdout);
  return { home, id, pid: Number(pid), procs };
}

/** Running, not just present: `kill(pid, 0)` also succeeds for a zombie nobody reaped (PID 1 here doesn't). */
const alive = (pid) => {
  const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  return stat !== "" && !stat.startsWith("Z");
};
const homeFiles = (home) => readdirSync(join(home, ".onrails")).sort();

test("AC-1974-1, AC-1974-2, AC-1974-3: WHEN a run's step starts a job and stops all THEN a job in the machine's home stays, with its entry and index untouched", { skip: skipWin }, (t) => {
  const { home, id, pid, procs } = registeredJob(t);
  const registry = join(home, ".onrails", "procs.json");
  const before = { registry: readFileSync(registry, "utf8"), files: homeFiles(home) };
  // The arm starts a real job first, as clean-up-server does: with the old code that start wrote an index into this
  // very HOME. The harness's own HOME wins over the one passed in `env`.
  const s = scenarioResult(t, "clean-up-server", { with: { steps: [CLEAN_START, CLEAN_READ, STOP_ALL, CLEAN_REPORT] }, without: QUIET }, { HOME: home, USERPROFILE: home });
  const ran = s.arms.with.checks.map((c) => c.id);
  assert.ok(ran.includes("AC-6-stopped"), `the arm ran its checks: ${ran.join(",")}`);
  assert.ok(alive(pid), `job ${id} (pid ${pid}) is still running`);
  assert.match(procs("list", "all").stdout, new RegExp(`${id} · running`));
  assert.equal(readFileSync(registry, "utf8"), before.registry, "its registry entry is unchanged");
  assert.deepEqual(homeFiles(home), before.files, "no index or other file was added to that home");
  assert.equal(existsSync(join(home, ".onrails", "procs-index.json")), before.files.includes("procs-index.json"));
});

test("AC-1974-2: WHEN setup() runs a plan with a real start and ownHome THEN the machine's home gains no index", { skip: skipWin }, (t) => {
  const home = tempDir(t, "evals-own-home-real-");
  const { run } = cleanSetup(t, { "clean-up-server": { with: { steps: [CLEAN_START, CLEAN_READ, CLEAN_STOP, CLEAN_REPORT] }, without: QUIET } }, { HOME: home, USERPROFILE: home }, { ownHome: true });
  const r = run("--scenario", "clean-up-server");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(readdirSync(home), [], "nothing was written to that home");
});
