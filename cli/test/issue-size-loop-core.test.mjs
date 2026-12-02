// The loop core's lower size limit (#1265, decision 1265-1): an issue whose Modules line names a loop-core path splits
// at 500 changed lines. Every other issue, and one with no Modules line, keeps the 1,000 limit and today's messages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkSizes, loopCorePath } from "../../.agents/skills/issues/scripts/check-issue-size.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const check = (modules, size) =>
  checkSizes([{ number: 12, title: "Step", body: `## Goal\n\n${modules === null ? "" : `- **Modules:** ${modules}\n`}Size: ${size} · files\n` }]);
const over1000 = (n) => [`#12 Step: the estimate is ${n} lines, 1,000 or more. Split it into child issues, or write \`Size: exception: <reason>\`.`];

const CORE = [
  "`.agents/skills/ask/scripts/trust.mjs`", ".agents/skills/ask/scripts/trust-io.mjs", ".agents/skills/ask/scripts/preflight.mjs",
  ".agents/skills/ask/scripts/procs-store.mjs", ".agents/skills/coordinate/scripts/gate.mjs", ".agents/skills/coordinate/scripts/",
  ".agents/skills/pr-review/scripts/check-review.mjs", "cli/src", "./cli/src/trust.mjs", "coordinate/scripts/overlap.mjs",
];
// Near misses: prose that mentions the core, a docs or skill-text file, and look-alike paths.
const NOT_CORE = [
  "docs/coordinate.md", "the coordinate and review scripts", ".agents/skills/coordinate/SKILL.md", ".agents/skills/pr-review/SKILL.md",
  ".agents/skills/ask/scripts/trustworthy.mjs", ".agents/skills/ask/scripts/voice.mjs", "cli/srcx/a.mjs", "cli/test/trust.test.mjs",
  "docs/cli/src/notes.md", ".agents/skills/issues/scripts/check-gate-acs.mjs",
];

test("AC-1265-1: WHEN the Modules line names a loop-core path and the Size is 500 or more THEN the check says split it at 500", () => {
  for (const path of CORE) {
    for (const [size, n] of [["500 lines", "500"], ["about 800 lines", "800"], ["1,200 lines", "1,200"]]) {
      const named = path.replace(/[`]/g, "").replace(/^\.\//, "").replace(/\/$/, "");
      assert.deepEqual(check(`docs/x.md, ${path}`, size), [`#12 Step: the estimate is ${n} lines, 500 or more for a loop-core issue (its Modules line names \`${named}\`). Split it into child issues, or write \`Size: exception: <reason>\`.`], path);
    }
  }
});

test("AC-1265-2: WHEN the Modules line names a loop-core path and the Size is under 500 THEN the check passes as before", () => {
  for (const path of CORE) {
    assert.deepEqual(check(path, "about 499 lines"), [], path);
    assert.deepEqual(check(path, "about 1,500 lines · exception: a mechanical rename"), [], path);
  }
});

test("AC-1265-3: WHEN no path on the Modules line is loop core THEN the 1,000 limit and today's messages are unchanged", () => {
  for (const path of NOT_CORE) {
    assert.equal(loopCorePath(`Modules: ${path}, and its synced copies`), null, path);
    assert.deepEqual(check(path, "about 999 lines"), [], path);
    assert.deepEqual(check(path, "1,200 lines"), over1000("1,200"), path);
  }
});

test("AC-1265-4: WHEN an issue has no Modules line THEN the check behaves as on main", () => {
  assert.deepEqual(check(null, "about 999 lines"), []);
  assert.deepEqual(check(null, "1,200 lines"), over1000("1,200"));
  // A loop-core path outside a Modules line, or in a comment, a fence or a quote, isn't one.
  const hidden = "Touches cli/src.\n<!-- Modules: cli/src -->\n```\nModules: cli/src\n```\n> Modules: cli/src\nSize: about 800 lines · cli/src\n";
  assert.equal(loopCorePath(hidden), null);
  assert.deepEqual(checkSizes([{ number: 12, title: "Step", body: hidden }]), []);
  const template = read(".agents/skills/issues/templates/slice.md").replace(/^\*\*Size:\*\*.*$/m, "**Size:** about 800 lines · x");
  assert.deepEqual(checkSizes([{ number: 12, title: "Step", body: template }]), []);
});

test("AC-1265-1: WHEN issues sizes a step THEN step 6 gives the loop core's limit and the decision", () => {
  const skill = read(".agents/skills/issues/SKILL.md");
  assert.match(skill, /Modules line names a loop-core path.*about 200.*split at 500.*decision 1265-1/s);
  assert.match(read("docs/decisions/1265-1.md"), /^# Decision 1265-1[\s\S]*thats fine to do for now, the research will surely adjust it[\s\S]*\*\*Originator:\*\* person/);
});
