import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2743 slice 2: the mobile module walkthrough moves from the stack-monorepo-expo entry to an on-demand reference.
// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const REF = "references/mobile-module.md";
// stack-monorepo-expo/SKILL.md on aimain before #2743, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 13789;
// The "Add a mobile module" block in that file (heading line through step 5), in UTF-8 bytes, without its final newline.
const BEFORE_SECTION_BYTES = 864;
// One phrase per step that only building a module needs: the long example must live in the reference only.
const STEPS = [
  "`src/modules/<f>/api/<f>-api.ts`: cache keys and the calls it makes through `ApiClient`.",
  "`hooks/use-<f>.ts`: TanStack Query hooks that take the client from `useApi()`. Mutations invalidate the module's keys.",
  "`ui/screens/<f>-screen.tsx` with loading, empty, error and data states",
  "A thin route in `src/app/` that renders the screen. Route tests go in `src/test/`, never in `src/app/`",
  "`renderWith(<Screen />, { api: fakeApi({ <r>: { list: jest.fn()... } }) })`",
  "Unfaked methods reject, so a stray call fails.",
];

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** The text under a heading of the given level, up to the next heading of that level or higher. */
function section(skill, hashes, heading) {
  const start = skill.indexOf(`\n${hashes} ${heading}\n`);
  assert.ok(start >= 0, `missing ${hashes} ${heading}`);
  const rest = skill.slice(start + 1);
  const next = rest.slice(hashes.length + 1).search(new RegExp(`^#{1,${hashes.length}} `, "m"));
  return next < 0 ? rest : rest.slice(0, next + hashes.length + 1);
}

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

test("AC-12182017-1: WHEN a worker reads stack-monorepo-expo without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const raw = readFileSync(`${dir}/${root}/stack-monorepo-expo/SKILL.md`);
    entries.push(raw);
    const skill = raw.toString("utf8").replaceAll("\r\n", "\n");
    const conventions = section(skill, "##", "Conventions");
    // The trigger stays in Conventions.
    assert.match(conventions, /^\*\*Add a mobile module or its route:\*\* load \[`references\/mobile-module\.md`\]/m, `${root}: the trigger stays`);
    // No second inline copy of the walkthrough.
    for (const phrase of STEPS) assert.ok(!skill.includes(phrase), `${root}: no inline copy of "${phrase}"`);
    // What replaced the block costs less than the block did.
    const trigger = conventions.slice(conventions.indexOf("**Add a mobile module"), conventions.indexOf("\n\nA module never"));
    assert.ok(Buffer.byteLength(trigger, "utf8") < BEFORE_SECTION_BYTES / 2, `${root}: trigger ${Buffer.byteLength(trigger)} B is under half of ${BEFORE_SECTION_BYTES} B`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});

test("AC-12182017-2: WHEN building a mobile module or its route THEN the entry point routes to readable instructions preserving the module hooks, thin route and fakeApi test seam", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-monorepo-expo/SKILL.md`;
    const reference = `${root}/stack-monorepo-expo/${REF}`;
    const skill = readFileSync(`${dir}/${entryPath}`, "utf8").replaceAll("\r\n", "\n");
    // The trigger links an installed reference.
    const trigger = section(skill, "##", "Conventions").split("\n").find((l) => l.startsWith("**Add a mobile module"));
    assert.ok(trigger, `${entryPath} keeps the trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The mandatory steps stay visible in the entry.
    assert.match(trigger, /tests first with `fakeApi`/);
    assert.match(trigger, /hooks that take the client from `useApi\(\)`/);
    assert.match(trigger, /thin route in `src\/app\/` that only renders its screen, with route tests in `src\/test\/`/);
    assert.match(skill, /^A module never imports another module, and never imports `@clerk\/\*`\./m, `${entryPath} keeps the import rule`);
    // The References index loads it only for that work, and every indexed file is installed.
    const rows = [...section(skill, "##", "References").matchAll(/^\| `(references\/[^`]+)` \| (.+) \|$/gm)];
    assert.deepEqual(rows.map((m) => m[1]), [REF]);
    assert.match(rows[0][2], /mobile module or its route/);
    for (const [, path] of rows) assert.ok(exists(dir, `${root}/stack-monorepo-expo/${path}`), `${root}: indexed ${path} is installed`);
    // The reference holds the whole walkthrough.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    for (const phrase of STEPS) assert.ok(ref.includes(phrase), `${reference} keeps "${phrase}"`);
  }
});
