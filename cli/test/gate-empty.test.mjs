// Exercise Node's reporter too. An empty test file produces a synthetic pass even though no test ran.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { runTests } from "../../.agents/skills/coordinate/scripts/gate-tests.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const PASS = 'import { test } from "node:test"; test("real", () => {});';
const SKIP = 'import { test } from "node:test"; test.skip("omitted", () => {});';

async function check(body, timing = false) {
  const root = tmp("onrails-gate-empty-");
  put(root, "cli/test/safe-path-preload.mjs", "");
  put(root, "cli/test/basic.test.mjs", PASS);
  put(root, "evals/test/eval.test.mjs", timing ? PASS : body);
  if (timing) put(root, "cli/test/kit-gate.test.mjs", body);
  let attempt = 0;
  const step = async (name, file, args, folder, line) => {
    const retry = name === "CLI timing tests" && attempt++ > 0;
    if (retry) put(root, "cli/test/kit-gate.test.mjs", body.replace("test(", "test.skip("));
    const result = spawnSync(process.execPath, args, {
      cwd: join(root, folder), encoding: "utf8",
      env: safeEnv({ NODE_TEST_CONTEXT: undefined }),
    });
    assert.equal(result.status, timing && name === "CLI timing tests" && !retry ? 1 : 0, result.stderr);
    result.stdout.trim().split("\n").forEach(line);
    return { problem: result.status ? "exit 1" : "" };
  };
  return runTests(root, step, new Map(), () => {}, { folder: root });
}

test("AC-2330-3: WHEN a suite is empty or skipped THEN passing tests in a different suite cannot hide it", async () => {
  for (const body of ["", SKIP, SKIP.replace(".skip", ".todo")]) {
    assert.deepEqual(await check(body), ["evals ran no tests"], body);
  }
  assert.deepEqual(await check(SKIP + '\ntest("also runs", () => {});'), []);
});

test("AC-2330-3: WHEN a timing file skips everything on retry THEN the original failure stays", async () => {
  const body = 'import { test } from "node:test"; test("slow", () => { throw Error("slow"); });';
  assert.deepEqual(await check(body, true), ["cli/test/kit-gate.test.mjs > slow"]);
});
