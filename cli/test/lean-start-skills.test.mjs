// Tests for AGENTS.md's Skills section (#2740, slice 2): both targets load AGENTS.md at start (CLAUDE.md imports it), so
// the section drops its redundant routing pointer and keeps the /new trigger, the skill path, the three-skill limit and
// the docs index.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { measureTarget, TARGETS } from "../../scripts/lean/context-size.mjs";
import { sections } from "../../.agents/skills/ask/scripts/reload-rules.mjs";
import { put, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const AGENTS = readFileSync(`${ROOT}AGENTS.md`, "utf8");

// The Skills section on aimain before #2740, the "without this edit" side of the pair.
const BEFORE_SKILLS = `
Open named \`.agents/skills/<name>/SKILL.md\` files. Load an issue's \`Skills:\` (up to three), its \`Docs:\` ([index](.agents/docs/README.md)) and the references their index names. See \`writing-for-agents\` and \`guide/README.md\`.

| The person types | When |
|---|---|
| \`/new\` | Requesting a change |

`;

/** AGENTS.md with its Skills section body replaced by `body`. */
function withSkills(text, body) {
  const current = sections(text).get("Skills");
  assert.ok(current !== undefined, "AGENTS.md has a Skills section");
  return text.replace(`## Skills\n${current}`, `## Skills\n${body}`);
}

/** A scratch kit whose two targets load `agents` at start: Codex directly, Claude Code through CLAUDE.md's import. */
function kit(agents) {
  const root = tmp("onrails-start-skills-");
  put(root, "AGENTS.md", agents);
  put(root, "CLAUDE.md", "@AGENTS.md\n");
  return root;
}

const instructionBytes = (root, target) => measureTarget(root, target).parts.find((p) => p.part === "instructions").bytes;

test("AC-12182002-1: WHEN the same checkout is measured with and without this edit THEN AGENTS.md contributes fewer UTF-8 bytes to startup on each host", () => {
  const before = kit(withSkills(AGENTS, BEFORE_SKILLS));
  const after = kit(AGENTS);
  const targets = Object.keys(TARGETS);
  assert.deepEqual(targets, ["claude-code", "codex"]);
  for (const target of targets) {
    const [was, now] = [instructionBytes(before, target), instructionBytes(after, target)];
    assert.ok(was > 0 && now > 0, `${target} loads AGENTS.md in both kits`);
    assert.ok(now < was, `${target}: ${now} B after is not under ${was} B before`);
  }
  // A saving on one host only would leave the other unchanged: both drop by the same amount.
  const saved = targets.map((t) => instructionBytes(before, t) - instructionBytes(after, t));
  assert.equal(new Set(saved).size, 1, `uneven savings ${saved}`);
});

/** The Skills items a session needs, each with the pattern that finds it in the section. */
const REQUIRED = [
  { name: "the /new trigger", pattern: /^\| The person types \| When \|\n\|---\|---\|\n\| `\/new` \| .+ \|$/m },
  { name: "the skill path", pattern: /`\.agents\/skills\/<name>\/SKILL\.md`/ },
  { name: "the three-skill limit", pattern: /`Skills:` \(up to three\)/ },
  { name: "the docs index", pattern: /`Docs:` \(\[index\]\(\.agents\/docs\/README\.md\)\)/ },
  { name: "the references lookup", pattern: /the references their index names/ },
];

/** The required items missing from a Skills section body, by name. */
const missing = (body) => REQUIRED.filter((item) => !item.pattern.test(body)).map((item) => item.name);

test("AC-12182002-2: WHEN the revised AGENTS.md is read THEN it still includes the /new trigger, skill path and docs index", () => {
  const body = sections(AGENTS).get("Skills");
  assert.deepEqual(missing(body), []);
  for (const [, target] of body.matchAll(/\]\(([^)]+)\)/g)) assert.ok(existsSync(`${ROOT}${target}`), `${target} exists`);
  assert.ok(existsSync(`${ROOT}.agents/skills/new/SKILL.md`), "the /new skill exists at the skill path");
  // The kit installs the same text.
  assert.equal(readFileSync(`${ROOT}plugin/cli/kit/files/core/AGENTS.md`, "utf8"), AGENTS);
});

test("AC-12182002-2: WHEN an entry is dropped from the Skills section THEN the check catches it", () => {
  const body = sections(AGENTS).get("Skills");
  assert.deepEqual(missing(body.replace(/\| `\/new` \|.*\n/, "")), ["the /new trigger"]);
  assert.deepEqual(missing(body.replace("`.agents/skills/<name>/SKILL.md`", "skill")), ["the skill path"]);
  assert.deepEqual(missing(body.replace(" (up to three)", "")), ["the three-skill limit"]);
  assert.deepEqual(missing(body.replace("([index](.agents/docs/README.md))", "")), ["the docs index"]);
});
