// Tests for #2680: issues keeps a short Recipes trigger at step 12 and loads the recipe-to-library mapping from
// references/recipes.md only when an issue uses a default library. The recipe trigger, the three-skill limit and the
// first-use dependency rule stay inline, every step stays in the entry file, and both installed mirrors resolve the link.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/issues", ".claude/skills/issues"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The entry file's UTF-8 bytes on aimain before #2680, on both mirrors.
const BYTES_BEFORE = 15032;
// Each default library's recipe, as the stack pack names its recipe files.
const RECIPES = ["form", "table", "charts", "markdown", "highlight", "virtual", "hotkeys", "start", "router", "query"];

// Local fixture: two issues a CTO writes. Only the second uses a default library.
const FIXTURE = [
  { name: "kit-only text change", libraries: [] },
  { name: "issue using a default library", libraries: ["a data grid"] },
];

/** The `| \`references/...\` | Load when |` rows of a skill's References table. */
function referenceRows(skill) {
  const table = skill.slice(skill.indexOf("\n## References"));
  assert.ok(table.length > 1, "the skill has a References table");
  return [...table.matchAll(/^\| `(references\/[^`]+)` \| ([^|]+) \|$/gm)].map(([, file, when]) => ({ file, when }));
}

/** Step 12 of the entry file, up to step 13. */
function step12(skill) {
  const start = skill.indexOf("12. **Recipes line:**");
  assert.ok(start >= 0, "step 12 keeps its Recipes trigger");
  return skill.slice(start, skill.indexOf("\n13. ", start));
}

/** The references an issue loads while step 12 runs: the rows that fire for it. */
function loadsAtStep12(mirror, issue) {
  const skill = read(`${mirror}/SKILL.md`);
  return referenceRows(skill)
    .filter((r) => /^Step 12:/.test(r.when) && /default libraries/.test(r.when) && issue.libraries.length > 0)
    .map((r) => r.file);
}

/** The relative targets (no fragment) of the inline links in `text`, outside code fences and inline code. */
function relativeLinks(text) {
  const prose = text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
  return [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1].split("#")[0])
    .filter((target) => target && !/^[a-z][a-z0-9+.-]*:/i.test(target));
}

test("AC-2680-1: WHEN the installed issues instructions are followed for a kit-only text change and for an issue using a default library THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const [kitOnly, library] = FIXTURE.map((issue) => loadsAtStep12(mirror, issue));
    assert.deepEqual(kitOnly, [], `${mirror}: ${FIXTURE[0].name} loads nothing at step 12`);
    assert.deepEqual(library, ["references/recipes.md"], `${mirror}: ${FIXTURE[1].name} loads the recipe reference`);

    // Both paths: every step stays in the entry file, in order.
    let at = 0;
    for (let n = 1; n <= 13; n++) {
      const next = skill.indexOf(`\n${n}. **`, at);
      assert.ok(next > at, `${mirror}: step ${n} stays inline`);
      at = next;
    }
    // Step 12 keeps the trigger, the separate three-skill limit and the first-use dependency check.
    const step = step12(skill);
    assert.ok(step.includes("when the work needs one of the kit's default libraries"), `${mirror}: the trigger`);
    assert.ok(step.includes("`Recipes:` line"), `${mirror}: names the Recipes line`);
    assert.ok(step.includes("They don't count toward the three skills."), `${mirror}: the three-skill limit`);
    assert.ok(step.includes("The first issue that needs one also installs it (add `dependencies` to its `Skills:` line); nothing is installed before that."),
      `${mirror}: the first-use dependency check`);
    assert.ok(step.includes("`references/recipes.md`"), `${mirror}: step 12 points at the reference`);
    assert.ok(skill.includes("11. **Skills line:** `build`, plus at most two more, named exactly."), `${mirror}: the three-skill limit itself`);

    // The reference maps every default library to its recipe, with the same two rules.
    const reference = read(`${mirror}/references/recipes.md`);
    for (const name of RECIPES) {
      assert.ok(reference.includes(`\`${name}\``), `${mirror}: the reference maps ${name}`);
      const recipe = join(ROOT, ".agents/skills/stack-tanstack-start/references/tanstack", `${name}.md`);
      assert.ok(existsSync(recipe), `${name}: its recipe file exists`);
    }
    assert.ok(reference.includes("a data grid"), `${mirror}: the reference names the fixture's library`);
    assert.ok(reference.includes("recipes don't count toward the three skills"), `${mirror}: the reference repeats the limit`);
    assert.ok(reference.includes("add `dependencies` to its `Skills:` line"), `${mirror}: the reference repeats the install rule`);
  }
});

test("AC-2680-1: WHEN the entry file is read THEN it holds no inline copy of the mapping, its links resolve and it is smaller, on both mirrors", () => {
  const [master, copy] = MIRRORS.map((m) => read(`${m}/SKILL.md`));
  assert.equal(copy, master, "the mirrors are in sync");
  assert.equal(read(`${MIRRORS[1]}/references/recipes.md`), read(`${MIRRORS[0]}/references/recipes.md`));
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    for (const moved of ["`highlight`", "`hotkeys`", "`virtual`", "(a data grid)", "URL-state"]) {
      assert.ok(!skill.includes(moved), `${mirror}: ${moved} lives only in the reference`);
    }
    for (const { file } of referenceRows(skill)) {
      assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
      assert.equal(dirname(file), "references");
    }
    const file = resolve(ROOT, mirror, "references/recipes.md");
    const dead = relativeLinks(readFileSync(file, "utf8")).filter((t) => !existsSync(resolve(dirname(file), t)));
    assert.deepEqual(dead, [], `${mirror}/references/recipes.md: every relative link resolves`);
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE} B`);
  }
});
