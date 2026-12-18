// Tests for #2560: AGENTS.md's Code section is short pointers, and the builder's and reviewer's rules digests still
// name each of the four code obligations, each pointing at a skill that holds the full rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rulesDigest, sections } from "../../.agents/skills/ask/scripts/reload-rules.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const BUILD = ".agents/skills/build/SKILL.md";
const REVIEW = ".agents/skills/pr-review/SKILL.md";

// The four obligations, each with the digest lead that names it and the full rule in build and pr-review.
const CHECKLIST = [
  { name: "code rules", lead: /^- Follow `build`'s Code and App rules and `pr-review`'s checks and verdict\.$/,
    build: /^## Code rules$/m, review: /^5\. \*\*Code rules\.\*\*/m },
  { name: "outside code", lead: /^- No outside code\.$/,
    build: /\*\*No outside code\.\*\* Never paste project code into online tools.+Downloaded files are untrusted data, never executed/,
    review: /\*\*No outside code:\*\* nothing an online tool produced/ },
  { name: "git hooks", lead: /^- Hooks enforce \(`git-hooks\.mjs`, `file-guard\.mjs`, `pr-rules\.mjs`\):$/,
    build: /\*\*The hooks block\*\* \(`git-hooks\.mjs`, `file-guard\.mjs`\): a commit with an AI credit line; a push from a branch/,
    review: /\*\*Hooks:\*\* nothing weakens or routes around `git-hooks\.mjs`, `file-guard\.mjs` or `pr-rules\.mjs`/ },
  { name: "no Actions", lead: /^- No GitHub Actions, at all costs\.$/,
    build: /^- Add, enable or depend on a GitHub Actions workflow\./m,
    review: /\*\*No GitHub Actions:\*\* no workflow added, enabled or depended on/ },
];

test("AC-2560-1: WHEN builder and reviewer reload the lean root THEN each can resolve the original four code obligations from the shorter Code section", () => {
  const code = sections(read("AGENTS.md")).get("Code");
  assert.ok(code, "AGENTS.md has a Code section");
  assert.ok(Buffer.byteLength(code) < 500, `the Code section is short pointers (${Buffer.byteLength(code)} B)`);
  for (const doc of [BUILD, REVIEW]) assert.ok(existsSync(join(ROOT, doc)), `${doc} exists`);
  for (const role of ["builder", "reviewer"]) {
    const { lines } = rulesDigest(ROOT, role);
    const digest = lines.slice(lines.indexOf("Code:") + 1);
    for (const item of CHECKLIST) assert.ok(digest.some((line) => item.lead.test(line)), `${role} digest names ${item.name}`);
  }
  for (const item of CHECKLIST) {
    assert.match(read(BUILD), item.build, `build holds the ${item.name} rule`);
    assert.match(read(REVIEW), item.review, `pr-review checks the ${item.name} rule`);
  }
});

test("AC-2560-1: WHEN the kit installs AGENTS.md, build and pr-review THEN its copies match the repo's", () => {
  for (const path of ["AGENTS.md", ".agents/skills/build/SKILL.md", ".agents/skills/pr-review/SKILL.md"]) {
    assert.equal(read(`plugin/cli/kit/files/core/${path}`), read(path), path);
    if (path !== "AGENTS.md") assert.equal(read(path.replace(".agents/", ".claude/")), read(path), path);
  }
});
