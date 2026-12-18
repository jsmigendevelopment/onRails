import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2631: the On by default feature map and e2e proof list load only when a bundled feature or its test coverage is
// inspected. The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets and reads
// both mirrors there.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// stack-tanstack-start/SKILL.md on aimain 8f35015a, before the map moved out.
const BEFORE_BYTES = 72386;

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** The entry's On by default section, up to the next `## ` heading. */
function section(entry) {
  const start = entry.indexOf("\n## On by default\n");
  assert.ok(start > 0, "found the On by default section");
  return entry.slice(start + 1, entry.indexOf("\n## ", start + 1));
}

test("AC-2631-1: WHEN the stack-tanstack-start entry is read for a route-parameter change and for inspecting bundled features or their test coverage THEN only the latter loads the full On by default map from a working reference", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/references/on-by-default.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const body = section(entry);
    // The inspecting path: the trigger links the reference, which is installed.
    const trigger = body.split("\n").find((l) => l.includes("Inspecting a bundled feature"));
    assert.ok(trigger, `${entryPath} keeps the inspection trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The route-parameter path: its sentence links nothing and skips the file.
    const skip = trigger.split(". ").find((s) => s.includes("route parameter"));
    assert.ok(skip, `${entryPath} names the route-parameter case`);
    assert.match(skip, /skips that file/);
    assert.equal(links(entryPath, skip).length, 0, "the route-parameter sentence links nothing");
    // The References table loads it only for inspection.
    assert.match(entry, /^\| `references\/on-by-default\.md` \| Inspecting a bundled feature[^|]*Not for a change that touches none of them\. \|$/m);
    // The browser rule stays visible in the entry.
    assert.match(body, /^\*\*Browsers\.\*\* Playwright is the test runner and the gate\./m, `${entryPath} keeps the browser rule`);
    // No second inline copy: neither the map nor the proof list.
    assert.doesNotMatch(entry, /^\| Area \| What \| Where \|$/m, `${entryPath} has no inline feature map`);
    assert.doesNotMatch(entry, /What the e2e suite proves/, `${entryPath} has no inline proof list`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is smaller than ${BEFORE_BYTES} B`);
    // The reference holds the full map and the proof list.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(ref, /^\| Area \| What \| Where \|$/m);
    for (const area of ["Headers", "CSP", "Limits", "Errors", "Env", "Sign-in", "Spam", "Launch", "Test site", "Bots", "SEO", "Speed", "Access", "Theme", "Quality"]) {
      assert.match(ref, new RegExp(`^\\| ${area} \\|`, "m"), `${reference} maps ${area}`);
    }
    assert.match(ref, /^What the e2e suite proves: `e2e\/api\.spec\.ts`/m);
    for (const spec of ["security", "seo", "a11y", "coming-soon", "site-gate", "access-check", "clerk-parties", "clerk-redirects", "clerk-native"]) {
      assert.ok(ref.includes(`\`e2e/${spec}.spec.ts\``), `${reference} lists e2e/${spec}.spec.ts`);
    }
    assert.match(ref, /The six previews run on ports 4173 to 4178/);
  }
});

// Tests for #2686: stack-tanstack-start keeps a short trigger for route, query or server data work in its entry file
// and loads the full Routes, search params and server data walkthrough from references/routes-data.md. Both installed
// mirrors must resolve the reference, the entry keeps no second inline copy, and both paths keep their required steps.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/routes-data.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8");

// Local fixture: the files two changes touch in an app made from the pack. Fixture paths only.
const FIXTURE = [
  { kind: "typography-only edit", files: ["src/styles.css", "src/modules/notes/ui/components/note-item.tsx"], loads: false },
  { kind: "route, query or server data work", files: ["src/routes/notes.tsx", "src/modules/notes/search.ts", "src/modules/notes/hooks/notes-queries.ts"], loads: true },
];

/** The entry's trigger paragraph under its Routes, search params and server data heading. */
function trigger(skill) {
  const at = skill.indexOf("\n## Routes, search params and server data\n");
  assert.ok(at > 0, "the entry keeps the section heading");
  const section = skill.slice(at + 1, skill.indexOf("\n## ", at + 1));
  const line = section.split("\n").find((l) => l.startsWith("**Route, query or server data work?**")) ?? "";
  assert.ok(line.includes(`\`${REFERENCE}\``), "the trigger names the reference");
  return line;
}

