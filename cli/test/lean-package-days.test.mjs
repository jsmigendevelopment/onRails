// Tests for scripts/lean/package-days.mjs (#2966, slice 1): registry verification of the JavaScript packages a change
// adds, on the day before a rule change and the day from it. Synthetic manifests and checks only, written inline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { packageDays } from "../../scripts/lean/package-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/package-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";

const BEFORE = { dependencies: { "kept-lib": "^1.0.0", "bumped-lib": "^2.0.0" }, devDependencies: { "test-kit": "^3.0.0" } };
// Adds two registry packages and a workspace link, and bumps a third package.
const AFTER = {
  dependencies: { "kept-lib": "^1.0.0", "bumped-lib": "^2.1.0", "new-one": "^4.0.0", "@scope/shared": "workspace:*" },
  devDependencies: { "test-kit": "^3.0.0", "new-two": "~5.2.0" },
};
const RESOLVED = { "new-one": "4.0.3", "new-two": "5.2.1", "bumped-lib": "2.1.0" };

/** The AC-19148-1 example: a change a minute before the cut verifies one addition and fails the other; one exactly at
 * the cut verifies one addition but its other check names a different version; one after the cut has no checks; one
 * lacks its after manifest; and one 24 hours after the cut falls outside both days. */
const EXAMPLE = {
  cut: CUT,
  changes: [
    {
      at: "2026-12-10T11:59:00Z", before: BEFORE, after: AFTER, resolved: RESOLVED,
      checks: [
        { name: "new-one", version: "4.0.3", ok: true },
        { name: "new-two", version: "5.2.1", ok: false },
        { name: "bumped-lib", version: "2.1.0", ok: true },
      ],
    },
    {
      at: CUT, before: BEFORE, after: AFTER, resolved: RESOLVED,
      checks: [
        { name: "new-one", version: "4.0.3", ok: true },
        { name: "new-two", version: "5.2.0", ok: true },
      ],
    },
    { at: "2026-12-10T13:00:00Z", before: BEFORE, after: AFTER, resolved: RESOLVED },
    { at: "2026-12-10T14:00:00Z", before: BEFORE },
    { at: "2026-12-11T12:00:00Z", before: BEFORE, after: AFTER, resolved: RESOLVED, checks: [{ name: "new-one", version: "4.0.3", ok: true }] },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function file(input, name = "input.json") {
  const dir = tmp("onrails-lean-package-days-");
  put(dir, name, typeof input === "string" ? input : JSON.stringify(input));
  return join(dir, name);
}

test("AC-19148-1: only the two additions count; a negative check is failed and absent evidence is unchecked", () => {
  const r = packageDays(EXAMPLE);
  assert.deepEqual(r.before, {
    changes: 1, measured: 1, unmeasured: 0, coverage: "complete",
    added: 2, verified: 1, failed: 1, unchecked: 0, bumped: 1, local: 1, nonRegistry: 0, verifiedRate: 0.5,
  });
  // The change exactly at the cut belongs to the day from it. A check for another version is no evidence for the
  // resolved one, and a change without checks is unchecked, never verified.
  assert.deepEqual(r.after, {
    changes: 3, measured: 2, unmeasured: 1, coverage: "partial",
    added: 4, verified: 1, failed: 0, unchecked: 3, bumped: 2, local: 2, nonRegistry: 0, verifiedRate: 0.25,
  });
  assert.equal(r.outside, 1);
  assert.deepEqual(r.difference, { verifiedRate: -0.25, complete: false });

  const text = run(file(EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: changes 1, measured 1, new registry packages 2: verified 1, failed 1, unchecked 0 (verified 50%)",
    "  not eligible: bumped 1, local links 1, other sources 0",
    "  coverage: complete (0 of 1 changes unmeasured)",
    "after: changes 3, measured 2, new registry packages 4: verified 1, failed 0, unchecked 3 (verified 25%)",
    "  not eligible: bumped 2, local links 2, other sources 0",
    "  coverage: partial (1 of 3 changes unmeasured)",
    "difference (after - before): verified rate -25 points (incomplete coverage)",
    "outside both days: changes 1",
    "",
  ].join("\n"));
  // Counts and rates only: no package name or version reaches the report.
  for (const secret of ["new-one", "new-two", "bumped-lib", "@scope", "4.0.3", "5.2.1"]) assert.ok(!text.stdout.includes(secret));

  const json = run("--json", file(EXAMPLE));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(r)));
});

test("an addition with no resolved version can't be matched to a check: unchecked, not verified", () => {
  const r = packageDays({
    cut: CUT,
    changes: [{ at: CUT, before: BEFORE, after: AFTER, checks: [{ name: "new-one", version: "4.0.3", ok: true }] }],
  });
  assert.equal(r.after.added, 2);
  assert.equal(r.after.verified, 0);
  assert.equal(r.after.unchecked, 2);
});

