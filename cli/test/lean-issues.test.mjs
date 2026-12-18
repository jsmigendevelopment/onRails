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

// Tests for #2737 slice 3: the local-mode walkthrough (the docs/issues filename, a ready child, a split parent's
// status and the later move to GitHub) moves to references/local-issues.md. The entry file keeps the one-issue rule,
// the readiness requirements and the local-mode trigger.
// The entry file's UTF-8 bytes on aimain before #2737 slice 3, on both mirrors.
const BYTES_BEFORE_LOCAL = 14912;
const LOCAL = "references/local-issues.md";

/** The `## No GitHub yet?` section of the entry file, up to the next heading. */
function noGitHubSection(skill) {
  const start = skill.indexOf("\n## No GitHub yet?");
  assert.ok(start >= 0, "the entry file keeps its local-mode heading");
  const end = skill.indexOf("\n## ", start + 1);
  return skill.slice(start, end < 0 ? undefined : end);
}

test("AC-12181913-1: WHEN the writer switches to local mode THEN the installed skill points to the docs/issues filename, child readiness and parent status example and later move to GitHub", () => {
  assert.equal(read(`${MIRRORS[1]}/${LOCAL}`), read(`${MIRRORS[0]}/${LOCAL}`), "the reference mirrors are in sync");
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    // The trigger points at the reference, and the References table indexes it for the same case.
    assert.ok(noGitHubSection(skill).includes(`\`${LOCAL}\``), `${mirror}: the local-mode section points at the reference`);
    const row = referenceRows(skill).find((r) => r.file === LOCAL);
    assert.ok(row && /No GitHub remote/.test(row.when), `${mirror}: a References row loads it when there's no GitHub remote`);
    const file = join(ROOT, mirror, LOCAL);
    assert.ok(existsSync(file), `${mirror}: ${LOCAL} resolves`);

    // Every step of the walkthrough is there, in order: no missing step.
    const reference = readFileSync(file, "utf8");
    let at = 0;
    for (let n = 1; n <= 5; n++) {
      const next = reference.indexOf(`\n${n}. **`, at);
      assert.ok(next >= at, `${mirror}: reference step ${n} is present, in order`);
      at = next + 1;
    }
    assert.ok(reference.includes("`docs/issues/NNN-short-title.md`"), `${mirror}: the filename`);
    assert.ok(reference.includes("from the same template"), `${mirror}: the template`);
    assert.match(reference, /\*\*A ready child\.\*\*[\s\S]*?\n *Status: ready\n/, `${mirror}: a ready child's status line`);
    assert.match(reference, /\*\*A split parent\.\*\*[\s\S]*?`Status: blocked` until its last child is `done`[\s\S]*?\n *Status: blocked\n/,
      `${mirror}: the split parent's status example`);
    assert.ok(reference.includes("`coordinate`'s local mode reads that file"), `${mirror}: who reads the file`);
    assert.ok(reference.includes("Move the issues to GitHub once there's a remote."), `${mirror}: the later move to GitHub`);

    // No broken link: relative links resolve, and the coordinate reference it names exists.
    const dead = relativeLinks(reference).filter((t) => !existsSync(resolve(dirname(file), t)));
    assert.deepEqual(dead, [], `${mirror}/${LOCAL}: every relative link resolves`);
    assert.ok(reference.includes("`references/local-mode.md`"), `${mirror}: names coordinate's local-mode reference`);
    assert.ok(existsSync(join(ROOT, mirror, "..", "coordinate", "references", "local-mode.md")), `${mirror}: coordinate's local-mode reference exists`);
    assert.ok(existsSync(join(ROOT, mirror, "templates", "slice.md")), `${mirror}: the template it names ships with the skill`);
  }
});

