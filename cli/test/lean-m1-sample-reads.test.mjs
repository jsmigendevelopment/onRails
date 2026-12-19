// Tests for scripts/lean/sample-reads.mjs (#3102 slice 1): verified issue lookups pooled across worker batches.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, sampleReads } from "../../scripts/lean/sample-reads.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/sample-reads.mjs", import.meta.url));
const READER = fileURLToPath(new URL("../../scripts/lean/worker-reads.mjs", import.meta.url));
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const VERIFIED = bash("node .agents/skills/ask/scripts/trust.mjs --issue 41");
const DIRECT = bash("gh issue view 41 -R acme/secret-app");
const UNMEASURED = { unmeasured: true };
const window = (...runs) => {
  const total = { lookups: 0, verified: 0, unverified: 0 };
  for (const r of runs) for (const k of Object.keys(total)) total[k] += r[k];
  return { unmeasured: false, runs, total };
};
const run = (verified, unverified) => ({ lookups: verified + unverified, verified, unverified });

const sample = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

/** Saved worker-reads --json reports, made by the reader itself from synthetic logs, one per batch. */
function readerReports(dir, batches) {
  return batches.map((runs, i) => {
    const logs = join(dir, `batch-${i}`);
    mkdirSync(logs);
    runs.forEach((lines, j) => put(logs, `run-${j}.jsonl`, `${lines.join("\n")}\n`));
    const out = spawnSync(process.execPath, [READER, "--json", "--after", logs], { encoding: "utf8", env: safeEnv() });
    assert.equal(out.status, 0, out.stderr);
    put(dir, `report-${i}.json`, out.stdout);
    return join(dir, `report-${i}.json`);
  });
}

test("AC-12-1: two batches with one verified and nine unverified lookups pool to 1 of 10, the unmeasured third adds nothing", () => {
  const dir = tmp("onrails-lean-sample-reads-");
  const [a, b] = readerReports(dir, [
    [[VERIFIED, DIRECT, DIRECT], [DIRECT, DIRECT]],
    [[DIRECT, DIRECT, DIRECT, DIRECT, DIRECT]],
  ]);
  put(dir, "report-2.json", JSON.stringify({ before: UNMEASURED, after: UNMEASURED }));
  const c = join(dir, "report-2.json");

  const out = sample("--json", a, b, c);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), {
    reader: "worker-reads",
    rule: "Who to trust on GitHub",
    batches: 3,
    windows: {
      before: { measured: false, batches: { measured: 0, unmeasured: 3 } },
      after: { measured: true, batches: { measured: 2, unmeasured: 1 }, runs: 3, lookups: 10, verified: 1, unverified: 9, fraction: "1 of 10" },
    },
  });
  // The two measured batches alone give the same totals: the unmeasured batch contributes no observations.
  assert.deepEqual(
    { ...JSON.parse(sample("--json", a, b).stdout).windows.after, batches: undefined },
    { ...JSON.parse(out.stdout).windows.after, batches: undefined },
  );
  // Aggregates only: no paths, file names, commands or project names.
  for (const text of [dir, "report-", "batch-", "acme", "secret-app", "trust.mjs", "gh "]) {
    assert.ok(!out.stdout.includes(text), `"${text}" leaked`);
  }
  const table = sample(a, b, c);
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /\| before \| 0 of 3 \(unmeasured\) \| - \| - \| - \|/);
  assert.match(table.stdout, /\| after \| 2 of 3 \| 3 \| 1 of 10 \| 9 \|/);
});

test("contrast: batches with no lookups give no fraction and exit 1, never a success", () => {
  const dir = tmp("onrails-lean-sample-reads-none-");
  const [a] = readerReports(dir, [[[bash("ls"), bash("gh issue edit 5 --add-label x")]]]);
  put(dir, "empty.json", JSON.stringify({ before: UNMEASURED, after: UNMEASURED }));
  const out = sample("--json", a, join(dir, "empty.json"));
  assert.equal(out.status, 1);
  assert.deepEqual(JSON.parse(out.stdout).windows, {
    before: { measured: false, batches: { measured: 0, unmeasured: 2 } },
    after: { measured: true, batches: { measured: 1, unmeasured: 1 }, runs: 1, lookups: 0, verified: 0, unverified: 0, fraction: null },
  });
  assert.match(sample(a).stdout, /\| after \| 1 of 1 \| 1 \| no lookups \| 0 \|/);
});

test("contrast: windows pool separately, and all-verified batches give a full fraction", () => {
  const r = sampleReads([
    { before: window(run(0, 2)), after: window(run(3, 0)) },
    { before: UNMEASURED, after: window(run(1, 0), run(2, 0)) },
  ]);
  assert.deepEqual(r.windows, {
    before: { measured: true, batches: { measured: 1, unmeasured: 1 }, runs: 1, lookups: 2, verified: 0, unverified: 2, fraction: "0 of 2" },
    after: { measured: true, batches: { measured: 2, unmeasured: 0 }, runs: 3, lookups: 6, verified: 6, unverified: 0, fraction: "6 of 6" },
  });
});

test("empty or inconsistent input is refused, not counted", () => {
  assert.throws(() => sampleReads([]), InputError);
  assert.throws(() => sampleReads([{}]), InputError);
  assert.throws(() => sampleReads([[]]), InputError);
  assert.throws(() => sampleReads([{ after: { lookups: 1 } }]), InputError);
  assert.throws(() => sampleReads([{ after: { unmeasured: false, runs: [run(1, 0)], total: run(2, 0) } }]), InputError);
  assert.throws(() => sampleReads([{ after: { unmeasured: false, runs: [{ lookups: 3, verified: 1, unverified: 1 }], total: run(1, 1) } }]), InputError);
  assert.throws(() => sampleReads([{ after: { unmeasured: false, runs: [run(-1, 1)], total: run(-1, 1) } }]), InputError);
  assert.equal(sample("--json").status, 2);
  assert.equal(sample("--before", "x").status, 2);
  const dir = tmp("onrails-lean-sample-reads-bad-");
  put(dir, "null.json", "null");
  put(dir, "broken.json", "{");
  assert.equal(sample(join(dir, "null.json")).status, 2);
  assert.equal(sample(join(dir, "broken.json")).status, 2);
});
