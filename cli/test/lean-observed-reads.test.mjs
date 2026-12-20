// #3092 slice 1: scripts/lean/observed-reads.mjs counts verified issue-read coverage for builder runs only, through
// worker-reads.mjs's runReads, and keeps runs with missing evidence out of the measured denominator.
// Synthetic samples only: every repo, issue number and command here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { observeReads } from "../../scripts/lean/observed-reads.mjs";
import { runReads } from "../../scripts/lean/worker-reads.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/observed-reads.mjs", import.meta.url));
const WORKER_READS = fileURLToPath(new URL("../../scripts/lean/worker-reads.mjs", import.meta.url));
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

const LOGS = {
  "verified.jsonl": bash("node .agents/skills/ask/scripts/trust.mjs --issue 41"),
  "direct.jsonl": bash("gh api repos/acme/demo-app/issues/41 --jq .body"),
  "none.jsonl": bash("gh api -X POST repos/acme/demo-app/issues/41/labels -f 'labels[]=status:in-progress'"),
  "reviewer.jsonl": [bash("node .agents/skills/ask/scripts/trust.mjs --issue 41"), bash("gh issue view 41 -R acme/demo-app")].join("\n"),
};

// Three builders (one verified lookup, one direct lookup, one with no lookup) and one reviewer run.
const EXAMPLE = {
  runs: [
    { role: "builder", log: "logs/verified.jsonl" },
    { role: "builder", log: "logs/direct.jsonl" },
    { role: "builder", log: "logs/none.jsonl" },
    { role: "reviewer", log: "logs/reviewer.jsonl" },
  ],
};

function dir() {
  const root = tmp("onrails-observed-reads-");
  mkdirSync(join(root, "logs"));
  for (const [name, text] of Object.entries(LOGS)) writeFileSync(join(root, "logs", name), `${text}\n`);
  return root;
}

function run(input, ...flags) {
  const root = dir();
  const file = join(root, "input.json");
  writeFileSync(file, JSON.stringify(input));
  return { root, cli: spawnSync(process.execPath, [SCRIPT, ...flags, file], { encoding: "utf8" }) };
}

test("AC-1913221-1: one verified builder run of two with lookups and one without; the reviewer run is excluded", () => {
  const root = dir();
  const result = observeReads(EXAMPLE, root);
  assert.deepEqual(result.counts, {
    runs: 4, builder: 3, excluded: 1, unavailable: 0, verified: 1, unverified: 1, noLookup: 1, withLookups: 2,
  });
  assert.deepEqual(result.coverage, { available: true, verified: 1, of: 2 });
  assert.deepEqual(result.runs, { excluded: [3], unavailable: [], verified: [0], unverified: [1], noLookup: [2] });
  // The lookup totals are runReads' own over the builder logs only: the reviewer's two lookups are not in them.
  assert.deepEqual(result.lookups, { lookups: 2, verified: 1, unverified: 1 });
  assert.deepEqual(runReads(LOGS["reviewer.jsonl"]), { lookups: 2, verified: 1, unverified: 1 });

  const { cli } = run(EXAMPLE);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, [
    "runs 4, builder 3, other roles excluded 1, unavailable 0",
    "builder coverage: 1 verified of 2 with lookups (1 unverified), 1 without lookups",
    "",
  ].join("\n"));
  assert.doesNotMatch(cli.stdout, /acme|trust\.mjs|jsonl|41/);

  // Source measure beside it: worker-reads.mjs over the same three builder logs, unchanged.
  const builders = join(root, "builders");
  mkdirSync(builders);
  for (const name of ["verified.jsonl", "direct.jsonl", "none.jsonl"]) writeFileSync(join(builders, name), `${LOGS[name]}\n`);
  const source = spawnSync(process.execPath, [WORKER_READS, "--after", builders], { encoding: "utf8" });
  assert.equal(source.status, 0);
  assert.match(source.stdout, /^after: 3 runs, 1 unverified of 2 lookups$/m);
});

test("AC-1913221-1: a run with any direct read is not verified, and a role other than builder is never sampled", () => {
  const root = dir();
  writeFileSync(join(root, "logs", "mixed.jsonl"), `${LOGS["verified.jsonl"]}\n${LOGS["direct.jsonl"]}\n`);
  const result = observeReads({ runs: [
    { role: "builder", log: "logs/mixed.jsonl" },
    { role: "coordinator", log: "logs/verified.jsonl" },
    { role: "Builder", log: "logs/verified.jsonl" },
  ] }, root);
  assert.deepEqual(result.coverage, { available: true, verified: 0, of: 1 });
  assert.equal(result.counts.excluded, 2);
});

test("AC-1913221-2: a run missing its role, log or log file is unavailable and stays out of the denominator", () => {
  const input = { runs: [
    ...EXAMPLE.runs,
    { log: "logs/verified.jsonl" },
    { role: "builder" },
    { role: "builder", log: "logs/gone.jsonl" },
    { role: "builder", log: null },
  ] };
  const root = dir();
  const result = observeReads(input, root);
  assert.deepEqual(result.counts, {
    runs: 8, builder: 3, excluded: 1, unavailable: 4, verified: 1, unverified: 1, noLookup: 1, withLookups: 2,
  });
  assert.deepEqual(result.coverage, { available: true, verified: 1, of: 2 });
  assert.deepEqual(result.runs.unavailable, [4, 5, 6, 7]);

  const { cli } = run(input);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, [
    "runs 8, builder 3, other roles excluded 1, unavailable 4",
    "builder coverage: 1 verified of 2 with lookups (1 unverified), 1 without lookups",
    "unavailable (missing evidence): runs[4, 5, 6, 7]",
    "",
  ].join("\n"));
  assert.doesNotMatch(cli.stdout, /gone/);
});

test("AC-1913221-2: with no builder run that has lookups, coverage is unavailable, never a pass", () => {
  const { cli } = run({ runs: [{ role: "builder", log: "logs/none.jsonl" }, { role: "builder", log: "logs/gone.jsonl" }] });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, [
    "runs 2, builder 1, other roles excluded 0, unavailable 1",
    "builder coverage: unavailable (no builder run with lookups observed), 1 without lookups",
    "unavailable (missing evidence): runs[1]",
    "",
  ].join("\n"));
  assert.deepEqual(observeReads({ runs: [] }).coverage, { available: false });
});

test("bad input exits 2 and names a field path, never a value", () => {
  const role = run({ runs: [{ role: 7, log: "logs/none.jsonl" }] }).cli;
  assert.equal(role.status, 2);
  assert.equal(role.stderr, "observed-reads: input.runs[0].role: expected a string or null\n");
  const log = run({ runs: [{ role: "builder", log: ["logs/none.jsonl"] }] }).cli;
  assert.equal(log.status, 2);
  assert.equal(log.stderr, "observed-reads: input.runs[0].log: expected a path or null\n");
  assert.equal(run({ records: [] }).cli.status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});

test("--json prints the same counts", () => {
  const { root, cli } = run(EXAMPLE, "--json");
  assert.equal(cli.status, 0);
  assert.deepEqual(JSON.parse(cli.stdout).counts, observeReads(EXAMPLE, root).counts);
});