test("AC-12181913-2: WHEN the agent handles writing a hosted issue THEN the default read omits the detailed walkthrough and retains the one-issue rule, readiness requirements and local-mode trigger", () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    // The one-issue rule.
    assert.ok(skill.includes("## Every change has an issue"), `${mirror}: the one-issue heading`);
    assert.ok(skill.includes("One issue, one branch (`feat/<n>-short-name` or `fix/<n>-short-name`), one pull request that says `Closes #<n>`."),
      `${mirror}: the one-issue rule`);
    // The readiness requirements.
    assert.ok(skill.includes("Run `node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>` on the issue body before setting `status:ready`."),
      `${mirror}: the readiness check`);
    assert.ok(skill.includes("`status:ready` once nothing blocks it: no `[NEEDS CLARIFICATION]` left, complexity 7 or under, a size under 1,000 or an exception, and a complete threat list for the risky lane."),
      `${mirror}: the ready label's requirements`);
    // The local-mode trigger.
    assert.ok(noGitHubSection(skill).includes("No GitHub remote? Issues are files"), `${mirror}: the local-mode trigger`);
    // The walkthrough's distinctive details live only in the reference.
    for (const moved of ["NNN-short-title", "Move the issues to GitHub", "Move them to GitHub", "**A ready child.**"]) {
      assert.ok(!skill.includes(moved), `${mirror}: ${moved} lives only in the reference`);
    }
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE_LOCAL, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE_LOCAL} B`);
  }
});

// Tests for #2582: step 6 keeps the sizing rules, estimates, exceptions and the check command inline, and loads the
// score bands and the size syntax examples (the loop-core case too) from references/sizing.md only when scoring an
// issue or correcting a Size line the check refused. Every example there is run through check-issue-size.mjs.
// The entry file's UTF-8 bytes on aimain before #2582, on both mirrors.
const BYTES_BEFORE_SIZING = 14731;
const SIZING = "references/sizing.md";
const KIT = ["plugin/cli/kit/files/core/.agents/skills/issues", "plugin/cli/kit/files/core/.claude/skills/issues"];

// Local fixture: two passes through the skill. Feedback intake writes the person's point down; a sizing correction
// fixes a Size line the check refused.
const PATHS = [
  { name: "feedback intake", step: null, need: "feedback" },
  { name: "sizing correction", step: 6, need: "correcting a Size line the check refused" },
];

/** The references a pass loads: the rows whose "Load when" names its step and its need. */
function loadsFor(skill, path) {
  return referenceRows(skill)
    .filter((r) => path.step !== null && r.when.startsWith(`Step ${path.step}:`) && r.when.includes(path.need))
    .map((r) => r.file);
}

/** Step 6 of the entry file, up to step 7. */
function step6(skill) {
  const start = skill.indexOf("6. **Complexity and size.**");
  assert.ok(start >= 0, "step 6 stays in the entry file");
  return skill.slice(start, skill.indexOf("\n7. ", start));
}

/** The issue body the checker reads, from the template, with its Size and Modules lines filled in. */
function fixtureBody(mirror, size, modules) {
  const template = read(`${mirror}/templates/slice.md`);
  return template.replace(/^\*\*Size:\*\*.*$/m, `**Size:** ${size}`).replace(/^- \*\*Modules:\*\*.*$/m, `- **Modules:** ${modules}`);
}

test("AC-2582-1: WHEN a feedback intake and a sizing correction select their guidance THEN only the correction path loads the full syntax examples including the loop-core case", async () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const [intake, correction] = PATHS.map((path) => loadsFor(skill, path));
    assert.deepEqual(intake, [], `${mirror}: ${PATHS[0].name} loads no sizing guide`);
    assert.deepEqual(correction, [SIZING], `${mirror}: ${PATHS[1].name} loads the sizing guide`);

    // The indexed path resolves, in this mirror, to a file that holds the bands, the syntax and the loop-core case.
    const file = join(ROOT, mirror, SIZING);
    assert.ok(existsSync(file), `${mirror}: ${SIZING} resolves`);
    const reference = readFileSync(file, "utf8");
    assert.ok(reference.includes("| Score | Looks like |"), `${mirror}: the score bands`);
    for (const qualifier of ['"about"', '"~"', '"roughly"', '"up to"']) assert.ok(reference.includes(qualifier), `${mirror}: the ${qualifier} qualifier`);
    assert.ok(reference.includes("never as a second number after a `·`"), `${mirror}: the one-total rule`);
    assert.ok(reference.includes("## The loop-core case"), `${mirror}: the loop-core case`);
    for (const core of ["`.agents/skills/ask/scripts/`", "`.agents/skills/coordinate/scripts/` (the gate too)", "`.agents/skills/pr-review/scripts/`", "`cli/src/`"]) {
      assert.ok(reference.includes(core), `${mirror}: the loop core names ${core}`);
    }
    const dead = relativeLinks(reference).filter((t) => !existsSync(resolve(dirname(file), t)));
    assert.deepEqual(dead, [], `${mirror}/${SIZING}: every relative link resolves`);
  }

  // The examples are the check's own answers: each row's Size line (and Modules line) gives the verdict it states.
  const { checkSizes, sizeWarnings } = await import(join(ROOT, MIRRORS[0], "scripts/check-issue-size.mjs"));
  const reference = read(`${MIRRORS[0]}/${SIZING}`);
  const rows = [
    ...[...reference.matchAll(/^\| `Size: ([^`]+)` \| (passes|fails)[^|]*\|$/gm)].map(([, size, verdict]) => ({ size, modules: "features/lists", verdict })),
    ...[...reference.matchAll(/^\| `- \*\*Modules:\*\* ([^`]+)` \| `Size: ([^`]+)` \| (passes|fails)[^|]*\|$/gm)].map(([, modules, size, verdict]) => ({ size, modules, verdict })),
  ];
  assert.ok(rows.length >= 10, `the reference has its examples (${rows.length})`);
  assert.ok(rows.some((r) => r.modules.startsWith("cli/src/") && r.verdict === "fails"), "a loop-core example fails at 500");
  const author = { login: "fixture-owner" };
  for (const { size, modules, verdict } of rows) {
    const issues = [{ number: 1, title: "fixture", body: fixtureBody(MIRRORS[0], size, modules), author }];
    for (const child of size.match(/#\d+/g) ?? []) issues.push({ number: Number(child.slice(1)), title: "child", body: fixtureBody(MIRRORS[0], "200 lines · x", "x"), author });
    const problems = checkSizes(issues).filter((m) => m.startsWith("#1 "));
    assert.equal(problems.length ? "fails" : "passes", verdict, `Size: ${size} (Modules: ${modules}): ${problems[0] ?? "no problem"}`);
  }
  const warned = sizeWarnings([{ number: 1, title: "fixture", body: fixtureBody(MIRRORS[0], "800 lines · skills", "x"), author }]);
  assert.equal(warned.length, 1, "the over-700 example warns");
});

