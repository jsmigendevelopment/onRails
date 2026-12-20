// #3206 slice 1: the slice template shows one parent file list, a fence for every slice and, only for a change that
// crosses a cache boundary, who calls it, who owns the key, what fails, how it retries and what state it keeps.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const MASTER = ".agents/skills/issues/templates/slice.md";
const COPIES = [".github/ISSUE_TEMPLATE/slice.md", ".claude/skills/issues/templates/slice.md"];
const BOUNDARY = ["Caller", "Key owner", "Failure result", "Retry", "Preserved state"];
const readiness = join(root, ".agents/skills/issues/scripts/check-issue-readiness.mjs");

// The text under one `##` heading, up to the next `##` heading.
const section = (text, name) => new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m").exec(text)?.[1];
const fieldLine = (text, name) => new RegExp(`^- \\*\\*${name}:\\*\\*.*$`, "m");
const paths = (line) => line.replace(/^[^:]*:\**/, "").replace(/<!--[\s\S]*?-->/g, "").split(",").map((p) => p.trim().replace(/\.$/, "")).filter(Boolean);

// Fills the template the way an issue writer would: boundary values and two slices, or neither for a copy edit.
function fill(template, { boundary, slices }) {
  let body = template.replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/^- <the decision> · source: .*$/m, "- Lists load through the cache · source: library:research/lists/REPORT.md")
    .replace(/^- \[ \] `auto` AC-<issue>-1: WHEN {2}THEN $/m, "- [ ] `auto` AC-9-1: WHEN the owner opens the list THEN it shows their items.")
    .replace(/^ {2}Proof — <test or fixture>.*$/m, "  Proof — the list route test; catches: a build that shows every item.")
    .replace(/^- \[ \] `auto` AC-<issue>-2:[\s\S]*?^- \[ \] `agent` AC-<issue>-3:.*$/m, "")
    .replace(/^\*\*Keeps working:\*\*.*$/m, "**Keeps working:** the list page for a signed-in owner.")
    .replace(/(## Out of scope\n\n[\s\S]*?)^- $/m, "$1- Editing items.");
  for (const field of BOUNDARY) body = body.replace(fieldLine(body, field), boundary ? `- **${field}:** ${boundary[field]}` : "");
  if (!boundary) body = body.replace(/^## Boundary\n[\s\S]*?(?=^## )/m, "");
  const modules = slices ? slices.flatMap((s) => s.fence).join(", ") : "features/lists/copy.ts";
  body = body.replace(fieldLine(body, "Modules"), `- **Modules:** ${modules}`);
  const sliceText = slices
    ? `## Slices\n\n${slices.map((s, i) => `### Slice ${i + 1}: ${s.title}\n\nFence: ${s.fence.join(", ")}.\n\n- \`auto\` AC-9-${i + 2}: WHEN ${s.when} THEN ${s.then}.\n  Proof — ${s.proof}; catches: ${s.catches}.\n`).join("\n")}\n`
    : "";
  return body.replace(/^## Slices\n[\s\S]*?(?=^## )/m, sliceText);
}

function check(body) {
  const file = join(tmp("onrails-fences-"), "body.md");
  spawnSync("node", ["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", file, body], { env: safeEnv() });
  const result = spawnSync(process.execPath, [readiness, file], { cwd: root, encoding: "utf8", env: safeEnv({}, {}), timeout: 5000 });
  assert.ifError(result.error);
  return { status: result.status, out: String(result.stdout), err: String(result.stderr) };
}

const rename = {
  boundary: {
    Caller: "the list loader reads the cached list by key",
    "Key owner": "features/lists/cache.ts builds the key",
    "Failure result": "a miss on the old key loads from the database",
    Retry: "one reload after the miss, then the error screen",
    "Preserved state": "items saved under the old key stay readable until they expire",
  },
  slices: [
    { title: "Rename the cache key", fence: ["features/lists/cache.ts", "features/lists/cache.test.ts"], when: "the key is renamed", then: "the loader reads the new key", proof: "the cache test", catches: "a loader that still reads the old key" },
    { title: "Read the old key once", fence: ["features/lists/loader.ts", "features/lists/loader.test.ts"], when: "only the old key holds the list", then: "the loader returns it", proof: "the loader test", catches: "a rename that drops saved lists" },
  ],
};

test("AC-3206-1: WHEN a rename crosses a cache boundary THEN the synchronized templates show the caller, key owner, failure result, retry and preserved state alongside separate slice fences", async (t) => {
  const master = read(MASTER);
  await t.test("every copy matches the master", () => {
    for (const copy of COPIES) assert.equal(read(copy), master, copy);
  });

  await t.test("the boundary section holds each field, and a text or copy edit leaves it out", () => {
    const boundary = section(master, "Boundary");
    assert.ok(boundary, "a ## Boundary section");
    for (const field of BOUNDARY) assert.match(boundary, fieldLine(boundary, field), field);
    assert.match(boundary, /cache/i);
    assert.match(boundary, /text or copy edit[^\n]*(?:delete|leave)/i);
  });

  await t.test("one parent file list holds every slice's files, the second writer included", () => {
    const modules = fieldLine(master, "Modules").exec(master)?.[0] ?? "";
    assert.match(modules, /every file/i);
    assert.match(modules, /second writer/i);
    const slices = section(master, "Slices");
    assert.ok(slices, "a ## Slices section");
    const headings = slices.match(/^### Slice \d+:.*$/gm) ?? [];
    assert.ok(headings.length >= 2, "at least two slice headings");
    assert.equal((slices.match(/^Fence:/gm) ?? []).length, headings.length, "a Fence line under every slice heading");
    assert.equal((slices.match(/^ {2}Proof —/gm) ?? []).length, headings.length, "a Proof line under every slice heading");
    assert.match(slices, /Modules line/);
  });

  await t.test("the issues skill's Modules rule names every slice's files and the fences", () => {
    const rule = /^ {3}- \*\*Write it as `- \*\*Modules:\*\*.*$/m.exec(read(".agents/skills/issues/SKILL.md"))?.[0] ?? "";
    assert.match(rule, /any slice writes/);
    assert.match(rule, /second writer/);
    assert.match(rule, /`Fence:`/);
  });

  await t.test("a rename across the cache fills the boundary and lists both slices' files on the Modules line", () => {
    const body = fill(master, rename);
    for (const field of BOUNDARY) assert.match(body, new RegExp(`\\*\\*${field}:\\*\\* \\S`), field);
    const modules = paths(fieldLine(body, "Modules").exec(body)[0]);
    const fences = [...body.matchAll(/^Fence:.*$/gm)].map(([line]) => paths(line));
    assert.equal(fences.length, 2);
    for (const path of fences.flat()) assert.ok(modules.includes(path), `${path} is on the Modules line`);
    const result = check(body);
    assert.equal(result.status, 0, result.err);
  });

  await t.test("a copy edit needs no cache details and no slices", () => {
    const body = fill(master, { boundary: null, slices: null });
    assert.doesNotMatch(body, /## Boundary|## Slices|Key owner/);
    const result = check(body);
    assert.equal(result.status, 0, result.err);
  });
});
