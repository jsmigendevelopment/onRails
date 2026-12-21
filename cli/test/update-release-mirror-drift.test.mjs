import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadKit } from "../src/kit.mjs";
import { releaseReview } from "../src/release-review.mjs";
import { makeKit, put } from "./helpers.mjs";

const SKILL = ".agents/skills/x/SKILL.md", MIRROR = ".claude/skills/x/SKILL.md";
// A declared copy whose master (scripts/p.mjs) is not in the kit: its two shipped copies must agree.
const ASK = ".agents/skills/ask/scripts/p.mjs", COORD = ".agents/skills/coordinate/scripts/p.mjs";
const COPIES = [["scripts/p.mjs", ASK], ["scripts/p.mjs", COORD]];
const v1 = { [SKILL]: "skill v1\n", [MIRROR]: "skill v1\n", [ASK]: "p v1\n", [COORD]: "p v1\n" };
const review = (to, from = v1) => releaseReview({ fromKit: loadKit(makeKit("0.1.0", from)), toKit: loadKit(makeKit("0.2.0", to)), copies: COPIES });

test("AC-2: copies that change with their source fold into one verified row", () => {
  const r = review({ [SKILL]: "skill v2\n", [MIRROR]: "skill v2\n", [ASK]: "p v2\n", [COORD]: "p v2\n" });
  assert.equal(r.ok, true, r.problems.join("\n"));
  // The mirror folds under its master; the two declared copies fold together (their master isn't shipped).
  assert.deepEqual(r.changes, [
    { path: ASK, change: "changed", copies: [COORD] },
    { path: SKILL, change: "changed", copies: [MIRROR] },
  ]);
});

test("AC-2: a mirror that changes without its source is named and fails verification", () => {
  const r = review({ ...v1, [MIRROR]: "edited only in the mirror\n" });
  assert.equal(r.ok, false);
  assert.deepEqual(r.drift, [{ path: MIRROR, source: SKILL, why: `differs from its source ${SKILL} in the target release` }]);
  assert.match(r.problems.join("\n"), new RegExp(MIRROR.replaceAll(".", "\\.")));
  assert.deepEqual(r.changes, [{ path: MIRROR, change: "changed" }], "the unexplained change stays visible");
});

test("AC-2: one declared copy changing alone is named and fails verification", () => {
  const r = review({ ...v1, [COORD]: "p drifted\n" });
  assert.equal(r.ok, false);
  assert.deepEqual(r.drift.map((d) => d.path), [COORD]);
  assert.deepEqual(r.changes, [{ path: COORD, change: "changed" }]);
});

test("AC-2: a copy removed while its source stays is named and fails verification", () => {
  const r = review(Object.fromEntries(Object.entries(v1).filter(([path]) => path !== MIRROR)));
  assert.equal(r.ok, false);
  assert.deepEqual(r.drift, [{ path: MIRROR, source: SKILL, why: `removed while ${SKILL} stays` }]);
});

test("AC-2: a bundled file whose bytes don't match the kit's manifest is named and fails verification", () => {
  const toDir = makeKit("0.2.0", v1);
  put(join(toDir, "files", "core"), SKILL, "changed after bundling\n");
  const r = releaseReview({ fromKit: loadKit(makeKit("0.1.0", v1)), toKit: loadKit(toDir), copies: COPIES });
  assert.equal(r.ok, false);
  assert.ok(r.drift.some((d) => d.path === SKILL && d.release === "to" && /manifest/.test(d.why)), JSON.stringify(r.drift));
});
