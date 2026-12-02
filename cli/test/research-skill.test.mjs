import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const skill = readFileSync(new URL("../../.agents/skills/research/SKILL.md", import.meta.url), "utf8").replaceAll("\r\n", "\n");

function steps(heading) {
  const section = skill.split(/^## /m).find((part) => part.startsWith(`${heading}\n`));
  assert.ok(section, `missing ${heading} section`);
  return section.trim().split(/\n(?=\d+\. )/).slice(1);
}

const main = steps("How");
const scan = steps("Competitor scan");

test("AC-1289-1: the skill resolves the destination before writes, including for a step 2 worker", () => {
  assert.match(main[0], /^0\. \*\*Choose where it goes\.\*\* Run `node \.agents\/skills\/research\/scripts\/research-library\.mjs destination <project dir>` before any research writes\./);
  assert.match(main[0], /Run this even if your brief starts at step 2\./);
  assert.match(scan[0], /^0\. \*\*Use step 0 above\.\*\*/);
});

test("AC-1289-2: the skill gives the setup step and waits on refusal, including on Full", () => {
  assert.match(main[0], /On failure, give the person the \*\*Setup step for you\*\* and wait\./);
  assert.match(main[0], /On Full, send an ℹ️ FYI that says only that private research waits on a setup step in the personal profile, with no library name, and wait\./);
  assert.match(main[0], /The setup message names the library: keep it out of FYIs, the board, project files, issues and the handoff to the CTO\. The person sees it by running the same command\./);
  assert.match(main[0], /Resume private research only after the command verifies the library\./);
});

test("AC-1289-1: the skill keeps project research write targets in repo mode", () => {
  assert.match(main[2], /In `private` mode, follow "Write directly to the library" .* before committing the brief or starting any helper\./);
  assert.match(main[2], /In `private` mode use the library's resolved paths in steps 3–5 and its index, checks and pull request in steps 6–8\./);
  assert.match(scan[0], /In `private` mode, prepare the library checkout and paths before starting\. Use them for all files in steps 5–6/);

  for (const step of [...main, ...scan]) {
    const sentences = step.split(/(?<=\.)(?:\*\*)?\s+/);
    for (const sentence of sentences.filter((text) => text.includes("docs/research/"))) {
      if (sentence === "Check `docs/research/README.md` for each named question.") continue;
      if (sentence === "**Check it:** `node .agents/skills/research/scripts/check-research.mjs docs/research/`.") continue;
      assert.match(sentence, /^In `repo` mode\b| in `repo` mode\.$/, sentence);
    }
  }
});

test("AC-1289-3: repo mode keeps main's step 1 reuse wording", () => {
  const reuse = main[1].match(/Reuse each [^\n]+?(?= \*\*Done when\*\*)/)?.[0];
  assert.ok(reuse, "step 1 must say how to reuse a current dossier");
  assert.deepEqual(reuse.split(" In `private` mode, "), [
    "Reuse each `current` dossier and finish that question here.",
    "its handoff follows step 10.",
  ]);
});

test("AC-1289-1: the library pull request link stays out of the FYI, the board, project files and the CTO handoff", () => {
  const library = readFileSync(new URL("../../.agents/skills/research/references/library.md", import.meta.url), "utf8");
  assert.match(library, /On Full, it stays open for the person, who finds it in the library\. In `private` mode its link goes nowhere else: not in an FYI, the board, an issue, a project file or the handoff to the CTO\./);
  assert.doesNotMatch(library, /link in the conversation only/);
  assert.doesNotMatch(library, /FYI lists it/);
});

test("AC-1289-1: a private-mode competitor scan never uses kickoff/research/, before git init too", () => {
  const idea = readFileSync(new URL("../../.agents/skills/idea/SKILL.md", import.meta.url), "utf8");
  assert.match(scan[0], /Only `repo` mode uses `kickoff\/research\/` before the repo exists\. In `private` mode nothing goes under `kickoff\/research\/`, before or after `git init`\./);
  assert.doesNotMatch(scan[0], /keep using `kickoff\/research\/`/);
  assert.match(idea, /in `repo` mode at `kickoff\/research\/competitors\.md`, in `private` mode in the private library/);
});

test("AC-1289-1: /idea and /join create a project research index only in repo mode", () => {
  const idea = readFileSync(new URL("../../.agents/skills/idea/SKILL.md", import.meta.url), "utf8");
  const join = readFileSync(new URL("../../.agents/skills/join/SKILL.md", import.meta.url), "utf8");
  assert.match(idea, /plus, in `repo` mode, `kickoff\/research\/README\.md` from `templates\/research-index\.md`, so the first dossier has a home\. With `\[research\] location = "private"` there is no project research index\./);
  assert.match(idea, /pyramid, state and, in `repo` mode, `research\/README\.md`\./);
  assert.match(join, /- in `repo` mode only, `docs\/research\/README\.md`, from `templates\/research-index\.md`/);
  assert.match(join, /`docs\/map\.md`, `docs\/state\.md` and, in `repo` mode, `docs\/research\/README\.md` exist/);
});
