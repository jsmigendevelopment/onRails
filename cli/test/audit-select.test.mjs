// #3659: select the smallest defensible review queue from the last complete baseline and a new frozen inventory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { QUEUES, select } from "../src/audit-select.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "audit-select.mjs");
const clone = (x) => structuredClone(x);

/** A small app: a package used by a helper, the helper used by a decision, and a claim plus an unrelated model route. */
function inventory(over = {}) {
  return {
    pack: "1.0.0",
    policy: "policy-a",
    ancestry: "proved",
    scope: "reconciled",
    cutoff: "2026-12-20T00:00:00Z",
    units: {
      "pkg:zod": { queue: "B", digest: "z1", status: "live" },
      "fn:parse": { queue: "C", digest: "p1", status: "live" },
      "dec:validate": { queue: "A", digest: "v1", status: "live", reviewedIn: "r0" },
      "dec:old-orm": { queue: "A", digest: "o1", status: "rejected" },
      "claim:pr-12": { queue: "E", digest: "c1", status: "live" },
      "route:review": { queue: "D", digest: "m1", status: "live" },
    },
    edges: [["fn:parse", "pkg:zod"], ["dec:validate", "fn:parse"]],
    observations: {
      "npm:zod": { digest: "zod-3.23.8", observedAt: "2026-12-19T08:00:00Z", size: 40 },
      "model:review": { digest: "opus-high", observedAt: "2026-12-19T08:00:00Z", qualifiedUntil: "2027-01-31T00:00:00Z" },
    },
    watches: {
      "w:zod": { unit: "pkg:zod", kind: "dependency", key: "npm:zod", feed: "npm" },
      "w:route": { unit: "route:review", kind: "route", key: "model:review" },
    },
    feeds: { npm: { required: true } },
    gaps: [],
    open: {},
    ...over,
  };
}

const journal = (base, more = []) => ({
  integrity: "verified",
  runs: [{ id: "r1", complete: [...QUEUES], inventory: base }, ...more],
});
const ids = (r) => r.selected.map((u) => u.id);
const unit = (r, id) => r.selected.find((u) => u.id === id);

test("AC-1: a package change selects its direct and indirect consumers once, through deleted edges and cycles", () => {
  const base = inventory();
  base.edges.push(["pkg:zod", "dec:validate"]); // a cycle: walking it twice would list units twice
  const next = clone(base);
  next.units["pkg:zod"].digest = "z2";
  next.edges = next.edges.filter(([c]) => c !== "dec:validate"); // the decision's edge is gone in the new graph
  next.cutoff = "2026-12-21T00:00:00Z";
  const r = select(journal(base), next);
  assert.equal(r.mode, "delta");
  assert.deepEqual(ids(r), ["dec:validate", "fn:parse", "pkg:zod"]);
  assert.equal(new Set(ids(r)).size, ids(r).length);
  assert.ok(unit(r, "dec:validate").why.includes("edges changed"), "the old edge still reaches the decision");
  assert.ok(!ids(r).includes("route:review"), "the unrelated model route stays out");
  assert.deepEqual(r.carried.map((c) => c.id), ["claim:pr-12", "dec:old-orm", "route:review"]);
});

test("AC-1: a consumer reached only through an edge the new inventory deleted is still selected", () => {
  const base = inventory();
  const next = clone(base);
  next.units["pkg:zod"].digest = "z2";
  next.edges = [["dec:validate", "fn:parse"]]; // fn:parse no longer lists zod
  const r = select(journal(base), next);
  assert.deepEqual(ids(r), ["dec:validate", "fn:parse", "pkg:zod"]);
});

test("AC-2: an equal-length source change is selected with its old and new observations", () => {
  const base = inventory();
  const next = clone(base);
  next.cutoff = "2026-12-21T00:00:00Z";
  next.observations["npm:zod"] = { digest: "zod-3.23.9", observedAt: "2026-12-20T08:00:00Z", size: 40 };
  const r = select(journal(base), next);
  const pkg = unit(r, "pkg:zod");
  assert.ok(pkg, "same byte length, new digest still fires");
  assert.deepEqual(pkg.observations, [{
    watch: "w:zod",
    reason: "changed",
    old: base.observations["npm:zod"],
    new: next.observations["npm:zod"],
  }]);
  assert.deepEqual(ids(r), ["dec:validate", "fn:parse", "pkg:zod"]);
});

test("AC-2: a quiet day with only a newer poll time selects nothing", () => {
  const base = inventory();
  const next = clone(base);
  next.cutoff = "2026-12-21T00:00:00Z";
  next.observations["npm:zod"].observedAt = "2026-12-20T23:00:00Z";
  next.observations["model:review"].observedAt = "2026-12-20T23:00:00Z";
  const r = select(journal(base), next);
  assert.deepEqual(ids(r), []);
  assert.equal(r.carried.length, Object.keys(next.units).length);
});

