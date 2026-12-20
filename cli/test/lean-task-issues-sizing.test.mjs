import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3090 slice 2: the size check refused a Size line. The agent reads the check's message, then issues' step 6, which
// loads references/sizing.md. A shorter reference must keep the accepted format, the scoring guide and the check as
// the source of the thresholds, with every example row, while dropping the load condition and steps the entry holds.
const SKILL = ".agents/skills/issues";
const SOURCE = `${SKILL}/references/sizing.md`;
const COPY = ".claude/skills/issues/references/sizing.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The whole reference on 42d8d9313 and on the aimain base of this slice.
const BEFORE_BYTES = 2800;

const text = read(SOURCE);
const entry = read(`${SKILL}/SKILL.md`);
const step6 = entry.slice(entry.indexOf("6. **Complexity and size.**"), entry.indexOf("\n7. ", entry.indexOf("6. **Complexity and size.**")));

test("AC-1913202-1: WHEN the size checker rejects a Size line THEN the route reaches the reference and it keeps the accepted format, scoring guide and source of the thresholds", async () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The route: step 6 runs the check and, on a refusal, loads this file; the index row names both needs.
  assert.match(step6, /It refused a line\? Load `references\/sizing\.md`, fix the line or split the issue, and run it again\./);
  assert.match(step6, /Scoring one\? `references\/sizing\.md` has the score bands\./);
  assert.match(step6, /Score the hardest part, not the line count\./, "the scoring rule the reference no longer repeats stays in step 6");
  assert.match(entry, /^\| `references\/sizing\.md` \| Step 6: scoring an issue's complexity, or correcting a Size line the check refused\. \|$/m);

  // The source of the thresholds: the check, by a path that resolves from the skill, and the names it defines.
  assert.match(text, /^`scripts\/check-issue-size\.mjs` wins over this page: its `ESTIMATE` shape, `LIMIT`, `LOOP_CORE_LIMIT`, `PLAN_TARGET` and `LOOP_CORE` list set the thresholds\.$/m);
  assert.ok(existsSync(new URL(`../../${SKILL}/scripts/check-issue-size.mjs`, import.meta.url)), "the check resolves from the skill");
  const check = await import(new URL(`../../${SKILL}/scripts/check-issue-size.mjs`, import.meta.url));
  for (const name of ["LIMIT", "LOOP_CORE_LIMIT", "PLAN_TARGET", "LOOP_CORE"]) assert.ok(name in check, `the check exports ${name}`);
  assert.equal(check.LIMIT, 1000);
  assert.equal(check.LOOP_CORE_LIMIT, 500);
  assert.equal(check.PLAN_TARGET, 700);

  // The scoring guide: all four bands.
  const bands = text.split("\n## Scoring complexity\n")[1]?.split("\n## ")[0];
  assert.ok(bands, "sizing.md keeps its scoring section");
  for (const band of ["| 1–2 | Copy, styling or config.", "| 3–4 | One screen, form or endpoint", "| 5–7 | A new module end to end", "| 8–10 | Several modules, a new outside service, a data migration, or something the repo has never done. Split it. |"]) {
    assert.ok(bands.includes(band), `the scoring guide keeps ${band}`);
  }

  // The accepted format, with every qualifier and the one-total rule.
  assert.match(text, /^Write one total, like `Size: about 600 lines · <files or modules>`: an optional "about", "~", "roughly" or "up to"; one number or a range, each with an optional `k` \(`1\.2k`, `600-700`\); then "lines" or "loc"\. Tests count: add them into the one total, never as a second number after a `·`\.$/m);

  // The correction and its done condition.
  const fix = text.split("\n## Correcting a refused line\n")[1];
  assert.ok(fix, "sizing.md keeps its correction section");
  assert.match(fix, /The check's message names the issue and the gap\./);
  assert.match(fix, /Fix the line to one total in the shape above, or split the issue into child issues, each with its own Size line\./);
  assert.match(fix, /Run the check again\. \*\*Done when\*\* it exits 0\./);

  assert.ok(bytes(text) < BEFORE_BYTES, `sizing.md is ${bytes(text)} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913202-1: WHEN the reference is trimmed THEN every example row, the loop-core rules and the decision link survive", () => {
  const sizeRows = [
    "| `Size: about 400 lines · cli/test` | passes |",
    "| `Size: roughly 1.2k lines · cli/src` | fails: 1,000 or more, so split it |",
    "| `Size: 800 lines · skills` | passes, with a warning over 700 |",
    "| `Size: 300 lines · tests: about 200` | fails: a second estimate after a `·` |",
    "| `Size: big` | fails: no estimate it can read |",
    "| `Size: exception: n/a` | fails: no reason (a placeholder counts as none) |",
    "| `Size: about 2,400 lines · exception: a mechanical rename across every module` | passes |",
    "| `Size: split into #12, #13` | passes while #12 and #13 are open and the parent isn't ready |",
    "| `- **Modules:** cli/src/doctor.mjs` | `Size: about 600 lines · cli/src` | fails: loop core splits at 500, and it names `cli/src/doctor.mjs` |",
    "| `- **Modules:** cli/src/doctor.mjs` | `Size: about 200 lines · cli/src` | passes |",
    "| `- **Modules:** .agents/skills/coordinate/SKILL.md` | `Size: about 600 lines · skill text` | passes: skill text keeps 400 and 1,000 |",
  ];
  for (const row of sizeRows) assert.ok(text.includes(`\n${row}\n`), `sizing.md keeps the example ${row}`);
  assert.match(text, /A path matches from its start, with or without `\.agents\/skills\/`\. Prose, a skill's text or a look-alike path never matches \(decision 1265-1\)\./);
  assert.ok(!text.includes("Load at step 6"), "the reference does not restate the entry's load condition");
});

test("AC-1913202-2: WHEN replaying the correction and the scoring route THEN the required reading is smaller and both routes still reach the guide", () => {
  // Both routes read the issues entry (unchanged) and then the whole reference: only the reference's bytes change.
  const reading = bytes(entry) + bytes(text);
  assert.ok(reading < bytes(entry) + BEFORE_BYTES, `entry + sizing.md is ${reading} B, under ${bytes(entry) + BEFORE_BYTES} B`);
  for (const need of ["scoring an issue's complexity", "correcting a Size line the check refused"]) {
    assert.ok(entry.includes(`Step 6: ${need}`) || entry.includes(need), `the index still routes ${need} to sizing.md`);
  }
});
