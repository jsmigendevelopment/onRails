// #2546: naming lives inside /idea. Step 5 loads idea's references/naming.md, no separate `name` skill is advertised,
// and the setup helpers stay at .agents/skills/name/scripts/. The lookup below only reads files: it runs no helper,
// calls no network and checks the repo's two targets plus the plugin's kit copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const TARGETS = { "claude-code": ".claude/skills", codex: ".agents/skills" };
const KIT = "plugin/cli/kit/files/core";
const STEP = /^5\. \*\*Intermission: name it and make the repo,\*\*.*$/m;
// Wording that sends an agent to a standalone `name` skill.
const STALE = /Open `name`|the `name` skill|`name` (?:step|starts|moves|writes|asks)/;
const HELPER = /\.agents\/skills\/[\w./-]+\.mjs/g;

/** A writer of files under `root`. */
const writer = (root) => (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

/** Skill files under `skills`, as paths relative to it. */
const markdown = (skills) => readdirSync(skills, { recursive: true }).map((p) => p.replaceAll("\\", "/")).filter((p) => p.endsWith(".md"));

/** What a session finds when a pitch reaches naming in `root` with skills in `skills`: the guidance file and every problem. */
function namingLookup(root, skills) {
  const problems = [];
  const dir = join(root, skills);
  if (existsSync(join(dir, "name", "SKILL.md"))) problems.push(`stale standalone entry: ${skills}/name/SKILL.md`);
  for (const path of markdown(dir)) {
    const text = readFileSync(join(dir, path), "utf8");
    if (/^---\r?\nname: name\r?\n/.test(text)) problems.push(`stale standalone entry: ${skills}/${path} advertises a name skill`);
    if (STALE.test(text)) problems.push(`stale standalone entry: ${skills}/${path} sends naming to a name skill`);
  }
  const step = readFileSync(join(dir, "idea", "SKILL.md"), "utf8").match(STEP)?.[0] ?? "";
  const ref = step.match(/`(references\/[\w-]+\.md)`/)?.[1];
  const guidance = ref ? join(dir, "idea", ref) : null;
  if (!guidance || !existsSync(guidance)) return { guidance: null, problems: [...problems, `idea step 5 names no naming guidance that exists: ${ref ?? "none"}`] };
  for (const helper of new Set(readFileSync(guidance, "utf8").match(HELPER) ?? [])) {
    if (!existsSync(join(root, helper))) problems.push(`broken setup-helper reference: ${helper}`);
  }
  return { guidance, problems };
}

for (const [target, skills] of Object.entries(TARGETS)) {
  test(`AC-121802-1: WHEN a sample pitch reaches naming on ${target} THEN idea resolves the naming guidance with no separate name skill`, () => {
    for (const root of [REPO, join(REPO, KIT)]) {
      const { guidance, problems } = namingLookup(root, skills);
      assert.deepEqual(problems, [], root);
      const text = readFileSync(guidance, "utf8");
      assert.match(text, /Suggest 5–7 names/);
      assert.match(text, /node \.agents\/skills\/name\/scripts\/setup-github\.mjs/);
      assert.equal(text, readFileSync(join(REPO, ".agents/skills/idea/references/naming.md"), "utf8"), `${root} ${skills}`);
    }
  });
}

test("AC-121802-1: the lookup catches a stale standalone entry and a broken setup-helper reference", () => {
  const root = tmp();
  const put = writer(root);
  const idea = readFileSync(join(REPO, ".agents/skills/idea/SKILL.md"), "utf8");
  const naming = readFileSync(join(REPO, ".agents/skills/idea/references/naming.md"), "utf8");
  put(".agents/skills/idea/SKILL.md", idea);
  put(".agents/skills/idea/references/naming.md", naming);
  put(".agents/skills/name/scripts/setup-github.mjs", "");
  assert.deepEqual(namingLookup(root, ".agents/skills").problems, []);

  put(".agents/skills/name/SKILL.md", "---\nname: name\ndescription: Use to name a new app.\n---\n");
  put(".agents/skills/wireframes/SKILL.md", "Before the repo exists, write to `kickoff/`. `name` moves it.\n");
  assert.deepEqual(namingLookup(root, ".agents/skills").problems.sort(), [
    "stale standalone entry: .agents/skills/name/SKILL.md",
    "stale standalone entry: .agents/skills/name/SKILL.md advertises a name skill",
    "stale standalone entry: .agents/skills/wireframes/SKILL.md sends naming to a name skill",
  ]);

  const fresh = tmp();
  const putFresh = writer(fresh);
  putFresh(".agents/skills/idea/SKILL.md", idea);
  putFresh(".agents/skills/idea/references/naming.md", naming);
  assert.deepEqual(namingLookup(fresh, ".agents/skills").problems, ["broken setup-helper reference: .agents/skills/name/scripts/setup-github.mjs"]);

  putFresh(".agents/skills/idea/SKILL.md", idea.replace("references/naming.md", "references/missing.md"));
  assert.deepEqual(namingLookup(fresh, ".agents/skills").problems, ["idea step 5 names no naming guidance that exists: references/missing.md"]);
});