/** Whether a change's files match a path the trigger names (`src/routes/`, a module's `search.ts` or `hooks/`). */
function loadsReference(line, files) {
  const named = [...line.matchAll(/`([^`]+)`/g)].map(([, p]) => p).filter((p) => p !== REFERENCE && p !== "pnpm check");
  return files.some((file) => named.some((p) => (p.endsWith("/") ? file.startsWith(p) || file.includes(`/${p}`) : file.endsWith(`/${p}`))));
}

/** The `| \`references/...\` | Load when |` rows of the skill's References table. */
function referenceRows(skill) {
  const table = skill.slice(skill.indexOf("\n## References"));
  return [...table.matchAll(/^\| `(references\/[^`]+)` \| ([^|]+) \|$/gm)].map(([, file, when]) => ({ file, when }));
}

// The steps every change keeps, whichever path it takes.
const REQUIRED = ["## Code rules and checks", "`local/ssr-needs-reason`", "**Copy the nearest example**", "## Change it safely",
  "**Commands.** `pnpm check` runs lint, typecheck"];
// The walkthrough's guidance, kept word for word in the reference.
const KEPT = ["**State in the URL.**", "`validateSearch: parseNotesSearch`", "**Typed params.**", "`throw notFound()`",
  "**SSR mode per route.** Every route renders fully on the server (`ssr: true`, the default; don't write it).",
  "    // ssr: the canvas editor reads window and devicePixelRatio when it renders.", "**Streaming.**",
  "`defaultPendingMs: 300` and `defaultPendingMinMs: 500`", "**Code splitting is automatic.**", "**Query keys and options**",
  "**Optimistic writes** only for quick edits that almost always succeed", "`onError` rolls back and calls `showErrorToast(title, error, retry)`",
  "**Background states.** Data on screen never goes back to the skeleton."];

test("AC-2686-1: WHEN the installed stack-tanstack-start instructions are followed for a typography-only edit and for route, query or server data work THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const line = trigger(skill);
    for (const change of FIXTURE) {
      assert.equal(loadsReference(line, change.files), change.loads, `${mirror}: the ${change.kind} ${change.loads ? "loads" : "skips"} the reference`);
    }
    for (const step of REQUIRED) assert.ok(skill.includes(step), `${mirror}: every path keeps ${step}`);
    assert.ok(line.includes("Code rules and checks and Change it safely, and passes `pnpm check`"), `${mirror}: the trigger keeps the checks on both paths`);

    const row = referenceRows(skill).find((r) => r.file === REFERENCE);
    assert.ok(row && /route, query or server data work/i.test(row.when), `${mirror}: a References row loads ${REFERENCE}`);
    const path = join(ROOT, mirror, REFERENCE);
    assert.ok(existsSync(path), `${mirror}: ${REFERENCE} exists`);
    const reference = readFileSync(path, "utf8");
    for (const kept of KEPT) assert.ok(reference.includes(kept), `${mirror}: the reference keeps ${kept}`);
    for (const [, recipe] of reference.matchAll(/`(tanstack\/[a-z-]+\.md)`/g)) {
      assert.ok(existsSync(join(ROOT, mirror, "references", recipe)), `${mirror}: recipe link ${recipe} resolves`);
    }
  }
});

test("AC-2686-1: WHEN the entry file is read THEN it holds no second inline copy of the walkthrough and is smaller, on both mirrors", () => {
  const [master, copy] = MIRRORS.map((m) => read(`${m}/SKILL.md`));
  assert.equal(copy, master, "the mirrors are in sync");
  assert.equal(read(`${MIRRORS[1]}/${REFERENCE}`), read(`${MIRRORS[0]}/${REFERENCE}`));
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    for (const moved of ["parseNotesSearch", "SearchSchemaInput", "ssr: 'data-only'", "defaultPendingMinMs", "showErrorToast", "isRefetchError", "loaderDeps"]) {
      assert.ok(!skill.includes(moved), `${mirror}: ${moved} lives only in the reference`);
    }
    for (const { file } of referenceRows(skill)) {
      if (file.includes("<")) continue;
      assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
      assert.equal(dirname(file).split("/")[0], "references");
    }
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BEFORE_BYTES, `${mirror}: entry file ${bytes} B < ${BEFORE_BYTES} B`);
  }
});
