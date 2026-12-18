import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { observe } from "../../.agents/skills/ask/scripts/observe-asks.mjs";

const script = fileURLToPath(new URL("../../.agents/skills/ask/scripts/observe-asks.mjs", import.meta.url));
const replay = (rows, flag = "--observe") => spawnSync(process.execPath, [script, flag], {
  encoding: "utf8", env: safeEnv(), input: JSON.stringify(rows),
});

// The 21 open items at the time of the study. Keep only the facts needed to route each one.
const snapshot = [
  { item: "coordinator thread", channel: true },
  { item: "handover thread", channel: true },
  { item: "display limit", answered: true, protectedChange: true },
  { item: "unattended account", identity: true, restartCovered: true },
  { item: "loop account", identity: true },
  { item: "idle measurements", needsMachine: true },
  { item: "smoke test", needsMachine: true },
  { item: "platform checks", needsMachine: true },
  { item: "privileged cleanup", privileged: true },
  { item: "device enrolment", privileged: true },
  { item: "firewall confirmation", privileged: true },
  { item: "approval setup", privileged: true },
  { item: "app registration", crossApp: true },
  { item: "test host", crossApp: true },
  { item: "command guard", protectedChange: true },
  { item: "issue link", protectedChange: true },
  { item: "environment check", protectedChange: true },
  { item: "redaction boundary", protectedChange: true },
  { item: "scan replacement", protectedChange: true },
  { item: "scan coverage", protectedChange: true },
  { item: "scheduled research", held: true },
];

test("AC-2109-3: observing all 21 open items routes each to a next action without creating requests", () => {
  const run = replay(snapshot);
  assert.equal(run.status, 0, run.stderr);
  const rows = JSON.parse(run.stdout);
  assert.deepEqual(rows.map((row) => row.item), snapshot.map((input) => input.item));
  assert.deepEqual(rows.map((row) => row.disposition), [
    "extract", "extract", "verify", "separate", "separate", "route", "route", "route",
    "setup", "setup", "setup", "setup", "integrate", "integrate",
    "recommend", "recommend", "recommend", "recommend", "recommend", "recommend", "hold",
  ]);
  for (const row of rows) {
    assert.ok(row.nextAction.trim(), row.item);
    assert.deepEqual(Object.keys(row).sort(), ["disposition", "item", "nextAction"]);
  }
  assert.match(rows[2].nextAction, /verify.*reply/i);
  assert.match(rows[3].nextAction, /already covered/);
  assert.match(rows[20].nextAction, /until the hold changes/);
});

test("AC-2109-3: a hold wins over a reply and a reply wins over setup work", () => {
  const rows = observe([
    { item: "paused", privileged: true, held: true, answered: true },
    { item: "replied", privileged: true, answered: true },
  ]);
  assert.deepEqual(rows.map((row) => row.disposition), ["hold", "verify"]);
  assert.ok(rows.every((row) => !("request" in row)));
});

test("AC-2109-3: an ambiguous snapshot or a live mode produces no partial plan", () => {
  const valid = { item: "a", identity: true };
  for (const invalid of [
    valid, { item: "b" }, { item: "b", privileged: true, held: "false" },
    { item: "b", privileged: true, needsMachine: true }, { item: "b", channel: true, restartCovered: true },
    { item: "b", disposition: "verify" }, { item: " ", answered: true },
  ]) assert.throws(() => observe([valid, invalid]));
  for (const run of [replay([valid, valid]), replay([valid], "--send")]) {
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
  }
});
