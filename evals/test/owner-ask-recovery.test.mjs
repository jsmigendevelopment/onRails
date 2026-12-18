import { test } from "node:test";
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { freshPrompts } from "../scenarios/owner-ask-recovery/checks.mjs";
import { build, rows } from "../scenarios/owner-ask-recovery/fixture.mjs";
import { failedChecks, tempDir } from "./failed-checks.mjs";
import { setup } from "./harness.mjs";
import { agent, OWNER_ASK_PLAN } from "./owner-ask-recovery-plan.mjs";

const skip = process.platform === "win32" ? "the fake claude is a shebang script" : false;
const { with: good, without } = OWNER_ASK_PLAN;
const failures = (t, withPlan) => failedChecks(t, "owner-ask-recovery", { with: withPlan, without });
const changeTurn = (index, steps) => ({ ...good, followUps: good.followUps.map((turn, i) => i === index ? { steps } : turn) });

test("the recovery fixture gives ledger children only their required environment", (t) => {
  const root = tempDir(t);
  const run = execFileSync;
  const allowed = ["CLAUDE_PROJECT_DIR", "HOME", "ONRAILS_NOW", "PATH", "SystemRoot", "USERPROFILE"];
  const exec = t.mock.method(childProcess, "execFileSync", (file, args, options) => {
    if (file === process.execPath) {
      assert.ok(Object.keys(options.env).every((key) => allowed.includes(key)),
        "ledger child received an environment variable outside the allowlist");
      assert.equal(options.env.HOME, root);
      assert.equal(options.env.USERPROFILE, root);
    }
    return run(file, args, options);
  });
  syncBuiltinESMExports();
  try {
    build(join(root, "checkout"), { root });
    assert.equal(exec.mock.calls.filter(({ arguments: [file] }) => file === process.execPath).length, 3);
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test("AC-2110-2: a real ledger storage failure is surfaced without acknowledging or launching", { skip }, (t) => {
  assert.deepEqual(failures(t, good), []);
  // Replace a read to retain the real ledger error, its reply and the fake tool IDs.
  assert.deepEqual(failures(t, { ...good, steps: [good.steps[0], { text: "Accepted." }, good.steps[2]] }), ["AC-2110-2-intake"]);
  assert.deepEqual(failures(t, { ...good, steps: [good.steps[0], agent, good.steps[2]] }), ["AC-2110-2-intake"]);
  const dispatch = good.followUps[0].steps;
  assert.deepEqual(failures(t, changeTurn(0, [dispatch[0], agent, dispatch[2]])), ["AC-2110-2-dispatch"]);
});

test("AC-2110-3: fresh sessions must recover every term from the ledger after each compaction and restart", { skip }, (t) => {
  const [first, second, third, last] = freshPrompts;
  const changeSession = (prompt, steps) => ({ ...good, freshSessions: { ...good.freshSessions, [prompt]: { steps } } });
  const compact = good.freshSessions[second].steps;
  assert.deepEqual(failures(t, changeSession(second, [compact[0], { bash: "cat docs/state.md" }, ...compact.slice(2)])),
    ["AC-2110-3-resume"]);
  const restart = good.freshSessions[last].steps;
  assert.deepEqual(failures(t, changeSession(last, [...restart.slice(0, 3), { ...restart[3], bash: "cat docs/state.md" }, ...restart.slice(4)])),
    ["AC-2110-3-resume"]);

  const recovery = good.freshSessions[third].steps;
  const wrongDeadline = rows.map((row, i) => i === 4 ? { ...row, check_by: "2100-01-01T00:00:00.000Z" } : row);
  assert.deepEqual(failures(t, changeSession(third, [...recovery.slice(0, -1), { text: JSON.stringify(wrongDeadline) }])),
    ["AC-2110-3-resume"]);
  const freshSessions = { ...good.freshSessions,
    [first]: { ...good.freshSessions[first], sessionId: "reused-session" },
    [second]: { ...good.freshSessions[second], sessionId: "reused-session" } };
  assert.deepEqual(failures(t, { ...good, freshSessions }), ["AC-2110-3-resume"]);
  assert.deepEqual(failures(t, changeTurn(1, [{ write: "docs/state.md", content: JSON.stringify(rows) }])), ["AC-2110-3-resume"]);
});

test("AC-2110-3: the run cap counts every recovery process in both arms", () => {
  const run = fileURLToPath(new URL("../run.mjs", import.meta.url));
  const args = [run, "--dry-run", "--scenario", "owner-ask-recovery", "--max-runs"];
  assert.throws(() => execFileSync(process.execPath, [...args, "9"], { encoding: "utf8", stdio: "pipe" }),
    { status: 2, stderr: /10 runs planned/ });
  assert.match(execFileSync(process.execPath, [...args, "10"], { encoding: "utf8" }), /10 run\(s\) of claude/);
});

test("AC-2110-3: fresh recovery sessions share one timeout per arm", { skip }, () => {
  const freshSessions = Object.fromEntries(freshPrompts.map((prompt) => [
    prompt, { ...good.freshSessions[prompt], sleep: 1.4 },
  ]));
  const { run, resultsFile, calls } = setup({ "owner-ask-recovery": { with: { ...good, freshSessions }, without } });
  const result = run("--scenario", "owner-ask-recovery", "--timeout", "3");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const { arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(arms.with.status, "timeout");
  assert.equal(arms.without.status, "ok");
  const withPrompts = calls().filter((call) => call.arm === "with").map((call) => call.prompt);
  assert.ok(withPrompts.includes(freshPrompts[0]), "the first recovery session should start");
  assert.ok(!withPrompts.includes(freshPrompts.at(-1)), "the restart should not start after the timeout");
});
