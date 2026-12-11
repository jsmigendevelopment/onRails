// #1737: red-on-main-edges.test.mjs holds wall-time limits, so #1617's rule puts it in the timing suite, alone. A fake
// gate step records which files each suite gets; nothing runs. Built like gate-tests-order.test.mjs.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runTests } from "../../.agents/skills/coordinate/scripts/gate-tests.mjs";
import { tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const FILE = "./test/red-on-main-edges.test.mjs";

/** The files the gate's plan gives each suite on the kit itself, from a fake step that passes every suite. */
async function planned() {
  const files = {};
  const step = async (name, _file, args, _folder, onLine) => {
    files[name] = args.filter((a) => a.startsWith("./") && a.endsWith(".test.mjs"));
    const destination = args.find((a) => a.startsWith("--test-reporter-destination=")).split("=")[1];
    if (destination !== "stderr") writeFileSync(destination, "");
    onLine(JSON.stringify({ counts: { tests: 1, passed: 1, failed: 0, cancelled: 0, skipped: 0, todo: 0 } }));
    return { code: 0, problem: "" };
  };
  await runTests(REPO, step, new Map(), () => {}, { now: () => 0, folder: tmp("onrails-gate-list-") });
  return files;
}

test("AC-1737-1: WHEN the gate plans its suites on a tree that holds cli/test/red-on-main-edges.test.mjs THEN the file is in CLI timing tests and not in CLI tests", async () => {
  const files = await planned();
  assert.ok(files["CLI timing tests"].includes(FILE), `${FILE} runs in the CLI timing suite`);
  assert.ok(!files["CLI tests"].includes(FILE), `${FILE} does not run in the CLI suite`);
});

test("AC-1737-2: WHEN red-on-main-edges.test.mjs is compared with main's THEN it is unchanged: no limit or wait changed", () => {
  const text = readFileSync(new URL("./red-on-main-edges.test.mjs", import.meta.url), "utf8");
  // The three waits as main e79da465 has them; moving the file between suites changes none of them.
  for (const wait of [
    'assert.ok(await until(() => existsSync(probe), 10_000), "the slow test started");',
    "const result = await Promise.race([closed, sleep(5000).then(() => null)]);",
    'assert.ok(await until(() => !alive(testPid), 2000), "the slow test was killed too");',
  ]) assert.ok(text.includes(wait), `the file still holds: ${wait}`);
});
