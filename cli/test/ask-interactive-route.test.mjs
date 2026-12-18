// #2553: standing rules 1 and 2 (ask three questions, give three options) live in `ask`'s "Asking the person", the
// interactive route below Full. AGENTS.md, loaded every session, only points there, so no questionnaire wording is
// always loaded. These tests resolve what an agent reads for one ambiguous request below Full and on Full.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const KITS = ["", "plugin/cli/kit/files/core/"];
const ASKS = [".agents/skills/ask/SKILL.md", ".claude/skills/ask/SKILL.md"];
/** Wording that calls for a question batch or an options list. */
const QUESTIONNAIRE = /three questions|recommended answer|three options|trade-offs/i;

/** The text of the `## heading` section of a markdown file, up to the next `## `. */
const section = (text, heading) => {
  const found = text.split(/^## /m).find((s) => s.startsWith(`${heading}\n`));
  assert.ok(found, `found ## ${heading}`);
  return found;
};
/** Standing rule `n` of an AGENTS.md. */
const rule = (agents, n) => {
  const found = section(agents, "Standing rules").split(/^(?=\d+\. )/m).find((r) => r.startsWith(`${n}. `));
  assert.ok(found, `standing rule ${n}`);
  return found;
};

/** What an agent reads for an unclear request: the always-loaded root, then the route rule 1 sends it to. */
function routes(kit, askPath) {
  const always = read(`${kit}CLAUDE.md`) + read(`${kit}AGENTS.md`);
  const asking = section(read(`${kit}${askPath}`), "Asking the person");
  const [interactive, onFull] = asking.split(/^On Full, /m);
  assert.ok(onFull, `${kit}${askPath}: "Asking the person" says what happens on Full`);
  const full = read(`${kit}.agents/skills/automation/references/full.md`);
  return { always, belowFull: always + interactive, onFull: always + `On Full, ${onFull}` + full };
}

test("AC-2553-1: WHEN the same ambiguous request is routed below Full and on Full THEN only the interactive route calls for a three-question batch with recommendations", () => {
  for (const kit of KITS) {
    for (const askPath of ASKS) {
      const where = `${kit}${askPath}`;
      const { always, belowFull, onFull } = routes(kit, askPath);
      assert.doesNotMatch(always, QUESTIONNAIRE, `${kit}AGENTS.md: no questionnaire wording is always loaded`);
      assert.match(belowFull, /Ask three questions at a time, each with your recommended answer\./, where);
      assert.match(belowFull, /\*\*Taste, scope or money\?\*\* Ask the open question first/, where);
      assert.match(belowFull, /Give three options with trade-offs and a recommendation\./, where);
      assert.match(belowFull, /research-lookup\.mjs/, where);
      assert.doesNotMatch(onFull.replace(always, ""), /Ask three questions|three options with trade-offs/, `${where}: Full asks no batch`);
      assert.match(onFull, /^On Full, the PM or CTO answers instead[^\n]*"AI pick, not reviewed"/m, where);
    }
  }
});

test("AC-2553-1: WHEN AGENTS.md is read THEN rules 1 and 2 point to ask's interactive route and keep their titles", () => {
  for (const kit of KITS) {
    const agents = read(`${kit}AGENTS.md`);
    assert.match(rule(agents, 1), /^1\. \*\*Don't assume\. Ask\.\*\*[^\n]*`ask`, "Asking the person"/, `${kit}AGENTS.md rule 1`);
    assert.match(rule(agents, 2), /^2\. \*\*Library first:\*\*[^\n]*research-lookup\.mjs[^\n]*`ask`, "Asking the person"/, `${kit}AGENTS.md rule 2`);
  }
});

test("#2553: every copy of AGENTS.md and the ask skill matches its master", () => {
  assert.equal(read("plugin/cli/kit/files/core/AGENTS.md"), read("AGENTS.md"));
  const master = read(ASKS[0]);
  for (const kit of KITS) for (const askPath of ASKS) assert.equal(read(`${kit}${askPath}`), master, `${kit}${askPath}`);
});
