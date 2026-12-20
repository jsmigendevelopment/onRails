import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stage } from "../../.agents/skills/retro/scripts/kit-lesson.mjs";

// #3089 slice 2: a retro finding has `belongs: kit`. The path is retro/SKILL.md's Routing kit bullet, then
// retro/references/kit-lesson.md. A shorter reference must keep the local-only rule, the record's exact keys, the
// staging (validation) command and both of its failure branches, and the link and project-fix destinations.
const SOURCE = ".agents/skills/retro/references/kit-lesson.md";
const COPY = ".claude/skills/retro/references/kit-lesson.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5).
const BEFORE_BYTES = 1107;

const text = read(SOURCE);
const skill = read(".agents/skills/retro/SKILL.md");
const routing = skill.split(/^## Routing\n/m)[1].split(/^## /m)[0];
const bullet = (belongs) => routing.split(/\n(?=- \*\*)/).find((b) => b.includes(`\`belongs: ${belongs}\``));
const step = (n) => {
  const m = text.match(new RegExp(`^${n}\\. .*$`, "m"));
  assert.ok(m, `${SOURCE} has step ${n}`);
  return m[0];
};

test("AC-1913192-1: WHEN a finding belongs to the kit THEN the local-only rule, record fields and validation step are in the one reference Routing names", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the reference is under ${BEFORE_BYTES} B`);

  // Routing sends a kit finding here, and only a kit finding.
  assert.match(bullet("kit"), /Stage it with `references\/kit-lesson\.md`/);
  for (const other of ["project", "tool"]) assert.ok(!bullet(other).includes("kit-lesson.md"), `a ${other} finding loads no kit lesson`);
  assert.match(skill, /^\| `references\/kit-lesson\.md` \| A finding has `belongs: kit` \(Routing\)\. \|$/m);
  assert.match(text, /^Read this only for a finding with `belongs: kit` \(`retro`, Routing\)\.$/m);

  // Local only, at every level, before any step.
  const rule = text.indexOf("A kit lesson stays local (#2416). At every level, Full included, nothing goes upstream: no issue, comment or search in the kit's repo.");
  assert.ok(rule >= 0 && rule < text.indexOf("1. "), "the local-only rule comes before the steps");
  assert.doesNotMatch(text, /gh (issue|search|api)|gh issue create/);

  // Step 1: the record's keys are exactly the ones lesson check accepts, and the draft stays out of the repo.
  const s1 = step(1);
  assert.match(s1, /as JSON in your temp folder, never in the repo\./);
  assert.match(s1, /; no title or body\.$/);
  const src = read("cli/src/lesson-check.mjs");
  const keys = [...src.match(/const KEYS = \[([^\]]+)\]/)[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  const named = [...s1.split("Its keys are exactly ")[1].split("; no title")[0].replace(/\([^)]*\)/g, "").matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);
  assert.deepEqual(named, keys, "step 1 names lesson check's keys, in order");
  const cost = [...src.match(/const COST = \{([^}]+)\}/)[1].matchAll(/([a-z_]+):/g)].map((m) => m[1]);
  assert.ok(s1.includes(`\`cost\` (${cost.map((k) => `\`${k}\``).join(", ")})`), "step 1 names the cost subkeys");

  // Step 2: the validation step and the no-quote rule.
  assert.match(step(2), /^2\. Stage it: `node \.agents\/skills\/retro\/scripts\/kit-lesson\.mjs stage <file>`\. It runs `lesson check` and keeps an accepted lesson in the clone's git folder\./);
  assert.match(step(2), /Never quote the draft in a diagnostic, the retro, `docs\/state\.md` or the FYI\.$/);
});

test("AC-1913192-1: WHEN the staged lesson is accepted, refused or cannot be checked THEN each exit has its branch and its destination", () => {
  // The branches the reference names.
  assert.equal(step(3), '3. Refused (exit 1)? Rewrite it in the kit\'s own words and stage it once more, or drop it. Exit 2? Drop it and write "kit lesson not staged" in the retro.');
  assert.equal(step(4), '4. Write "draft for the kit" as the link and list it in the FYI. Any fix in this project is still a project issue (`retro`, Routing).');
  assert.match(bullet("project"), /open an issue here with the `issues` skill/, "the project-fix destination resolves");

  // The script exits as the branches say, and keeps an accepted lesson in the clone's git folder.
  const repo = mkdtempSync(join(tmpdir(), "kit-lesson-"));
  assert.equal(spawnSync("git", ["init", "-q", repo]).status, 0);
  const draft = join(mkdtempSync(join(tmpdir(), "kit-draft-")), "draft.json");
  writeFileSync(draft, "{}");
  const run = (status) => stage(draft, { dir: repo, now: Date.parse("2026-12-20T00:00:00Z"), check: () => ({ status, stderr: "" }) });
  assert.equal(run(1)[1], 1, "refused is exit 1");
  assert.equal(run(2)[1], 2, "could not check is exit 2");
  assert.deepEqual(readdirSync(join(repo, ".git")).includes("onrails"), false, "nothing kept on exit 1 or 2");
  const [lines, code] = run(0);
  assert.equal(code, 0);
  assert.deepEqual(readdirSync(join(repo, ".git", "onrails", "kit-lessons")), ["2026-12-20-1.json"]);
  assert.ok(!lines.join("\n").includes("{}"), "the script never echoes the draft");
});
