// Tests for scripts/lean/citation-proof.mjs (#3013 slice 1): rule 4 compared from saved decision-citations counts.
// Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { countCitations } from "../../scripts/lean/decision-citations.mjs";
import { EXAMPLE, citationProof, example } from "../../scripts/lean/citation-proof.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/citation-proof.mjs", import.meta.url));
// The three cases: one matching citation, one wrong citation (cites another decision), one unavailable body.
const MATCH = { window: "before", changed: ["docs/decisions/300-1.md"], body: "Implements decision 300-1." };
const WRONG = { window: "before", changed: ["docs/decisions/300-2.md"], body: "Implements decision 300-7." };
const NO_BODY = { window: "before", changed: ["docs/decisions/300-3.md"], body: null };
const NO_DECISION = { window: "before", changed: ["src/app.ts"], body: "decision 300-1" };
const AFTER_MATCH = { window: "after", changed: ["docs/decisions/301-1.md"], body: "docs/decisions/301-1.md" };

const run = (input, ...args) => {
  const args2 = [SCRIPT, ...args];
  if (input !== undefined) {
    const dir = tmp("onrails-lean-citation-proof-");
    put(dir, "counts.json", JSON.stringify(input));
    args2.push(join(dir, "counts.json"));
  }
  return spawnSync(process.execPath, args2, { encoding: "utf8", env: safeEnv() });
};

test("AC-12191201-1: the comparison matches decision-citations' measurement with an observed denominator of two", () => {
  const saved = countCitations({ records: [MATCH, WRONG, NO_BODY, NO_DECISION, AFTER_MATCH] });
  assert.deepEqual(saved.windows.before, { eligible: 3, matching: 1, missing: 1, unknown: 1 });
  const result = citationProof(saved);
  assert.deepEqual(result.windows.before, { prs: 3, matching: 1, missing: 1, observed: 2, unknown: 1, share: 0.5 });
  assert.equal(result.windows.before.observed, saved.windows.before.matching + saved.windows.before.missing);
  assert.deepEqual(result.windows.after, { prs: 1, matching: 1, missing: 0, observed: 1, unknown: 0, share: 1 });
  assert.equal(result.notCounted, 1);
  assert.deepEqual(result.difference, { share: 0.5 });
  assert.deepEqual(result.missingEvidence, []);
  const cli = run(saved);
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(
    cli.stdout,
    "before: 1 of 2 citations matching (50%); 1 missing; 1 unknown, kept apart\n" +
      "after: 1 of 1 citations matching (100%); 0 missing; 0 unknown, kept apart\n" +
      "not counted: 1 PRs changed no decision file\n" +
      "difference (after - before): matching share +0.5\n",
  );
});

test("AC-12191201-1: the worked example runs locally and matches decision-citations on the same records", () => {
  assert.deepEqual(example(), citationProof(countCitations(EXAMPLE)));
  const cli = run(undefined, "--example");
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(
    cli.stdout,
    "before: 1 of 2 citations matching (50%); 1 missing; 1 unknown, kept apart\n" +
      "after: 1 of 1 citations matching (100%); 0 missing; 0 unknown, kept apart\n" +
      "not counted: 1 PRs changed no decision file\n" +
      "difference (after - before): matching share +0.5\n",
  );
  const json = JSON.parse(run(undefined, "--json", "--example").stdout);
  assert.deepEqual(json.windows.before, { prs: 3, matching: 1, missing: 1, observed: 2, unknown: 1, share: 0.5 });
});

test("AC-12191201-2: an absent window or count is named as missing evidence, never a pass", () => {
  const saved = countCitations({ records: [MATCH, WRONG, NO_BODY] });
  assert.equal(saved.windows.after, "unmeasured");
  const result = citationProof(saved);
  assert.deepEqual(result.windows.after, { missingEvidence: ["windows.after: unmeasured"] });
  assert.deepEqual(result.difference, { share: null });
  assert.deepEqual(result.missingEvidence, ["windows.after: unmeasured"]);
  const cli = run(saved);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /^after: missing evidence \(windows\.after: unmeasured\)$/m);
  assert.match(cli.stdout, /^difference \(after - before\): not comparable, missing evidence: windows\.after: unmeasured$/m);

  const { missing, ...noMissing } = saved.windows.before;
  assert.equal(missing, 1);
  const partial = citationProof({ windows: { before: noMissing } });
  assert.deepEqual(partial.missingEvidence, ["windows.before.missing: absent", "windows.after: no saved counts"]);
  assert.equal(partial.difference.share, null);
  assert.equal(partial.notCounted, null);
  assert.match(run({ windows: { before: noMissing } }).stdout, /^not counted: unknown \(no skipped count saved\)$/m);
  assert.deepEqual(citationProof({}).missingEvidence, ["windows.before: no saved counts", "windows.after: no saved counts"]);
});

test("a window whose bodies are all unknown has no share and is not comparable", () => {
  const saved = countCitations({ records: [NO_BODY, AFTER_MATCH] });
  const result = citationProof(saved);
  assert.deepEqual(result.windows.before, { prs: 1, matching: 0, missing: 0, observed: 0, unknown: 1, share: null });
  assert.equal(result.difference.share, null);
  assert.match(run(saved).stdout, /difference \(after - before\): not comparable \(a window has no observed citations\)\n$/);
});

test("saved counts that contradict themselves exit 2 and name the field, not its value", () => {
  const bad = run({ windows: { before: { eligible: 3, matching: 1, missing: 0, unknown: 0 }, after: "unmeasured" } });
  assert.equal(bad.status, 2);
  assert.equal(bad.stderr, "citation-proof: windows.before: fewer citations than eligible PRs\n");
  const frac = run({ windows: { before: { eligible: 1, matching: 0.5, missing: 1, unknown: 0 } } });
  assert.equal(frac.status, 2);
  assert.equal(frac.stderr, "citation-proof: windows.before.matching: expected a whole count\n");
  assert.equal(run(undefined).status, 2);
});
