// #3634 slice 3: a replacement or sharing recommendation needs evidence first; uncertain gains give keep or trial.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { put, tmp } from "./helpers.mjs";
import { evaluate } from "../src/audit-options.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "audit-options.mjs");

const matching = (...kinds) => kinds.map((kind) => ({ name: `${kind} case`, kind, match: true }));

/** A complete helper-replacement comparison whose net value over two passes is 2 × 3 − 2 − 2 × 0.5 = 3. */
function complete(over = {}) {
  return {
    subject: "date formatter in src/lib/format.ts",
    proposal: "replace",
    current: "src/lib/format.ts formatDate",
    search: {
      priorUse: ["src/lib/format.ts", "src/routes/report.tsx"],
      alternatives: [{ name: "date-fns format", verdict: "fits" }, { name: "Intl.DateTimeFormat", verdict: "no time zones" }],
      peers: "two peer apps use date-fns format",
    },
    support: { adequate: true, path: "date-fns 4.x supported; removal by deleting one adapter" },
    adapter: "src/lib/format.ts keeps the app-owned API",
    parity: matching("happy", "error", "boundary", "round-trip"),
    licence: { id: "MIT", compatible: true },
    maintenance: "monthly releases, issues answered",
    exposure: "no network or file access",
    size: "+6 kB gzip",
    workload: "4,000 calls a render, measured 2026-12-20",
    gain: { perPass: 3, measured: true, uncertain: false },
    cost: { migration: 2, upkeepPerPass: 0.5 },
    rollback: { plan: "revert the adapter commit", cost: 1 },
    ...over,
  };
}

test("AC-3634-1: a helper replacement without a prior-use search, alternative comparison or parity fixture is withheld with the missing evidence", () => {
  const cases = [
    ["search.priorUse", { search: { ...complete().search, priorUse: [] } }],
    ["search.alternatives", { search: { ...complete().search, alternatives: [] } }],
    ["parity", { parity: [] }],
  ];
  for (const [field, over] of cases) {
    const r = evaluate(complete(over));
    assert.equal(r.recommendation, "withheld", field);
    assert.ok(r.missing.includes(field), `${field} listed in ${r.missing.join(", ")}`);
  }
  // A package name alone is no reuse evidence: nothing searched, nothing compared, nothing proved.
  const nameOnly = evaluate({ subject: "use lodash for deep clone", proposal: "replace", current: "src/lib/clone.ts" });
  assert.equal(nameOnly.recommendation, "withheld");
  for (const field of ["search.priorUse", "search.alternatives", "parity", "support", "licence", "gain", "cost", "rollback"]) {
    assert.ok(nameOnly.missing.includes(field), field);
  }
  assert.equal(evaluate(complete()).recommendation, "replace");
});

test("AC-3634-2: happy-path parity with a differing error, boundary or round-trip fixture keeps the current behavior and names the mismatch", () => {
  for (const kind of ["error", "boundary", "round-trip"]) {
    const parity = matching("happy", "error", "boundary", "round-trip")
      .map((f) => (f.kind === kind ? { ...f, name: `codec ${kind}`, match: false } : f));
    const r = evaluate(complete({ parity }));
    assert.equal(r.recommendation, "keep", kind);
    assert.deepEqual(r.mismatches, [`codec ${kind}`]);
  }
  // Only happy-path fixtures: the error and boundary classes are missing proof, not a pass.
  const happyOnly = evaluate(complete({ parity: matching("happy") }));
  assert.equal(happyOnly.recommendation, "withheld");
  assert.deepEqual(happyOnly.missing, ["parity.error", "parity.boundary"]);
  // An unknown result stays explicit and is no pass either.
  const unknown = evaluate(complete({ parity: [...matching("happy", "boundary"), { name: "codec error", kind: "error", match: null }] }));
  assert.equal(unknown.recommendation, "withheld");
  assert.ok(unknown.unknowns.includes("parity: codec error"));
});

