// Tests for the AGENTS.md Skills section (#2740, slice 2): both targets load AGENTS.md before the first turn, so the
// section drops its redundant routing text and keeps the /new trigger, the skill path, the three-skill limit and the
// docs index.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { measureTarget, TARGETS } from "../../scripts/lean/context-size.mjs";
import { put, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const AGENTS = readFileSync(`${ROOT}AGENTS.md`, "utf8");

// The Skills section's text on aimain d595d40, the "without this edit" side of the pair.
const BEFORE_SECTION = `## Skills

Open named \`.agents/skills/<name>/SKILL.md\` files. Load an issue's \`Skills:\` (up to three), its \`Docs:\` ([index](.agents/docs/README.md)) and the references their index names. See \`writing-for-agents\` and \`guide/README.md\`.

| The person types | When |
|---|---|
| \`/new\` | Requesting a change |
`;

/** AGENTS.md's `## <name>` section, up to the next heading. */
const section = (text, name) => text.split(`\n## ${name}\n`)[1]?.split("\n## ")[0] ?? "";

/** A scratch kit both targets read: CLAUDE.md imports AGENTS.md, as the kit ships it. */
function kit(agents) {
  const root = tmp("onrails-start-skills-");
  put(root, "AGENTS.md", agents);
  put(root, "CLAUDE.md", "@AGENTS.md\n");
  return root;
}

const instructionBytes = (root, target) => measureTarget(root, target).parts.find((p) => p.part === "instructions").bytes;

test("AC-12182002-1: WHEN the same checkout is measured with and without this edit THEN AGENTS.md contributes fewer UTF-8 bytes to startup on each host", () => {
  const now = `## Skills\n${section(AGENTS, "Skills")}`;
  assert.ok(AGENTS.includes(now) && now !== BEFORE_SECTION, "the Skills section was edited");
  const before = kit(AGENTS.replace(now, BEFORE_SECTION));
  const after = kit(AGENTS);
  const targets = Object.keys(TARGETS);
  assert.deepEqual(targets, ["claude-code", "codex"]);
  for (const target of targets) {
    const [was, is] = [instructionBytes(before, target), instructionBytes(after, target)];
    assert.ok(is > 0 && was > 0, `${target} reads AGENTS.md in both kits`);
    assert.ok(is < was, `${target}: ${is} B after is not under ${was} B before`);
  }
  // A saving on one host only would leave the other unchanged: both drop by the same amount.
  const saved = targets.map((t) => instructionBytes(before, t) - instructionBytes(after, t));
  assert.equal(new Set(saved).size, 1, `uneven savings ${saved}`);
});

test("AC-12182002-2: WHEN the revised AGENTS.md is read THEN it still includes the /new trigger, skill path and docs index", () => {
  for (const text of [AGENTS, readFileSync(`${ROOT}plugin/cli/kit/files/core/AGENTS.md`, "utf8")]) {
    const skills = section(text, "Skills");
    assert.match(skills, /`\.agents\/skills\/<name>\/SKILL\.md`/, "the skill path");
    assert.match(skills, /`Skills:` \(up to three\)/, "the three-skill limit");
    assert.match(skills, /`Docs:` \(\[index\]\(\.agents\/docs\/README\.md\)\)/, "the docs index");
    assert.match(skills, /the references they name/, "the references lookup");
    assert.match(skills, /^\| The person types \| When \|\n\|---\|---\|\n\| `\/new` \| .+ \|$/m, "the /new trigger");
  }
  assert.ok(existsSync(`${ROOT}.agents/docs/README.md`), "the docs index exists");
  assert.ok(existsSync(`${ROOT}.agents/skills/new/SKILL.md`), "/new's skill exists at the skill path");
});
