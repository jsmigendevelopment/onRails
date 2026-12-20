import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3051 slice 2: build step 5 sends a builder to build/references/testing.md, "The step 5 cycle". That section now
// ends with a route: an ordinary bug that already has a reproducer reads the opening and the cycle, then stops; core
// logic or a hard test goes on to rules 2 to 6, and a convention's area to rule 8. The file's master is
// guide/testing.md (scripts/sync-copies.mjs), so all three must match. A shorter read must not lose the red and green
// steps, the public interface or the mock boundaries.
const MASTER = "guide/testing.md";
const SOURCE = ".agents/skills/build/references/testing.md";
const COPY = ".claude/skills/build/references/testing.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which a caller loading the reference read before the route.
const BEFORE_BYTES = 6297;

const text = read(SOURCE);
const bytes = (s) => Buffer.byteLength(s, "utf8");
// GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens.
const anchor = (h) => h.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
const sections = new Map(
  [...text.matchAll(/^## (.+)$/gm)].map((m, i, all) => [anchor(m[1]), text.slice(m.index, all[i + 1]?.index ?? text.length)]),
);
const opening = text.slice(0, text.indexOf("\n## ") + 1);
const cycle = sections.get("the-step-5-cycle") ?? "";
const route = cycle.split("\n").find((l) => l.startsWith("**Where to stop.**")) ?? "";
const links = (s) => [...s.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
const between = (from, to) => {
  const ids = [...sections.keys()];
  return ids.slice(ids.indexOf(from), ids.indexOf(to) + 1);
};
const body = (ids) => ids.map((id) => sections.get(id) ?? "").join("");
const coreIds = between("2-strict-redgreen-for-bugs-and-core-logic-not-for-everything", "6-each-test-would-fail-without-the-change");

test("AC-1913012-1: WHEN a bug already has a reproducer THEN the route stops after the cycle, with red, green, the public interface and the mock edges", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.equal(read(MASTER), text, `${SOURCE} is a synced copy of ${MASTER}`);
  // The route sits inside the section build step 5 names, so the caller meets it without reading further.
  assert.match(route, /^\*\*Where to stop\.\*\* A bug that already has a reproducer\? This section is the whole cycle: turn the reproducer into the red test through the public interface, then green, then refactor, and stop\./);
  for (const id of links(route)) assert.ok(sections.has(id), `the route's #${id} is a heading in the file`);
  // Red and green, in order, each with its condition.
  const steps = [
    "1. **Red.** Write the test for this check. Run it and watch it fail for the right reason: the assertion, not a typo or a missing import.",
    "2. **Green.** Write the least code that makes it pass. Nothing for the next check yet.",
    "3. **Refactor.** Tidy names and repeats while every test stays green. No new behaviour.",
  ];
  let at = 0;
  for (const s of steps) {
    const i = cycle.indexOf(s, at);
    assert.ok(i >= 0, `the cycle keeps, in order: ${s}`);
    at = i + s.length;
  }
  assert.ok(cycle.indexOf(route) > at, "the route comes after the steps it stops on");
  // The bug's own branch: a reproducing test first, small steps, the diagnose skill for finding it.
  assert.match(cycle, /\*\*A bug or core logic\*\* \(rule 2\): small steps, one small test per cycle\. A bug fix starts with a test that reproduces it \(the `diagnose` skill\)\./);
  // The public interface and the mock boundaries, explicit on the short path.
  assert.match(cycle, /Test behaviour through the public interface\. Mock only the edges: network, clock, randomness\. Use the memory fake, not mocks of your own code\./);
  assert.match(cycle, /Expected values come from the issue or a worked example, never recomputed the way the code computes them\./);
  assert.match(cycle, /No snapshot tests for logic\. Each test must fail without your change\./);
  assert.match(cycle, /a test whose title starts with the check's ID: `AC-12-2: WHEN a visitor is signed out THEN the list answers 401`\. One check per test\./);
});

test("AC-1913012-1: WHEN the route skips rules THEN the alternate paths reach them and every heading stays", () => {
  // The alternate path: core logic, mocks or snapshots in doubt go on to rules 2 to 6; a convention's area to rule 8.
  assert.deepEqual(links(route), ["2-strict-redgreen-for-bugs-and-core-logic-not-for-everything",
    "6-each-test-would-fail-without-the-change", "8-tests-the-conventions-need"]);
  assert.match(route, /Core logic, or unsure what to mock or whether a snapshot fits: read rules \[2\]\(#[^)]+\) to \[6\]\(#[^)]+\)\./);
  assert.match(route, /A change in a convention's area: \[rule 8\]\(#8-tests-the-conventions-need\)'s table\./);
  const core = body(coreIds);
  assert.match(core, /- \*\*every bug:\*\* first a test that reproduces it and fails, then the fix;/);
  assert.match(core, /For the database, use the module's in-memory repository fake, not mocks of each call\. Don't mock your own services or helpers\./);
  assert.match(core, /break the code on purpose for a moment: the test must go red/);
  assert.match(sections.get("8-tests-the-conventions-need") ?? "", /\| Money \| rounding/);
  // `test:e2e`'s platform meanings stay in the cycle (AC-2561-1).
  assert.match(cycle, /\*\*`test:e2e`\*\*.*a real browser for web, a simulator or device for mobile, the built app for desktop/);
  // Every section the file had before is still a heading, so links by anchor or "rule N" still land.
  assert.deepEqual([...sections.keys()], ["the-step-5-cycle", "1-tests-first-for-every-acceptance-check",
    "2-strict-redgreen-for-bugs-and-core-logic-not-for-everything", "3-test-behaviour-through-the-public-interface",
    "4-mock-only-at-the-edges", "5-no-snapshot-tests-for-logic", "6-each-test-would-fail-without-the-change",
    "7-never-weaken-a-test", "8-tests-the-conventions-need", "what-the-reviewer-checks"]);
  assert.match(text, /\[evidence\]\(evidence\.md\)/);
  assert.match(text, /\[app-conventions\.md\]\(app-conventions\.md\)/);
});

test("AC-1913012-2 support: WHEN replaying either path THEN it reads fewer UTF-8 bytes than the whole file did", () => {
  const bugRead = bytes(opening) + bytes(cycle);
  const coreRead = bugRead + bytes(body(coreIds));
  const areaRead = coreRead + bytes(sections.get("8-tests-the-conventions-need") ?? "");
  assert.ok(bugRead < BEFORE_BYTES, `a bug with a reproducer reads ${bugRead} B, under ${BEFORE_BYTES} B`);
  assert.ok(coreRead < BEFORE_BYTES, `core logic reads ${coreRead} B, under ${BEFORE_BYTES} B`);
  assert.ok(areaRead < BEFORE_BYTES, `core logic in a convention's area reads ${areaRead} B, under ${BEFORE_BYTES} B`);
});