test("AC-3634-3: an uncertain or negative two-pass gain gives keep or trial; a measured net benefit makes replacement eligible with its rollback", () => {
  const table = [
    // [gain per pass, uncertain, migration, upkeep per pass, expected]
    [3, false, 2, 0.5, "replace"], // 6 − 2 − 1 = 3
    [3, true, 2, 0.5, "trial"], // positive but uncertain
    [1, false, 2, 0.5, "keep"], // gross 2 saved, net 2 − 2 − 1 = −1
    [1, true, 2, 0.5, "keep"], // uncertain and negative
    [1.5, false, 2, 0.5, "keep"], // net exactly 0 is no gain
    [null, false, 2, 0.5, "trial"], // gain not measured
  ];
  for (const [perPass, uncertain, migration, upkeepPerPass, want] of table) {
    const r = evaluate(complete({ gain: { perPass, measured: perPass !== null, uncertain }, cost: { migration, upkeepPerPass } }));
    assert.equal(r.recommendation, want, `gain ${perPass} uncertain ${uncertain}`);
  }
  const eligible = evaluate(complete());
  assert.deepEqual(eligible.value, { passes: 2, gross: 6, migration: 2, upkeep: 1, net: 3 });
  assert.deepEqual(eligible.rollback, { plan: "revert the adapter commit", cost: 1 });
  // Verified parity and support, but no costed rollback: never eligible.
  assert.equal(evaluate(complete({ rollback: { plan: "revert" } })).recommendation, "withheld");
  // A required repair with negative value is still kept, and says so.
  const repair = evaluate(complete({ gain: { perPass: 0, measured: true, uncertain: false, repair: "CVE in the helper" } }));
  assert.equal(repair.recommendation, "keep");
  assert.ok(repair.reasons.some((x) => x.includes("not positive")));
});

test("AC-3634-4: a shared implementation that fits only one consumer keeps the other's local policy and separate acceptance proof", () => {
  const r = evaluate(complete({
    proposal: "share",
    consumers: [
      { name: "web", fits: true, policy: { trim: true, locale: "en-GB" }, acceptance: "web/format.test.ts" },
      { name: "mobile", fits: false, policy: { trim: false, locale: "en-GB" }, acceptance: "mobile/format.test.ts" },
    ],
  }));
  assert.equal(r.recommendation, "replace");
  assert.deepEqual(r.sharing.shared, ["web"]);
  assert.deepEqual(r.sharing.local, [{ name: "mobile", policy: { trim: false, locale: "en-GB" }, acceptance: "mobile/format.test.ts" }]);
  // web's trim: true is product-specific, so it never becomes the shared default.
  assert.deepEqual(r.sharing.defaults, { locale: "en-GB" });
  // Each consumer keeps its own acceptance proof: one missing is missing evidence.
  const noProof = evaluate(complete({
    proposal: "share",
    consumers: [{ name: "web", fits: true, policy: {}, acceptance: "web/format.test.ts" }, { name: "mobile", fits: true, policy: {} }],
  }));
  assert.equal(noProof.recommendation, "withheld");
  assert.ok(noProof.missing.includes("consumers.mobile.acceptance"));
  // Fewer than two consumers: nothing to share.
  assert.ok(evaluate(complete({ proposal: "share", consumers: [] })).missing.includes("consumers"));
});

test("the local validator reads a comparison file, prints the result and exits 1 only when the recommendation is withheld", () => {
  const dir = tmp("onrails-options-");
  put(dir, "ok.json", JSON.stringify(complete()));
  put(dir, "thin.json", JSON.stringify(complete({ parity: [] })));
  const ok = spawnSync(process.execPath, [SCRIPT, join(dir, "ok.json")], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).recommendation, "replace");
  const thin = spawnSync(process.execPath, [SCRIPT, join(dir, "thin.json")], { encoding: "utf8" });
  assert.equal(thin.status, 1);
  assert.equal(JSON.parse(thin.stdout).recommendation, "withheld");
  const bad = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /usage/);
});
