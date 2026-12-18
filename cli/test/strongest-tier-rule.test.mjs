// #2554: rule 13 (ask before the strongest tier) lives in ask's agent-rules.md, loaded on demand. AGENTS.md, which
// every session loads at start, keeps only a link, and routing links to the same section.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const LINK = "agent-rules.md#strongest-tier";

const section = (text, heading) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `## ${heading} exists`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};
const bullet = (text, lead) => text.split("\n").find((line) => line.startsWith(`- **${lead}`)) ?? "";

test("AC-2554-1: WHEN a below-Full session has recorded consent and routes a second job THEN the on-demand rule reuses it, and startup holds only a link", () => {
  const startup = read("AGENTS.md");
  const rule13 = startup.split("\n").find((line) => line.startsWith("13. ")) ?? "";
  assert.ok(rule13.includes(`.agents/skills/ask/references/${LINK}`), "rule 13 links to the on-demand rule");
  for (const detail of ["ask_before_strongest", "**Strongest tier:**", "CTO job"]) {
    assert.ok(!startup.includes(detail), `startup instructions leave out the full rule: ${detail}`);
  }
  for (const detail of ["Below Full", "once per session", "Profile exception"]) {
    assert.ok(!rule13.includes(detail), `rule 13 leaves its details to the on-demand rule: ${detail}`);
  }
  assert.ok(read(".agents/skills/routing/SKILL.md").includes(`../ask/references/${LINK}`), "routing links to the same rule");

  const rule = section(read(".agents/skills/ask/references/agent-rules.md"), "Strongest tier");
  assert.match(rule, /Below Full, ask before using the strongest model tier, once per session/);

  // The profile exception is disabled (ask_before_strongest = true): only `= false` skips the question.
  assert.match(bullet(rule, "Skip the question"), /`ask_before_strongest = false`/);

  // First job: no answer recorded yet, so it asks and waits for a yes, then records it.
  const first = bullet(rule, "First job in the session");
  assert.match(first, /\*\*Strongest tier:\*\*/);
  assert.match(first, /Ask:.*start only on a yes/);
  assert.match(bullet(rule, "Write the answer down"), /`- \*\*Strongest tier:\*\* yes · <session> · <UTC time>`/);

  // Second job: the recorded yes is read and reused, with no second question.
  const later = bullet(rule, "Every later job in the session");
  assert.match(later, /read that line before you'd ask/);
  assert.match(later, /A yes covers the whole session and every CTO job in it/);
  assert.match(later, /never ask again in that session/);

  assert.match(bullet(rule, "On Full automation"), /use the current model, record it, and don't ask/);
});
