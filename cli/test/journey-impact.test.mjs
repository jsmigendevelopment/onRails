// #3211 slice 1: trace a changed decision to the journeys it affects, from the brain index the merge already saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { logger, put, safeEnv, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";
import { brain } from "../src/brain.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/coordinate/scripts/journey-impact.mjs");
const { planJourneys, uses } = await import(SCRIPT);

const OLD = "- **Decision:** Usage records carry no readings.\n";
const NEW = "- **Decision:** Usage records carry the account's readings. Replaces decision 10-1.\n";
const MAP = "# Map\n\n## Usage records\n\nRun records carry no usage readings (decision 10-1).\n\n## Search\n\nSearch reads the local catalogue.\n";
const contracts = (signature) => JSON.stringify({ contracts: [{ id: "pay", signature, consumers: ["src/pay.ts"] }] });
const PLAN = [
  "# Plan", "", "## Slices", "",
  "| Slice | Role | What a person can do after pass 1 | Journey check |",
  "|---|---|---|---|",
  "| Checkout | core | Pay for an order | Pay with a test card through `src/pay.ts` |",
  "| Settings | core | See their usage | Open usage, as `map:usage-records` says |",
  "| Search | support | Find a product | Search the catalogue, as `map:search` says |",
  "",
].join("\n");
const SHA = { old: "a".repeat(40), older: "b".repeat(40), oldest: "c".repeat(40) };
const FEED = [
  { type: "acceptance", outcomeId: "checkout", sha: SHA.old, ts: "2026-12-01T10:00:00.000Z", runId: "run-3" },
  { type: "acceptance", outcomeId: "settings", sha: SHA.older, ts: "2026-11-01T10:00:00.000Z", runId: "run-2" },
  { type: "acceptance", outcomeId: "search", sha: SHA.oldest, ts: "2026-10-01T10:00:00.000Z", runId: "run-1" },
].map((e) => JSON.stringify(e)).join("\n") + "\n";

/** A repo whose second commit replaces decision 10-1 and changes the pay contract, with its index saved by brain. */
function fixture() {
  const dir = tmp("onrails-journey-");
  git(dir, "init", "-q");
  put(dir, "docs/decisions/10-1.md", OLD);
  put(dir, "docs/cto/map.md", MAP);
  put(dir, "docs/cto/contracts.json", contracts("pay(order) v1"));
  put(dir, "src/pay.ts", "export const pay = () => 1;\n");
  put(dir, "docs/pyramid.md", PLAN);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "before");
  put(dir, "docs/decisions/11-1.md", NEW);
  put(dir, "docs/cto/contracts.json", contracts("pay(order, currency) v2"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "after");
  const out = logger(), err = logger();
  assert.equal(brain(["index", dir, "--rev", "HEAD", "--against", "HEAD~1", "--json"], out, err), 0, err.text());
  const evidence = join(tmp("onrails-journey-board-"), "app.uplink.jsonl");
  writeFileSync(evidence, FEED);
  return { dir, evidence };
}

const run = (args, home = tmp("onrails-journey-home-")) => spawnSync(process.execPath, [SCRIPT, ...args], {
  encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home }),
});

const snapshot = (dir) => {
  const files = {};
  const walk = (at) => {
    for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const p = at ? `${at}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p); else files[p] = readFileSync(join(dir, p), "utf8");
    }
  };
  walk("");
  return files;
};

test("AC-3144-R6-1 (AC-3211-1): WHEN a decision is replaced and an unrelated claim stays current THEN the report lists the affected consumers, the changed decision and the oldest missing journey proof first", () => {
  const { dir, evidence } = fixture();
  const before = snapshot(dir), feedBefore = readFileSync(evidence, "utf8");
  const r = run([dir, "--evidence", evidence, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);

  assert.deepEqual(report.decisions.map((d) => [d.decision, d.replaces, d.status]), [["11-1", "10-1", "replaced"]]);
  assert.deepEqual(report.consumers.map((c) => [c.id, c.because]).sort(), [
    ["file:src/pay.ts", ["contract:pay"]],
    ["map:usage-records", ["decision:10-1"]],
  ], "the custom-code consumer and the claim citing the replaced decision are both stale; the search claim is not");

  assert.deepEqual(report.affected.map((a) => a.id), ["settings", "checkout"], "the oldest missing proof comes first");
  assert.deepEqual(report.unaffected, ["search"], "the unrelated journey is counted, not reported, though its proof is oldest");
  const [settings, checkout] = report.affected;
  assert.deepEqual(settings.via, [{ uses: "map:usage-records", changes: ["decision:11-1"] }], "the indirect consumer traces to the replacing decision");
  assert.deepEqual(checkout.via, [{ uses: "file:src/pay.ts", changes: ["contract:pay"] }], "the custom-code consumer traces to the changed contract");
  assert.equal(settings.proof.ts, "2026-11-01T10:00:00.000Z");
  assert.equal(report.missing_proof, 2);

  const text = run([dir, "--evidence", evidence]);
  assert.equal(text.status, 0, text.stderr);
  const lines = text.stdout.split("\n");
  assert.match(lines[1], /^decision 11-1 replaces 10-1 whole; 10-1 is now replaced/);
  assert.ok(lines.findIndex((l) => l.startsWith("journey settings")) < lines.findIndex((l) => l.startsWith("journey checkout")));
  assert.doesNotMatch(text.stdout, /journey search/);

  assert.deepEqual(snapshot(dir), before, "the index, the plan and every other file stay unchanged");
  assert.equal(readFileSync(evidence, "utf8"), feedBefore, "the board's records stay unchanged");
});

test("AC-3211-1b: WHEN a journey has acceptance proof at the index's revision THEN it sorts after the journeys still missing proof", () => {
  const { dir, evidence } = fixture();
  const head = git(dir, "rev-parse", "HEAD").toString().trim();
  writeFileSync(evidence, readFileSync(evidence, "utf8") + JSON.stringify({ type: "acceptance", outcomeId: "settings", sha: head, ts: "2026-12-02T10:00:00.000Z", runId: "run-4" }) + "\n");
  const report = JSON.parse(run([dir, "--evidence", evidence, "--json"]).stdout);
  assert.deepEqual(report.affected.map((a) => [a.id, a.current]), [["checkout", false], ["settings", true]]);
  assert.equal(report.missing_proof, 1);
});

test("AC-3211-1c: WHEN no brain index is saved THEN the report exits 2 and names the command that makes one", () => {
  const dir = tmp("onrails-journey-none-");
  const r = run([dir]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /npx onrails brain index/);
  assert.equal(run([dir, "--plan"]).status, 1);
});

test("AC-3211-1d: a plan row's cited decisions, topic ids and repo paths are what its journey uses", () => {
  assert.deepEqual(uses("| A | core | x | per decision 12-1, `contract:pay` and `./src/a.ts`, not `npm test` |"), ["contract:pay", "decision:12-1", "file:src/a.ts"]);
  assert.deepEqual(planJourneys(PLAN).map((j) => j.id), ["checkout", "settings", "search"]);
  assert.deepEqual(planJourneys("# Plan\n\nNo table.\n"), []);
});