test("AC-2582-1: WHEN the entry file is read THEN it keeps the sizing rules and check command, holds no eager copy of the guide and is smaller, on every copy", () => {
  const master = read(`${MIRRORS[0]}/SKILL.md`);
  for (const copy of [MIRRORS[1], ...KIT]) {
    assert.equal(read(`${copy}/SKILL.md`), master, `${copy}: the entry file is in sync`);
    assert.equal(read(`${copy}/${SIZING}`), read(`${MIRRORS[0]}/${SIZING}`), `${copy}: the sizing guide is in sync`);
  }
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const step = step6(skill);
    // The sizing step stays explicit: the score rules, estimates, exceptions, the loop-core limit and the check command.
    for (const kept of [
      "Write `Complexity: <1–10> · <one-line reason>`. Score the hardest part, not the line count. **Aim for 4 or under.**",
      "**Above 7, split it** before it's ready.",
      "**Security issues:**",
      "Write `Size: <estimate> lines · <files or modules>`",
      "Plan each step to 700 changed lines or fewer: 1,000 is the hard cap",
      "Write your estimate, not the limit.",
      "An estimate of 1,000 or more is split into child issues before it's ready",
      "`Size: split into #<child>, #<child>`",
      "`Size: exception: <reason>`",
      "aims for about 200 and is split at 500 or more",
      "`node .agents/skills/issues/scripts/check-issue-size.mjs docs/issues/*.md`",
      `\`${SIZING}\``,
    ]) assert.ok(step.includes(kept), `${mirror}: step 6 keeps ${kept}`);
    // No eager copy: the bands, the syntax guide and the loop-core path list live only in the reference.
    for (const moved of ["| Score | Looks like |", "Copy, styling or config. One file, no logic.", '"roughly"', "never as a second number after a `·`",
      "(the gate too)", "`.agents/skills/pr-review/scripts/`"]) {
      assert.ok(!skill.includes(moved), `${mirror}: ${moved} lives only in the reference`);
    }
    // The feedback section names no sizing guide, so intake reads none.
    const feedback = skill.slice(skill.indexOf("\n## From feedback or bugs"));
    assert.ok(!feedback.includes(SIZING), `${mirror}: feedback intake points at no sizing guide`);
    for (const { file } of referenceRows(skill)) assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE_SIZING, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE_SIZING} B`);
  }
});
