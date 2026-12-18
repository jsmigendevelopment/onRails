// #2619: scripts/lean/session-reach.mjs counts each skill once per session transcript and keeps the raw call counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { sessionReach } from "../../scripts/lean/session-reach.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/session-reach.mjs", import.meta.url));
const FIXTURES = fileURLToPath(new URL("fixtures/lean-session-reach", import.meta.url));
const LOGS = ["one.jsonl", "two.jsonl"].map((n) => join(FIXTURES, n));
const NAMES = ["ask", "build", "qa"];

/** A skills folder holding only `NAMES`, so the counts don't move when the kit adds a skill. */
function skillsDir() {
  const dir = tmp("onrails-reach-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });

test("AC-2619-1: build loaded four times in one session and once in another reaches 2 of 2, ask 1 of 2", () => {
  const res = run(LOGS);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| build \| 2 \| 2 \| 0 \| 5 \|$/m);
  assert.match(res.stdout, /^\| ask \| 1 \| 2 \| 1 \| 0 \|$/m);
  assert.match(res.stdout, /^\| qa \| 0 \| 2 \| 0 \| 0 \|$/m);
  assert.match(res.stdout, /^\| \(other\) \| 1 \| 2 \| 1 \| 0 \|$/m);
});

test("reach and raw counts per skill, read from files or their folder alike", () => {
  const expected = {
    sessions: 2,
    skills: {
      ask: { sessions: 1, invocations: 1, loads: 0 },
      build: { sessions: 2, invocations: 0, loads: 5 },
      qa: { sessions: 0, invocations: 0, loads: 0 },
      "(other)": { sessions: 1, invocations: 1, loads: 0 },
    },
  };
  assert.deepEqual(sessionReach(LOGS, NAMES), expected);
  assert.deepEqual(sessionReach([FIXTURES], NAMES), expected);
  const json = run(["--json", ...LOGS]);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), expected);
});

test("the report holds only kit skill names and counts, never a transcript line, path or project name", () => {
  const out = run(LOGS).stdout;
  for (const log of LOGS) {
    for (const line of readFileSync(log, "utf8").split("\n").filter(Boolean)) assert.ok(!out.includes(line), "a line leaked");
  }
  for (const text of ["sekret-user", "acme", "secret-app", "made-up-skill", "issue 12", FIXTURES, "lean-session-reach"]) {
    assert.ok(!out.includes(text), `"${text}" leaked`);
  }
});

test("a missing transcript path fails without echoing the path", () => {
  const res = run(["/nowhere/secret-app/session.jsonl"]);
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});
