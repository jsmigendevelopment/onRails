// Tests for scripts/lean/module-days.mjs (#2966, slice 2): registry verification of new Go modules in the changes of
// the day before a rule change and the day from it. Synthetic go.mod texts and proxy results only, written inline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { moduleDays, newModules, parseGoMod } from "../../scripts/lean/module-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/module-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";

const BEFORE = `module example.test/app

go 1.23

require example.test/kept v1.0.0
`;

// Adds one direct registry module (fresh), keeps "kept" with a version bump, adds a module replaced by a local
// directory, and an indirect one.
const AFTER = `module example.test/app

go 1.23

require (
	example.test/kept v1.1.0
	example.test/fresh v0.2.0
	example.test/sibling v0.0.0
	example.test/transitive v0.3.0 // indirect
)

replace example.test/sibling => ../sibling
`;

// Adds two direct modules: one whose proxy check came back negative and one with no recorded result.
const AFTER_TWO = `module example.test/app

require example.test/kept v1.0.0
require (
	example.test/rejected v1.0.0
	example.test/unchecked v2.0.0
)
`;

const ok = (path, version) => ({ path, version, ok: true });

/** The AC-19148-2 example: a change a minute before the cut adds one eligible module with a matching success; a
 * change exactly at the cut adds a failed and an unchecked one; a change after the cut lacks its after go.mod; and a
 * change 24 hours after the cut falls outside both days. */
const EXAMPLE = {
  cut: CUT,
  changes: [
    {
      at: "2026-12-10T11:59:00Z", before: BEFORE, after: AFTER,
      // The bump and the local replacement have results too; they must not count. The fresh module's success is credited.
      proxy: [ok("example.test/fresh", "v0.2.0"), ok("example.test/kept", "v1.1.0"), ok("example.test/sibling", "v0.0.0")],
    },
    {
      at: CUT, before: BEFORE, after: AFTER_TWO,
      // A success for another version of the unchecked module is not evidence for v2.0.0.
      proxy: [{ path: "example.test/rejected", version: "v1.0.0", ok: false }, ok("example.test/unchecked", "v1.9.0")],
    },
    { at: "2026-12-10T13:00:00Z", before: BEFORE },
    { at: "2026-12-11T12:00:00Z", before: BEFORE, after: AFTER, proxy: [ok("example.test/fresh", "v0.2.0")] },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function file(input, name = "input.json") {
  const dir = tmp("onrails-lean-module-days-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-19148-2: only the new direct registry module is eligible, credited by its own path and version", () => {
  const r = moduleDays(EXAMPLE);
  assert.deepEqual(r.before, {
    changes: 1, measured: 1, unmeasured: 0, coverage: "complete",
    eligible: 1, verified: 1, failed: 0, unknown: 0, excludedLocal: 1, excludedIndirect: 1, verifiedRate: 1,
  });
  // The change exactly at the cut belongs to the day from it: a negative result is failed, a missing one unknown.
  assert.deepEqual(r.after, {
    changes: 2, measured: 1, unmeasured: 1, coverage: "partial",
    eligible: 2, verified: 0, failed: 1, unknown: 1, excludedLocal: 0, excludedIndirect: 0, verifiedRate: 0,
  });
  assert.equal(r.outside, 1);
  assert.deepEqual(r.difference, { verifiedRate: -1, complete: false });

  const text = run(file(EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: changes 1, measured 1, new modules 1: verified 1, failed 0, no result 0, rate 100%",
    "  excluded: local replacements 1, indirect 1",
    "  coverage: complete (0 of 1 changes unmeasured)",
    "after: changes 2, measured 1, new modules 2: verified 0, failed 1, no result 1, rate 0%",
    "  excluded: local replacements 0, indirect 0",
    "  coverage: partial (1 of 2 changes unmeasured)",
    "difference (after - before): verified rate -100 points (incomplete coverage)",
    "outside both days: changes 1",
    "",
  ].join("\n"));

  const json = run("--json", file(EXAMPLE));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(r)));
});

test("an empty period has no evidence: unknown, never zero", () => {
  const r = moduleDays({ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: AFTER, proxy: [ok("example.test/fresh", "v0.2.0")] }] });
  assert.deepEqual(r.before, {
    changes: 0, measured: 0, unmeasured: 0, coverage: "none",
    eligible: null, verified: null, failed: null, unknown: null, excludedLocal: null, excludedIndirect: null, verifiedRate: null,
  });
  assert.equal(r.after.verified, 1);
  assert.deepEqual(r.difference, { verifiedRate: null, complete: false });

  const res = run(file({ cut: CUT, changes: [] }));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^before: changes 0, verification unknown \(no changes\)\n/);
  assert.match(res.stdout, /\nafter: changes 0, verification unknown \(no changes\)\n/);
  assert.match(res.stdout, /difference \(after - before\): verified rate unknown\n/);
});

