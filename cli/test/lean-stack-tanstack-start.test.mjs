// Tests for #2628: stack-tanstack-start keeps a short trigger for the test and preview protection, plus the duties every
// run needs (who chooses, the commit, the headers agents send), and loads the full instructions from
// references/test-site-protection.md only when that protection is set up or changed. Both installed mirrors must
// resolve the reference, and the entry file keeps no second inline copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/test-site-protection.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The entry file's UTF-8 bytes on aimain before #2628, on both mirrors.
const BYTES_BEFORE = 72386;

// Lines only the full instructions hold: the three options, the logins, the flow, the Worker's check and the API.
const MOVED = [
  "| `--protect access` (recommended) | `--protect password` | `--protect none` |",
  "| `google` (recommended) | `google` | a Google Cloud OAuth client, Web application |",
  "- **The flow.** Run setup-cloudflare with the logins.",
  "- **Who may sign in** (any match is enough):",
  "- **Discord: not offered.**",
  "- **Changing it later.** Run again with the new logins or people.",
  "**The Worker checks Access's token too** (defence in depth, `src/lib/access-jwt.ts`",
  "How Access is set up, through the API",
  "Workers & Pages → the Worker → Access → Protect this Worker behind Access, All traffic.",
];

/** The `| \`references/...\` | Load when |` rows of a skill's References table. */
function referenceRows(skill) {
  const table = skill.slice(skill.indexOf("\n## References"));
  assert.ok(table.length > 1, "the skill has a References table");
  return [...table.matchAll(/^\| `(references\/[^`]+)` \| ([^|]+) \|$/gm)].map(([, file, when]) => ({ file, when }));
}

/** The References rows a task loads: the ones whose "Load when" text matches it. */
const loadedFor = (skill, task) => referenceRows(skill).filter((r) => task.test(r.when)).map((r) => r.file);

const PROTECTION_TASK = /setting up or changing the test and preview protection/i;
const MODULE_VIEW_TASK = /\b(module|view|component)s?\b/i;

test("AC-2628-1: WHEN the installed entry is inspected for setting up or changing test or preview protection THEN only that path loads the full instructions from a working reference", () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const section = skill.slice(skill.indexOf("### Protecting the test and preview URLs"), skill.indexOf("### Protecting production with Access"));
    // The trigger and the duties every run needs stay inline.
    assert.ok(section.includes(`Load \`${REFERENCE}\` first`), `${mirror}: the section's trigger names the reference`);
    for (const kept of ["Below Full, ask the person which of three", "On Full, take `test_site_protection` from the profile, else step 8's pick",
      "`SITE_PROTECTION` in `env.test.vars` (commit it)", "Agents checking a protected preview (the `qa` skill)",
      "The headers go only to the site's own origin, never to Clerk or another third party."]) {
      assert.ok(section.includes(kept), `${mirror}: keeps ${kept}`);
    }
    // The protection path resolves the reference; a module or view edit loads none of it.
    assert.deepEqual(loadedFor(skill, PROTECTION_TASK), [REFERENCE], `${mirror}: setting up or changing protection loads the reference`);
    assert.ok(!loadedFor(skill, MODULE_VIEW_TASK).includes(REFERENCE), `${mirror}: a module view edit doesn't load it`);
    const path = join(ROOT, mirror, REFERENCE);
    assert.ok(existsSync(path), `${mirror}: ${REFERENCE} exists`);
    const reference = readFileSync(path, "utf8");
    for (const line of MOVED) assert.ok(reference.includes(line), `${mirror}: the reference keeps ${line}`);
    // Its link back to the entry file resolves too.
    assert.ok(reference.includes("`../SKILL.md`") && existsSync(join(path, "..", "..", "SKILL.md")), `${mirror}: the reference links back`);
  }
});

test("AC-2628-1: WHEN the entry file is read THEN it holds no second inline copy and is smaller, on both mirrors", () => {
  const [master, copy] = MIRRORS.map((m) => read(`${m}/SKILL.md`));
  assert.ok(copy === master, "the mirrors are in sync: run node scripts/sync-skills.mjs");
  assert.ok(read(`${MIRRORS[1]}/${REFERENCE}`) === read(`${MIRRORS[0]}/${REFERENCE}`), "the references are in sync");
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    for (const line of MOVED) assert.ok(!skill.includes(line), `${mirror}: ${line} lives only in the reference`);
    for (const { file } of referenceRows(skill)) {
      if (file.includes("<")) continue; // a pattern row (`references/tanstack/<name>.md`), not one file
      assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
    }
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE} B`);
  }
});
