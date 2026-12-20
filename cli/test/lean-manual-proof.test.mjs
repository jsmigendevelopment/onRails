// Tests for scripts/lean/manual-proof.mjs (#3013 slice 3): documented runs per report beside passes per known-outcome
// run, from manual-coverage.mjs's saved counts. Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { coverage } from "../../scripts/lean/manual-coverage.mjs";
import { prove } from "../../scripts/lean/manual-proof.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const COVERAGE = fileURLToPath(new URL("../../scripts/lean/manual-coverage.mjs", import.meta.url));
const PROOF = fileURLToPath(new URL("../../scripts/lean/manual-proof.mjs", import.meta.url));
const HEADER = "| Input | Expected | Actual | Result |\n|---|---|---|---|\n";
const DOCUMENTED_FAIL = `${HEADER}| 2 minutes | about 2 min | 0 min | fail |\n| 5 minutes | about 5 min | 5 min | pass |\n`;
const DOCUMENTED_PASS = `${HEADER}| 1 item | 1 shown | 1 shown | pass |\n`;
const PAGE_LOADED = "Tested by hand: the page loaded and looks good.\n";
const UNCLEAR = `${HEADER}| 1 item | 1 shown | 1 shown | looks fine |\n`;

const node = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

function files(dir, texts) {
  return texts.map((text, i) => {
    put(dir, `r${i}.md`, text);
    return join(dir, `r${i}.md`);
  });
}

/** Runs the existing measurement on report files and saves its --json output, as a person would. */
function savedCounts(windows) {
  const dir = tmp("onrails-lean-manual-proof-");
  const args = ["--json"];
  for (const [w, texts] of Object.entries(windows)) for (const f of files(join(dir, w), texts)) args.push(`--${w}`, f);
  const out = node(COVERAGE, args);
  assert.equal(out.status, 0, out.stderr);
  const path = join(dir, "manual.json");
  put(dir, "manual.json", out.stdout);
  return { path, saved: JSON.parse(out.stdout) };
}

test("AC-12191203-1: a documented failure, a documented pass and a bare claim give two documented runs and one pass", () => {
  const { path, saved } = savedCounts({ before: [PAGE_LOADED], after: [DOCUMENTED_FAIL, DOCUMENTED_PASS, PAGE_LOADED] });
  // The proof starts from exactly what the existing measurement reports.
  assert.deepEqual(saved.after, { measured: true, reports: 3, runs: 2, noRun: 1, pass: 1, fail: 1, unknown: 0 });
  assert.deepEqual(saved, coverage({ before: [PAGE_LOADED], after: [DOCUMENTED_FAIL, DOCUMENTED_PASS, PAGE_LOADED] }));

  const out = node(PROOF, ["--json", "--counts", path]);
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.complete, true);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.after, {
    complete: true,
    documented: { count: 2, of: 3, share: 2 / 3 },
    passes: { count: 1, of: 2, share: 0.5 },
    unknown: 0,
    noRun: 1,
  });
  assert.deepEqual(r.before, {
    complete: true,
    documented: { count: 0, of: 1, share: 0 },
    passes: { count: 0, of: 0, share: null },
    unknown: 0,
    noRun: 1,
  });

  const text = node(PROOF, ["--counts", path]);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: documented runs 0 of 1 reports (0.00); passes n/a of 0 runs with a known outcome; unknown outcome 0",
    "after: documented runs 2 of 3 reports (0.67); passes 1 of 2 runs with a known outcome (0.50); unknown outcome 0",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /page loaded|2 minutes/);
});

test("an unknown outcome stays visible and out of the pass share", () => {
  const r = prove(coverage({ before: [DOCUMENTED_PASS], after: [DOCUMENTED_PASS, UNCLEAR] }));
  assert.deepEqual(r.after.documented, { count: 2, of: 2, share: 1 });
  assert.deepEqual(r.after.passes, { count: 1, of: 1, share: 1 });
  assert.equal(r.after.unknown, 1);
});

test("AC-12191203-2: absent evidence is named, never counted as a share", () => {
  // A window given no reports: the existing measurement marks it unmeasured.
  const { path } = savedCounts({ after: [DOCUMENTED_PASS] });
  const out = node(PROOF, ["--json", "--counts", path]);
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.complete, false);
  assert.deepEqual(r.before, { complete: false, missing: ["before: unmeasured (no reports were supplied)"] });
  assert.equal(r.after.complete, true);
  assert.deepEqual(r.missing, ["before: unmeasured (no reports were supplied)"]);
  assert.match(node(PROOF, ["--counts", path]).stdout, /^before: missing evidence: unmeasured \(no reports were supplied\)$/m);

  // A whole window, or one required count, left out of the saved counts.
  const full = coverage({ before: [PAGE_LOADED], after: [DOCUMENTED_PASS] });
  const { pass, ...noPass } = full.after;
  assert.equal(pass, 1);
  const r2 = prove({ after: noPass });
  assert.equal(r2.complete, false);
  assert.deepEqual(r2.missing, ["before: no saved counts", "after: pass is missing or not a count"]);
  assert.equal(r2.after.documented, undefined);

  // Counts that do not add up are not evidence either.
  const r3 = prove({ before: full.before, after: { ...full.after, runs: 2 } });
  assert.deepEqual(r3.missing, [
    "after: runs plus noRun does not equal reports",
    "after: pass plus fail plus unknown does not equal runs",
  ]);
  assert.deepEqual(prove(null).missing, ["before: no saved counts", "after: no saved counts"]);
});

test("bad input exits 2 without echoing a path", () => {
  assert.equal(node(PROOF, []).status, 2);
  assert.equal(node(PROOF, ["--counts"]).status, 2);
  assert.equal(node(PROOF, ["--before", "x.json"]).status, 2);
  const missing = node(PROOF, ["--counts", "/no/such/secret-counts.json"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /could not be read \(ENOENT\)/);
  assert.doesNotMatch(missing.stderr, /secret-counts/);
  const dir = tmp("onrails-lean-manual-proof-");
  put(dir, "bad.json", "not json");
  const bad = node(PROOF, ["--counts", join(dir, "bad.json")]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not JSON/);
});