test("AC-2: an expired qualification and a crossed deadline on an unchanged commit are selected", () => {
  const base = inventory();
  base.observations["model:review"].qualifiedUntil = "2026-12-20T12:00:00Z";
  base.watches["w:deadline"] = { unit: "claim:pr-12", kind: "deadline", due: "2026-12-20T18:00:00Z" };
  const next = clone(base);
  next.cutoff = "2026-12-21T00:00:00Z";
  const r = select(journal(base), next);
  assert.deepEqual(ids(r), ["claim:pr-12", "route:review"]);
  assert.equal(unit(r, "route:review").observations[0].reason, "qualification expired");
  assert.equal(unit(r, "claim:pr-12").observations[0].reason, "deadline");
});

test("AC-2: research that is past its recheck date fires; reviewed and current research does not", () => {
  const topic = (recheck) => ({ digest: "t1", topics: [{ status: "reviewed", check: "passed", checked_on: "2026-11-01", recheck_on: recheck }] });
  const base = inventory();
  base.watches["w:research"] = { unit: "dec:validate", kind: "research", key: "research:validate" };
  base.observations["research:validate"] = topic("2026-12-25");
  const quiet = clone(base);
  quiet.cutoff = "2026-12-21T00:00:00Z";
  assert.deepEqual(ids(select(journal(base), quiet)), []);
  const later = clone(quiet);
  later.cutoff = "2026-12-26T00:00:00Z";
  const r = select(journal(base), later);
  assert.deepEqual(ids(r), ["dec:validate"]);
  assert.equal(unit(r, "dec:validate").observations[0].reason, "research not current");
});

test("AC-3: an unchanged open watch keeps its first-seen state and next due time without another review", () => {
  const base = inventory();
  base.observations["model:review"].qualifiedUntil = "2026-12-20T12:00:00Z";
  const day2 = clone(base);
  day2.cutoff = "2026-12-21T00:00:00Z";
  const first = select(journal(base), day2);
  assert.deepEqual(ids(first), ["route:review"]);
  const opened = first.open["w:route"];
  assert.equal(opened.firstSeen, "2026-12-21T00:00:00Z");

  const sealed = { ...day2, open: first.open };
  const day3 = clone(sealed);
  day3.cutoff = "2026-12-22T00:00:00Z";
  const again = select(journal(sealed), day3);
  assert.deepEqual(ids(again), [], "the same alert buys no second review");
  assert.deepEqual(again.open["w:route"], opened);
  assert.ok(again.carried.some((c) => c.id === "route:review"));

  const due = clone(sealed);
  due.cutoff = opened.nextDue;
  const recheck = select(journal(sealed), due);
  assert.deepEqual(ids(recheck), ["route:review"], "it comes back on its next due date");
  assert.equal(recheck.open["w:route"].firstSeen, opened.firstSeen);
  assert.ok(recheck.open["w:route"].nextDue > opened.nextDue);
});

test("AC-3: a required feed that disappears takes carry eligibility from the scope and never turns green", () => {
  const base = inventory();
  const next = clone(base);
  next.cutoff = "2026-12-21T00:00:00Z";
  next.feeds = {};
  delete next.observations["npm:zod"];
  const r = select(journal(base), next);
  assert.deepEqual(r.noCarry, ["dec:validate", "fn:parse", "pkg:zod"]);
  assert.ok(!r.carried.some((c) => r.noCarry.includes(c.id)));
  assert.equal(unit(r, "pkg:zod").observations[0].reason, "missing: feed npm absent");

  const sealed = { ...next, open: r.open };
  const day3 = clone(sealed);
  day3.cutoff = "2026-12-22T00:00:00Z";
  const still = select(journal(sealed), day3);
  assert.deepEqual(ids(still), [], "the open gap is not bought again");
  assert.deepEqual(still.noCarry, ["dec:validate", "fn:parse", "pkg:zod"], "but it still cannot carry");
});

test("AC-4: a patch, policy, ancestry or scope change refreshes every queue, rejected choices included", () => {
  const base = inventory();
  const cases = {
    "pack changed": { pack: "1.0.1" },
    "policy changed": { policy: "policy-b" },
    "ancestry unproved": { ancestry: "unproved" },
    "scope unreconciled": { scope: "unreconciled" },
  };
  for (const [reason, over] of Object.entries(cases)) {
    const r = select(journal(base), { ...clone(base), ...over });
    assert.equal(r.mode, "full", reason);
    assert.deepEqual(ids(r), Object.keys(base.units).sort(), reason);
    assert.ok(ids(r).includes("dec:old-orm"), `${reason}: rejected choices refresh`);
    assert.deepEqual(Object.values(r.queues).map((q) => q.mode), QUEUES.map(() => "full"), reason);
    assert.ok(r.reasons.includes(reason), reason);
    assert.deepEqual(r.carried, [], `${reason}: no old result is reused`);
  }
});

test("AC-4: a dangling edge means scope cannot be reconciled, so selection is full", () => {
  const base = inventory();
  const next = clone(base);
  next.edges.push(["dec:validate", "pkg:ghost"]);
  const r = select(journal(base), next);
  assert.equal(r.mode, "full");
  assert.ok(r.reasons.includes("scope unreconciled"));
});

