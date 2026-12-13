// #2029: scripts/related-tests.mjs --run names node's TAP reporter. Node 22 prints TAP only when its output isn't a
// terminal, and Node 24 prints its spec reporter there, so without the name the same run prints different text. A
// reporter in the caller's NODE_OPTIONS is dropped from the children's copy, in every spelling node reads, as node would
// stop on the extra reporter; every other option reaches the children as written.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, "scripts/related-tests.mjs");
// A `node --test` started inside a test file skips its files unless NODE_TEST_CONTEXT is unset (related-tests.test.mjs).
const ENV = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined });
const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: ENV });
const passing = (count) => `import { test } from "node:test";\n${Array.from({ length: count }, (_, i) => `test("passes ${i}", () => {});\n`).join("")}`;

/** A repo whose branch adds `cli/test/two.test.mjs` and `evals/test/one.test.mjs`, from `tests(count)`. Returns its folder. */
function repo(tests) {
  const dir = tmp("onrails-related-reporter-");
  git(dir, "init", "-q", "-b", "main");
  // The cli row preloads ./test/safe-path-preload.mjs from cli, as cli/package.json's `test` does.
  put(dir, "cli/test/safe-path-preload.mjs", "// stands in for the real preload\n");
  put(dir, "misc/base.txt", "base\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "checkout", "-qb", "fix/1-change");
  // Two tests in the cli row and one in the evals row, so each row's count is its own.
  put(dir, "cli/test/two.test.mjs", tests(2));
  put(dir, "evals/test/one.test.mjs", tests(1));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "#1 change");
  return dir;
}

/** `related-tests.mjs --base main --run` in `dir`, with `options` as the caller's NODE_OPTIONS when given. */
const run = (dir, options) => spawnSync(process.execPath, [SCRIPT, "--base", "main", "--run"], { cwd: dir, encoding: "utf8", env: { ...ENV, NODE_OPTIONS: options } });

/** Asserts `ran` exited 0 and printed TAP's count for both rows. */
function assertTap(ran, label) {
  assert.equal(ran.status, 0, `${label}: ${ran.stderr}${ran.stdout}`);
  assert.match(ran.stdout, /^# pass 2$/m, `${label}: the cli row prints TAP on node ${process.version}`);
  assert.match(ran.stdout, /^# pass 1$/m, `${label}: the evals row prints TAP on node ${process.version}`);
}

test("AC-2029-1: WHEN related-tests.mjs --run runs a test file under Node 22 or Node 24 THEN its output has TAP's # pass <n> line for each runner row", () => {
  assertTap(run(repo(passing)), "no node options");
});

test("AC-2029-2: WHEN the caller's NODE_OPTIONS names a test reporter or destination in any form node reads THEN --run exits 0 with the tests run and TAP printed", () => {
  const dir = repo(passing);
  const forms = [
    "--test-reporter=spec",
    "--test-reporter spec",
    "--test_reporter=spec",
    '"--test-reporter=spec"',
    '--test-reporter="spec"',
    "--test-reporter-destination stdout",
    "--test-reporter-destination=stdout",
  ];
  for (const form of forms) assertTap(run(dir, form), form);
});

test('AC-2029-3: WHEN the caller\'s NODE_OPTIONS holds other options, including --require "<path with two spaces in a row>" THEN the --run children get each of them unchanged and in order', () => {
  const home = tmp("onrails-related-preload-");
  put(home, "two  spaces/preload.cjs", "globalThis.preloaded = true;\n");
  const kept = ["--no-warnings", `--require "${join(home, "two  spaces/preload.cjs")}"`, "--stack-trace-limit=20"];
  // Each test passes only when the preload ran and the child's NODE_OPTIONS is the kept options, in order.
  const seeing = (count) =>
    `import assert from "node:assert/strict";\nimport { test } from "node:test";\n${Array.from(
      { length: count },
      (_, i) => `test("keeps ${i}", () => {\n  assert.ok(globalThis.preloaded, "the --require in NODE_OPTIONS ran");\n  assert.equal(process.env.NODE_OPTIONS, ${JSON.stringify(kept.join(" "))});\n});\n`,
    ).join("")}`;
  // Reporters in plain spellings between them, so only the kept options' own text is under test here (AC-2029-2 has the rest).
  const options = `${kept[0]}  --test-reporter=spec ${kept[1]} --test-reporter-destination stdout ${kept[2]} --test-reporter dot --test-reporter-destination=stdout`;
  assertTap(run(repo(seeing), options), options);
});

test("AC-2029-5: WHEN the existing related-tests tests run THEN they pass unedited", () => {
  const cli = join(ROOT, "cli");
  const ran = spawnSync(process.execPath, ["--require", "./test/safe-path-preload.mjs", "--test", "--test-reporter=tap", "test/related-tests.test.mjs"], { cwd: cli, encoding: "utf8", env: ENV });
  assert.equal(ran.status, 0, ran.stdout);
  assert.match(ran.stdout, /^# fail 0$/m);
});
