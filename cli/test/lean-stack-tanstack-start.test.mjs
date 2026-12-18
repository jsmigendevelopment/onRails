import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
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
