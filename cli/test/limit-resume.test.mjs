// #363, #692, #1098: after a restart the loop resumes its own stopped helpers before new work, from the resume note,
// which names each in-flight helper session. Text tests on coordinate's Rules, in the master and in each synced copy.
// #1098 took the usage-limit trigger out: the restart rule no longer depends on why the session ended.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { coordinateText } from "./coordinate-text.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const COPIES = [".agents/skills", ".claude/skills", "plugin/cli/kit/files/core/.agents/skills"];
const sentences = (s) => s.split(/(?<=[.:?!])\s+(?=[A-Z`*])/);

/** The restart rule, from coordinate's Rules section. */
function restartRule(base) {
  const text = coordinateText(`${base}/coordinate`);
  const section = text.slice(text.indexOf("\n## Rules"), text.indexOf("\n## References"));
  return section.split("\n").find((l) => l.startsWith("- **After a restart**"));
}

for (const base of COPIES) {
  test(`AC-1098-5: WHEN coordinate's rules are read in ${base} THEN after a restart the loop lists its child sessions and resumes each failed one before new work (AC-363-1)`, () => {
    const rule = restartRule(base);
    assert.ok(rule, "the after-a-restart rule");
    assert.match(rule, /read the resume note in `docs\/state\.md` \(or the live thread\)/);
    assert.match(rule, /list this session's child sessions/);
    assert.match(rule, /whose last turn failed/);
    assert.match(rule, /send it a message to carry on its brief/);
    assert.match(rule, /start a fresh one if it can't resume/);
    assert.match(rule, /before (?:you )?pick(?:ing)? (?:any )?new work/);
    assert.doesNotMatch(rule, /another account/, "never a way to move work to another account");
    assert.doesNotMatch(rule, /usage|limit/i, "a restart never depends on usage");
  });

  test(`AC-1098-5: WHEN coordinate's rules are read in ${base} THEN the resume note names each in-flight helper session by id and branch (AC-692-1)`, () => {
    const rule = restartRule(base);
    const named = sentences(rule).find((s) => /by id and branch/.test(s));
    assert.ok(named, "a sentence names the sessions in the note");
    assert.match(named, /Name each in-flight helper session/);
    assert.match(named, /lists no child sessions of its own/);
    assert.match(named, /the only place that says which/);
    const missing = sentences(rule).find((s) => /the list doesn't show/.test(s));
    assert.ok(missing, "a sentence covers a session the note names that the list lacks");
    assert.match(missing, /start a fresh one on its branch/);
  });
}