test("AC-4: unknown or broken journal integrity refuses a new baseline pending recovery", () => {
  const base = inventory();
  for (const integrity of ["unknown", "broken", undefined]) {
    const r = select({ ...journal(base), integrity }, clone(base));
    assert.equal(r.mode, "recovery-required", String(integrity));
    assert.equal(r.sealable, false);
    assert.deepEqual(r.selected, []);
    assert.deepEqual(r.carried, []);
  }
  assert.equal(select(journal(base), clone(base)).sealable, true);
});

test("AC-4: no complete baseline at all is a full selection", () => {
  const next = inventory();
  const r = select({ integrity: "verified", runs: [] }, next);
  assert.equal(r.mode, "full");
  assert.ok(r.reasons.includes("no complete baseline"));
  assert.deepEqual(ids(r), Object.keys(next.units).sort());
});

test("AC-5: a partial run is ignored as a baseline, and a newly discovered edge revisits every affected consumer", () => {
  const base = inventory();
  const partial = clone(base);
  partial.cutoff = "2026-12-20T12:00:00Z";
  partial.units["pkg:zod"].digest = "z2";
  partial.edges.push(["claim:pr-12", "dec:validate"]); // found mid-run, before the run could finish
  const next = clone(partial);
  next.cutoff = "2026-12-21T00:00:00Z";
  const r = select(journal(base, [{ id: "r2", complete: [], inventory: partial }]), next);
  assert.deepEqual(Object.values(r.queues).map((q) => q.base), QUEUES.map(() => "r1"));
  assert.deepEqual(ids(r), ["claim:pr-12", "dec:validate", "fn:parse", "pkg:zod"], "partial work is not dropped");
  assert.ok(unit(r, "claim:pr-12").why.includes("edges changed"));
  assert.deepEqual(r.carried, [
    { id: "dec:old-orm", queue: "A", from: "r1" },
    { id: "route:review", queue: "D", from: "r1" },
  ]);
});

test("AC-5: each queue uses its own last complete baseline, and carried results point to the original review", () => {
  const base = inventory();
  const mid = clone(base);
  mid.cutoff = "2026-12-20T12:00:00Z";
  mid.units["pkg:zod"].digest = "z2";
  const next = clone(mid);
  next.cutoff = "2026-12-21T00:00:00Z";
  const r = select(journal(base, [{ id: "r2", complete: ["B"], inventory: mid }]), next);
  assert.equal(r.queues.B.base, "r2");
  assert.equal(r.queues.A.base, "r1");
  assert.ok(!ids(r).includes("pkg:zod"), "queue B already checked the package change");
  assert.deepEqual(ids(r), ["dec:validate", "fn:parse"], "queues A and C still owe its consumers");
  assert.deepEqual(r.carried.find((c) => c.id === "pkg:zod"), { id: "pkg:zod", queue: "B", from: "r2" });
  const sameDecision = select(journal(base), clone({ ...base, cutoff: "2026-12-21T00:00:00Z" }));
  assert.deepEqual(sameDecision.carried.find((c) => c.id === "dec:validate"), { id: "dec:validate", queue: "A", from: "r0" });
  assert.ok(!("examined" in sameDecision), "carried results are never reported as examined");
});

test("new, edited, retired units and unresolved gaps seed the selection; the output is deterministic", () => {
  const base = inventory();
  const next = clone(base);
  next.units["claim:pr-13"] = { queue: "E", digest: "c9", status: "live" };
  next.units["claim:pr-12"].digest = "c2";
  delete next.units["route:review"];
  next.watches = { "w:zod": next.watches["w:zod"] };
  next.gaps = ["dec:old-orm"];
  const r = select(journal(base), next);
  assert.deepEqual(ids(r), ["claim:pr-12", "claim:pr-13", "dec:old-orm", "route:review"]);
  assert.deepEqual(unit(r, "route:review").why, ["retired"]);
  assert.deepEqual(unit(r, "dec:old-orm").why, ["unresolved gap"]);
  assert.deepEqual(select(journal(base), clone(next)), r);
});

test("CLI: prints the selection as JSON, exits 1 pending recovery and 2 on bad input", () => {
  const dir = tmp();
  const base = inventory();
  put(dir, "journal.json", JSON.stringify(journal(base)));
  put(dir, "broken.json", JSON.stringify({ ...journal(base), integrity: "unknown" }));
  put(dir, "next.json", JSON.stringify({ ...base, units: { ...base.units, "pkg:zod": { queue: "B", digest: "z2", status: "live" } } }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "journal.json"), join(dir, "next.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).selected.map((u) => u.id), ["dec:validate", "fn:parse", "pkg:zod"]);
  assert.equal(run(join(dir, "broken.json"), join(dir, "next.json")).status, 1);
  assert.equal(run(join(dir, "nope.json"), join(dir, "next.json")).status, 2);
  assert.equal(run().status, 2);
});