test("local links and git, tarball or URL sources are never eligible", () => {
  const after = {
    dependencies: {
      a: "file:../a", b: "link:../b", c: "portal:../c", d: "./d", e: "workspace:^", f: "github:owner/f",
      g: "owner/g", h: "https://example.test/h.tgz", i: "git+ssh://example.test/i.git", j: "npm:real-name@^1.0.0",
    },
  };
  const r = packageDays({ cut: CUT, changes: [{ at: CUT, before: {}, after, resolved: { j: "1.0.0" }, checks: [{ name: "j", version: "1.0.0", ok: true }] }] });
  assert.equal(r.after.local, 5);
  assert.equal(r.after.nonRegistry, 4);
  // An npm: alias still installs from the registry.
  assert.equal(r.after.added, 1);
  assert.equal(r.after.verified, 1);
  assert.equal(r.after.verifiedRate, 1);
});

test("an empty period has no evidence: unknown, never zero", () => {
  const r = packageDays({ cut: CUT, changes: [EXAMPLE.changes[1]] });
  assert.deepEqual(r.before, {
    changes: 0, measured: 0, unmeasured: 0, coverage: "none",
    added: null, verified: null, failed: null, unchecked: null, bumped: null, local: null, nonRegistry: null, verifiedRate: null,
  });
  assert.equal(r.after.verified, 1);
  assert.deepEqual(r.difference, { verifiedRate: null, complete: false });

  const res = run(file({ cut: CUT, changes: [] }));
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, [
    "before: changes 0, verified unknown (no changes)",
    "after: changes 0, verified unknown (no changes)",
    "difference (after - before): verified rate unknown",
    "outside both days: changes 0",
    "",
  ].join("\n"));
});

test("a day whose changes all lack a manifest is unmeasured, and one with no additions has no rate", () => {
  const r = packageDays({
    cut: CUT,
    changes: [
      { at: "2026-12-09T12:00:00Z", after: AFTER },
      { at: CUT, before: BEFORE, after: BEFORE },
    ],
  });
  assert.equal(r.before.coverage, "unmeasured");
  assert.equal(r.before.added, null);
  assert.equal(r.after.coverage, "complete");
  assert.equal(r.after.added, 0);
  assert.equal(r.after.verifiedRate, null);
  assert.equal(r.difference.verifiedRate, null);
});

test("the observation exactly at the cut counts for the day from it; the day's edges are half-open", () => {
  const change = (at) => ({ at, before: BEFORE, after: AFTER, resolved: RESOLVED, checks: [{ name: "new-one", version: "4.0.3", ok: true }] });
  const r = packageDays({ cut: CUT, changes: [change("2026-12-09T12:00:00Z"), change(CUT), change("2026-12-09T11:59:59Z")] });
  assert.equal(r.before.changes, 1);
  assert.equal(r.after.changes, 1);
  assert.equal(r.outside, 1);
});

test("bad arguments and input exit 2 without echoing the input", () => {
  assert.equal(run().status, 2);
  assert.equal(run("--json").status, 2);
  const cases = [
    ["not json", "input is not valid JSON"],
    [{ changes: [] }, "cut: expected an ISO UTC time ending in Z"],
    [{ cut: "2026-12-10 12:00", changes: [] }, "cut: expected an ISO UTC time ending in Z"],
    [{ cut: CUT }, "changes: expected an array"],
    [{ cut: CUT, changes: [{ at: "soon" }] }, "changes[0].at: expected an ISO UTC time ending in Z"],
    [{ cut: CUT, changes: [{ at: CUT, before: [] }] }, "changes[0].before: expected a package.json object"],
    [{ cut: CUT, changes: [{ at: CUT, after: { dependencies: { "secret-name": 1 } } }] }, "changes[0].after.dependencies: expected string specifiers"],
    [{ cut: CUT, changes: [{ at: CUT, resolved: { "secret-name": 4 } }] }, "changes[0].resolved: expected { name: version }"],
    [{ cut: CUT, changes: [{ at: CUT, checks: [{ name: "secret-name", version: "1.0.0" }] }] }, "changes[0].checks[0]: expected { name, version, ok }"],
  ];
  for (const [input, reason] of cases) {
    const res = run(file(input));
    assert.equal(res.status, 2, reason);
    assert.equal(res.stderr, `package-days: ${reason}\n`);
    assert.ok(!res.stderr.includes("secret-name"));
  }
  const missing = run(join(tmp("onrails-lean-package-days-"), "absent.json"));
  assert.equal(missing.status, 2);
  assert.equal(missing.stderr, "package-days: input file not found\n");
});
