// #1990: claims() moved from evidence.mjs into evidence-claims.mjs with no change in behaviour. The #1937 differential
// and fence tests run here a second time, unedited, with their import of evidence.mjs pointed at a recorder: every body
// they read goes to the live claims() and to main's (fixtures/evidence-claims-main.mjs, main's reader at 18ed5664),
// and each result must be the same. That proves the two readers agree on the suites' fixed set of bodies (AC-1990-2),
// not on every body: a change to a rule that no body in the set reaches passes here (#2001).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import * as split from "../../.agents/skills/coordinate/scripts/evidence-claims.mjs";
import { claims as reexported } from "../../.agents/skills/coordinate/scripts/evidence.mjs";
import { claims as main } from "./fixtures/evidence-claims-main.mjs";
import { differ, seen } from "./fixtures/evidence-claims-recorder.mjs";

const SCRIPTS = new URL("../../.agents/skills/coordinate/scripts/", import.meta.url);
const RECORDER = new URL("fixtures/evidence-claims-recorder.mjs", import.meta.url).href;
const SUITES = ["evidence-differential.test.mjs", "evidence-fences.test.mjs"].map((name) => new URL(name, import.meta.url).href);
const EVIDENCE = new URL("evidence.mjs", SCRIPTS).href;

registerHooks({
  resolve(specifier, context, next) {
    const out = next(specifier, context);
    return SUITES.includes(context.parentURL) && out.url === EVIDENCE ? { ...out, url: RECORDER } : out;
  },
});
// After the hook, so their imports of evidence.mjs reach the recorder.
await import("./evidence-differential.test.mjs");
await import("./evidence-fences.test.mjs");

// 3,000 differential bodies and 199 fence test bodies at 18ed5664.
const BODIES = 3000 + 199;

// These run after the two suites' tests, which this file registered first. The suites' own tests pass or fail this
// file; evidence.test.mjs, evidence-comments and evidence-wiring run in their own files.
test("AC-1990-1: WHEN this file runs the differential and #1937's fence tests as they stand THEN they read at least 3,199 bodies (3,000 and 199) through evidence.mjs's claims()", () => {
  assert.ok(seen.length >= BODIES, `the suites read their bodies through evidence.mjs's claims() (${seen.length})`);
});

test("AC-1990-2: WHEN main's claims() and the new file's read the differential's and #1937's fence tests' bodies THEN every result is the same", () => {
  assert.ok(seen.length >= BODIES, `the suites read their bodies through the recorder (${seen.length})`);
  assert.deepEqual(differ.map((body) => JSON.stringify(body)), [], "bodies where evidence.mjs's claims() differs from main's");
  const off = seen.filter((body) => JSON.stringify(split.claims(body)) !== JSON.stringify(main(body)));
  assert.deepEqual(off.map((body) => JSON.stringify(body)), [], "bodies where evidence-claims.mjs's claims() differs from main's");
});

test("#1990: WHEN evidence.mjs is imported THEN its claims is the new file's, the one name that file exports", () => {
  assert.equal(reexported, split.claims);
  assert.deepEqual(Object.keys(split), ["claims"]);
});

test("AC-1990-3: WHEN evidence.mjs and evidence-claims.mjs are counted THEN each is under 400 lines", () => {
  for (const name of ["evidence.mjs", "evidence-claims.mjs"]) {
    const lines = readFileSync(new URL(name, SCRIPTS), "utf8").split("\n").length - 1;
    assert.ok(lines < 400, `${name}: ${lines} lines`);
  }
});