test("absent evidence is never success: no proxy results leave every new module unknown", () => {
  const r = moduleDays({ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: AFTER }] });
  assert.equal(r.after.eligible, 1);
  assert.equal(r.after.verified, 0);
  assert.equal(r.after.unknown, 1);
  assert.equal(r.after.verifiedRate, 0);
  const missing = moduleDays({ cut: CUT, changes: [{ at: "2026-12-10T11:00:00Z", after: AFTER }, { at: CUT, before: BEFORE, after: null }] });
  for (const period of [missing.before, missing.after]) {
    assert.equal(period.coverage, "unmeasured");
    assert.equal(period.verified, null);
  }
  assert.match(run(file({ cut: CUT, changes: [{ at: CUT, before: BEFORE }] })).stdout, /after: changes 1, verification unknown \(no measured go\.mod change\)\n/);
});

test("a change that adds no module is a measured zero with an unknown rate", () => {
  const r = moduleDays({ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: BEFORE }] });
  assert.equal(r.after.coverage, "complete");
  assert.equal(r.after.eligible, 0);
  assert.equal(r.after.verifiedRate, null);
  assert.match(run(file({ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: BEFORE }] })).stdout, /rate unknown \(no new modules\)/);
});

test("the day boundaries are half-open: 24 hours before the cut is in, 24 hours after is out", () => {
  const r = moduleDays({ cut: CUT, changes: [
    { at: "2026-12-09T12:00:00Z", before: BEFORE, after: AFTER },
    { at: "2026-12-09T11:59:59Z", before: BEFORE, after: AFTER },
  ] });
  assert.equal(r.before.changes, 1);
  assert.equal(r.outside, 1);
});

test("go.mod parsing: blocks, quotes, comments, a new go.mod and replacements", () => {
  const before = parseGoMod("");
  const after = parseGoMod(`module "example.test/app" // the app
require (
	"example.test/quoted" v1.0.0
	example.test/remote v1.2.0 // pinned, not indirect
	example.test/versioned v1.0.0
	example.test/abs v0.1.0
)
replace (
	example.test/remote => example.test/fork v1.2.1
	example.test/versioned v1.0.0 => ./vendor/versioned
	example.test/abs => /src/abs
)
`);
  assert.equal(after.requires.get("example.test/quoted").version, "v1.0.0");
  assert.equal(after.requires.get("example.test/remote").indirect, false);
  const found = newModules(before, after);
  // A module-path replacement is fetched from the fork, so its result is matched there; directories are local.
  assert.deepEqual(found.eligible, [
    { path: "example.test/quoted", version: "v1.0.0" },
    { path: "example.test/fork", version: "v1.2.1" },
  ]);
  assert.equal(found.local, 2);
  const r = moduleDays({ cut: CUT, changes: [{ at: CUT, before: "", after: "module x\nrequire example.test/remote v1.2.0\nreplace example.test/remote => example.test/fork v1.2.1\n",
    proxy: [ok("example.test/fork", "v1.2.1")] }] });
  assert.equal(r.after.verified, 1);
});

test("the report holds counts and rates only, never a module path, version or the input's text", () => {
  const res = run(file(EXAMPLE, "private-name.json"));
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["example.test", "fresh", "sibling", "v0.2.0", "v1.1.0", "private-name", "2026-12"]) {
    assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
  const json = run("--json", file(EXAMPLE));
  for (const text of ["example.test", "v0.2.0", "2026-12"]) assert.ok(!json.stdout.includes(text), `"${text}" leaked in JSON`);
});

test("bad input exits 2 naming the field, never echoing its value", () => {
  const cases = [
    [{ cut: "2026-12-10 12:00 private", changes: [] }, /^module-days: cut: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT }, /^module-days: changes: expected an array\n$/],
    [{ cut: CUT, changes: [{ at: "private", before: BEFORE, after: AFTER }] }, /^module-days: changes\[0\]\.at: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT, changes: [{ at: CUT, before: "private text", after: AFTER }] }, /^module-days: changes\[0\]\.before: no module directive/],
    [{ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: "" }] }, /^module-days: changes\[0\]\.after: no module directive/],
    [{ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: 7 }] }, /^module-days: changes\[0\]\.after: expected go\.mod text/],
    [{ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: AFTER, proxy: "private" }] }, /^module-days: changes\[0\]\.proxy: expected an array\n$/],
    [{ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: AFTER, proxy: [{ path: "private", version: "v1", ok: "yes" }] }] },
      /^module-days: changes\[0\]\.proxy\[0\]\.ok: expected true or false\n$/],
    [{ cut: CUT, changes: [{ at: CUT, before: BEFORE, after: AFTER, proxy: [{ path: "private", ok: true }] }] },
      /^module-days: changes\[0\]\.proxy\[0\]\.version: expected a version\n$/],
  ];
  for (const [input, message] of cases) {
    const res = run(file(input));
    assert.equal(res.status, 2, JSON.stringify(input));
    assert.match(res.stderr, message);
    assert.doesNotMatch(res.stderr, /private/);
  }
  assert.equal(run().status, 2);
  assert.equal(run("--bogus").status, 2);
  assert.equal(run("/nowhere/input.json").status, 2);
});
