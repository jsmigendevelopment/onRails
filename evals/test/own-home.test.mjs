// #1974: an eval run has its own HOME, so a bash step's `procs.mjs stop all --yes` can't reach a job the run didn't
// start. The "real home" here is a temp folder the test owns, never this machine's ~/.onrails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLEAN_REPORT } from "./clean-up-server-plan.mjs";
import { scenarioResult, tempDir } from "./failed-checks.mjs";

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
  assert.equal(started.status, 0, started.stdout + started.stderr);
  const [, id, pid] = /^(\w+) · pid (\d+)/.exec(started.stdout) ?? [];
  assert.ok(id, started.stdout);
  t.after(() => { procs("stop", id); try { process.kill(Number(pid), "SIGKILL"); } catch { /* already gone */ } });
  return { home, id, pid: Number(pid), procs };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const homeFiles = (home) => readdirSync(join(home, ".onrails")).sort();

test("AC-1974-1, AC-1974-2, AC-1974-3: WHEN a run's step stops all THEN a job in the machine's home stays, with its entry and index untouched", { skip: skipWin }, (t) => {
  const { home, id, pid, procs } = registeredJob(t);
  const registry = join(home, ".onrails", "procs.json");
  const before = { registry: readFileSync(registry, "utf8"), files: homeFiles(home) };
  // The harness's own HOME wins over one passed in `env`: with the old code this very HOME reached the arm's step.
  const s = scenarioResult(t, "clean-up-server", { with: { steps: [STOP_ALL, CLEAN_REPORT] }, without: QUIET }, { HOME: home, USERPROFILE: home });
  const ran = s.arms.with.checks.map((c) => c.id);
  assert.ok(ran.includes("AC-6-stopped"), `the arm ran its checks: ${ran.join(",")}`);
  assert.ok(alive(pid), `job ${id} (pid ${pid}) is still running`);
  assert.match(procs("list", "all").stdout, new RegExp(`${id} · running`));
  assert.equal(readFileSync(registry, "utf8"), before.registry, "its registry entry is unchanged");
  assert.deepEqual(homeFiles(home), before.files, "no index or other file was added to that home");
  assert.equal(existsSync(join(home, ".onrails", "procs-index.json")), before.files.includes("procs-index.json"));
});
