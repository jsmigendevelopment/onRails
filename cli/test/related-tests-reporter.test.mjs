// #2026: scripts/related-tests.mjs --run names node's TAP reporter. Node 22 prints TAP only when its output isn't a
// terminal, and Node 24 prints its spec reporter there, so without the name the same run prints different text.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, "scripts/related-tests.mjs");
// A `node --test` started inside a test file skips its files unless NODE_TEST_CONTEXT is unset (related-tests.test.mjs).
const ENV = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined });
const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: ENV });
const passing = (count) => `import { test } from "node:test";\n${Array.from({ length: count }, (_, i) => `test("passes ${i}", () => {});\n`).join("")}`;

test("AC-2026-1: WHEN related-tests.mjs --run runs a test file under Node 22 or Node 24 THEN its output has TAP's # pass <n> line", () => {
  const dir = tmp("onrails-related-reporter-");
  git(dir, "init", "-q", "-b", "main");
  // The cli row preloads ./test/safe-path-preload.mjs from cli, as cli/package.json's `test` does.
  put(dir, "cli/test/safe-path-preload.mjs", "// stands in for the real preload\n");
  put(dir, "misc/base.txt", "base\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "checkout", "-qb", "fix/1-change");
  // Two passing tests in the cli row and one in the evals row, so each row's count is its own.
  put(dir, "cli/test/two.test.mjs", passing(2));
  put(dir, "evals/test/one.test.mjs", passing(1));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "#1 change");
  const ran = spawnSync(process.execPath, [SCRIPT, "--base", "main", "--run"], { cwd: dir, encoding: "utf8", env: ENV });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^# pass 2$/m, `the cli row prints TAP on node ${process.version}`);
  assert.match(ran.stdout, /^# pass 1$/m, `the evals row prints TAP on node ${process.version}`);
});

// Each test passes only when the preload NODE_OPTIONS names has run, so the option reached the child.
const preloaded = (count) =>
  `import { test } from "node:test";\n${Array.from({ length: count }, (_, i) => `test("preloaded ${i}", () => {\n  if (!globalThis.preloaded) throw new Error("the --require in NODE_OPTIONS didn't run");\n});\n`).join("")}`;

test("AC-2026-1: WHEN the caller's NODE_OPTIONS names test reporters THEN --run still prints TAP's # pass <n> line and keeps NODE_OPTIONS' other options", () => {
  const dir = tmp("onrails-related-reporter-options-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "cli/test/safe-path-preload.mjs", "// stands in for the real preload\n");
  put(dir, "misc/base.txt", "base\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "checkout", "-qb", "fix/1-change");
  put(dir, "cli/test/two.test.mjs", preloaded(2));
  put(dir, "evals/test/one.test.mjs", preloaded(1));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "#1 change");
  // Outside the repo, so the change has only the two test files.
  const home = tmp("onrails-related-preload-");
  put(home, "preload.cjs", "globalThis.preloaded = true;\n");
  const preload = join(home, "preload.cjs");
  // Both forms node reads: `--flag=value` and `--flag value`, with the destination each reporter needs.
  const options = `--test-reporter=spec --test-reporter-destination stdout --require ${preload} --test-reporter dot --test-reporter-destination=stdout`;
  const ran = spawnSync(process.execPath, [SCRIPT, "--base", "main", "--run"], { cwd: dir, encoding: "utf8", env: { ...ENV, NODE_OPTIONS: options } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^# pass 2$/m, `the cli row prints TAP on node ${process.version}`);
  assert.match(ran.stdout, /^# pass 1$/m, `the evals row prints TAP on node ${process.version}`);
});
