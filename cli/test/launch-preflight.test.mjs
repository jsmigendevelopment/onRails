// #2367: launch preflight replays the 52 stops of the AU2 window against 56 eligible controls, then shows that two
// identical requests run once and that a changed input or runner is evaluated afresh. The fixtures and how they were
// made: fixtures/launch-preflight/README.md. No network, credentials or model calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawn, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { classify, launchKey, preflight, validate } from "../../.agents/skills/coordinate/scripts/launch-preflight.mjs";

const FIXTURES = join(import.meta.dirname, "fixtures", "launch-preflight");
const SCRIPT = join(import.meta.dirname, "..", "..", ".agents", "skills", "coordinate", "scripts", "launch-preflight.mjs");
const raw = (name) => readFileSync(join(FIXTURES, name), "utf8");
const STOPS = JSON.parse(raw("au2-v1.json"));
const CONTROLS = JSON.parse(raw("controls-v1.json"));
const CATEGORIES = { "threat-list": 20, dependency: 10, runner: 9, availability: 4, ownership: 4, finding: 3, "api-limit": 2 };
const ids = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`);
const sameKeys = (row, keys) => assert.deepEqual(Object.keys(row).sort(), [...keys].sort(), `${row.id ?? "a row"} has other fields`);
// A control or a stop answers within this, or the replay fails: a timeout counts as a failure, never a pass.
const LIMIT = { timeout: 10_000 };
// Synthetic data only: no URL, email or GitHub handle, commit hash, timestamp or home path.
const PRIVATE = /https?:|@|\b[0-9a-f]{40}\b|\d{4}-\d{2}-\d{2}|\/home\/|\/Users\/|~\/|github\.com/i;

/** Throws unless the fixture is whole: every row once, in order, the category totals as frozen, nothing private. */
function checkFixtures() {
  assert.equal(STOPS.version, 1);
  assert.equal(CONTROLS.version, 1);
  assert.deepEqual(STOPS.stops.map((row) => row.id), ids("S", 52), "stops are S01 to S52, once each, in order");
  assert.deepEqual(CONTROLS.controls.map((row) => row.id), ids("C", 56), "controls are C01 to C56, once each, in order");
  const totals = {};
  for (const row of STOPS.stops) {
    sameKeys(row, ["id", "category", "expect", "request"]);
    totals[row.category] = (totals[row.category] ?? 0) + 1;
    validate(row.request);
  }
  assert.deepEqual(totals, CATEGORIES, "category totals changed: a new fixture needs a new version");
  for (const row of CONTROLS.controls) {
    sameKeys(row, ["id", "repairs", "request"]);
    validate(row.request);
  }
  const kinds = CONTROLS.controls.map((row) => row.request.kind);
  assert.deepEqual([kinds.filter((k) => k === "issue").length, kinds.filter((k) => k === "fix").length], [47, 9]);
  for (const name of ["au2-v1.json", "controls-v1.json"]) assert.doesNotMatch(raw(name), PRIVATE, `${name} holds something private`);
}

const digest = () => createHash("sha256").update(raw("au2-v1.json")).update(raw("controls-v1.json")).digest("hex").slice(0, 16);

test("AC-2367-1: replay meets the 26/52 target with zero false blocks", LIMIT, (t) => {
  checkFixtures();
  // Each case starts from an empty store and gets only its request: never its ID, category or expected reason.
  const caught = [], missed = [], falseBlocks = [];
  for (const row of STOPS.stops) {
    const { decision, reasons } = preflight(structuredClone(row.request), { store: tmp("onrails-launch-") });
    // A catch is a refusal for the expected reason and that reason alone; anything else is a miss.
    const hit = decision === "refuse" && reasons.length === 1 && reasons[0].code === row.expect;
    (hit ? caught : missed).push(row.id);
  }
  for (const row of CONTROLS.controls) {
    const { decision } = preflight(structuredClone(row.request), { store: tmp("onrails-launch-") });
    assert.ok(["launch", "refuse"].includes(decision), `${row.id}: an indeterminate answer fails`);
    if (decision !== "launch") falseBlocks.push(row.id);
  }
  t.diagnostic(`fixtures ${digest()} · ${JSON.stringify(CATEGORIES)}`);
  t.diagnostic(`caught ${caught.length}/52 · missed ${missed.join(" ")} · false blocks ${falseBlocks.length}/56`);
  assert.equal(caught.length + missed.length, 52);
  assert.ok(caught.length >= 26, `caught only ${caught.length} of 52`);
  assert.deepEqual(falseBlocks, []);
});

test("#2367: the fixture check refuses a missing row, a changed total, an unknown field and a private value", () => {
  const { stops } = STOPS;
  const broken = [
    () => { STOPS.stops = stops.slice(1); },
    () => { STOPS.stops = [{ ...stops[0], category: "runner" }, ...stops.slice(1)]; },
    () => { STOPS.stops = [{ ...stops[0], request: { ...stops[0].request, note: "x" } }, ...stops.slice(1)]; },
    () => { STOPS.stops = [{ ...stops[0], expect: "x", hint: "S01" }, ...stops.slice(1)]; },
  ];
  try {
    for (const breakIt of broken) {
      breakIt();
      assert.throws(checkFixtures);
      STOPS.stops = stops;
    }
  } finally {
    STOPS.stops = stops;
  }
  assert.doesNotThrow(checkFixtures);
  for (const seeded of ["owner@example.invalid", "https://example.invalid/x", "a".repeat(40), "2026-12-17", "/home/someone/log"]) {
    assert.match(JSON.stringify({ project: seeded }), PRIVATE, `the privacy scan misses ${seeded}`);
  }
});

test("#2367: an unknown fact never refuses, and a merge-only dependency never blocks the start", () => {
  const control = structuredClone(CONTROLS.controls[52].request);
  assert.equal(classify({ ...control, lane: "unknown" }).decision, "launch");
  assert.equal(classify({ ...control, prerequisites: [{ item: 9, effect: "unknown", state: "open" }] }).decision, "launch");
  assert.equal(classify({ ...control, prerequisites: [{ item: 9, effect: "blocks-merge", state: "open" }] }).decision, "launch");
  assert.equal(classify({ ...control, prerequisites: [{ item: 9, effect: "blocks-start", state: "open" }] }).decision, "refuse");
});

test("#2367: two identical requests run once and share one receipt", async (t) => {
  const store = tmp("onrails-launch-"), request = structuredClone(CONTROLS.controls[0].request);
  const first = preflight(request, { store }), second = preflight(structuredClone(request), { store });
  assert.deepEqual([first.decision, second.decision], ["launch", "duplicate"]);
  assert.deepEqual(second.receipt, first.receipt);
  // Twenty processes at once with one request: exactly one may start the worker.
  const dir = tmp("onrails-launch-"), file = join(dir, "request.json"), shared = join(dir, "store");
  writeFileSync(file, JSON.stringify(request));
  const codes = await Promise.all(Array.from({ length: 20 }, () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, file, "--store", shared], { env: safeEnv(), stdio: "ignore" });
    child.on("error", reject);
    child.on("close", resolve);
  })));
  t.diagnostic(`20 concurrent identical requests: ${codes.filter((c) => c === 0).length} launched, ${codes.filter((c) => c === 3).length} duplicates`);
  assert.deepEqual(codes.sort(), [0, ...Array(19).fill(3)]);
});

test("#2367: a changed input or runner is a fresh evaluation", (t) => {
  const store = tmp("onrails-launch-"), request = structuredClone(CONTROLS.controls[0].request);
  assert.equal(preflight(request, { store }).decision, "launch");
  const changes = {
    revision: { ...request, revision: "r9" },
    generation: { ...request, generation: request.generation + 1 },
    lane: { ...request, lane: "normal" },
    runner: { ...request, runner: { ...request.runner, capabilities: [...request.runner.capabilities, "os:windows"] } },
    "runner id": { ...request, runner: { ...request.runner, id: "runner-b" } },
  };
  for (const [what, changed] of Object.entries(changes)) {
    assert.notEqual(launchKey(changed), launchKey(request), what);
    assert.equal(preflight(changed, { store }).decision, "launch", `a changed ${what} launches again`);
    assert.equal(preflight(changed, { store }).decision, "duplicate", `the changed ${what} then runs once`);
  }
  // Capability order is not a change.
  const reordered = { ...request, runner: { ...request.runner, capabilities: [...request.runner.capabilities].reverse() } };
  assert.equal(launchKey(reordered), launchKey(request));
  t.diagnostic(`invalidated on ${Object.keys(changes).join(", ")}`);
});

test("#2367: the command line exits 0, 1, 3 or 2 and refuses unknown fields", () => {
  const dir = tmp("onrails-launch-"), store = join(dir, "store");
  const write = (name, value) => {
    writeFileSync(join(dir, name), JSON.stringify(value));
    return join(dir, name);
  };
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env: safeEnv(), encoding: "utf8" });
  const good = write("good.json", CONTROLS.controls[0].request);
  const launched = run(good, "--store", store);
  assert.equal(launched.status, 0, launched.stderr);
  assert.equal(JSON.parse(launched.stdout).decision, "launch");
  assert.equal(run(good, "--store", store).status, 3);
  const refused = run(write("stop.json", STOPS.stops[0].request), "--store", store);
  assert.equal(refused.status, 1);
  assert.equal(JSON.parse(refused.stdout).reasons[0].code, "threat-list-missing");
  const extra = run(write("extra.json", { ...STOPS.stops[0].request, expect: "threat-list-missing" }), "--store", store);
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /unknown field "expect"/);
  assert.equal(run().status, 2);
  assert.equal(run(good, "--other", store).status, 2);
});
