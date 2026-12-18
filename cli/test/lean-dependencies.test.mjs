// Tests for #2587: dependencies keeps the exact-version licence check and the licence check command inline, and
// loads the full licence comparison (SPDX examples, BSL-1.0 against BUSL-1.1) from references/licences.md at the
// licence step. Both installed mirrors must resolve the reference, and the entry file keeps no eager copy of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/dependencies", ".claude/skills/dependencies"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The entry file's UTF-8 bytes on aimain before #2587, on both mirrors.
const BYTES_BEFORE = 11801;

// Local fixture: a reuse search that reached two specific package versions. Fixture names only.
const FIXTURE = [
  { name: "fixture-boost-helpers", version: "1.4.2", spdx: "BSL-1.0", allowed: true },
  { name: "fixture-business-source", version: "2.0.0", spdx: "BUSL-1.1", allowed: false },
];

/** The `| \`references/...\` | Load when |` rows of a skill's References table. */
function referenceRows(skill) {
  const table = skill.slice(skill.indexOf("\n## References"));
  assert.ok(table.length > 1, "the skill has a References table");
  return [...table.matchAll(/^\| `(references\/[^`]+)` \| ([^|]+) \|$/gm)].map(([, file, when]) => ({ file, when }));
}

/** The licence step: rule 6's row in the References table, resolved to its file in that mirror. */
function licenceStep(mirror) {
  const skill = read(`${mirror}/SKILL.md`);
  const row = referenceRows(skill).find((r) => /Rule 6\b/.test(r.when) && /SPDX id/.test(r.when));
  assert.ok(row, `${mirror}: a References row loads at the licence step (rule 6)`);
  const path = join(ROOT, mirror, row.file);
  assert.ok(existsSync(path), `${mirror}: ${row.file} exists`);
  return { skill, reference: readFileSync(path, "utf8") };
}

/** Whether an SPDX id is named, whole, in a line (so BSL-1.0 never matches inside BUSL-1.1). */
const names = (line, id) => new RegExp(`(?<![\\w.-])${id.replace(/[.]/g, "\\.")}(?![\\w-])`).test(line);
const ruleLine = (text, lead) => text.split("\n").find((l) => l.includes(lead)) ?? "";

test("AC-2587-1: WHEN a reuse search advances to assessing a specific package version THEN the licence step resolves the complete comparison including the distinction between BSL-1.0 and BUSL-1.1", () => {
  for (const mirror of MIRRORS) {
    const { skill, reference } = licenceStep(mirror);
    // Inline: check the exact version, and the licence check command.
    assert.match(skill, /6\. \*\*Check the licence of the exact version you ship\.\*\*/);
    assert.ok(skill.includes("`npm view <pkg>@<version> license`"), `${mirror}: exact-version command inline`);
    assert.ok(skill.includes("`pnpm check:merge`"), `${mirror}: licence check command inline`);
    assert.ok(skill.includes("If nothing allowed fits, build it yourself."), `${mirror}: the fallback stays inline`);

    const safe = ruleLine(reference, "**Safe for a product");
    const banned = ruleLine(reference, "**Not allowed in shipped code:**");
    for (const pkg of FIXTURE) {
      assert.equal(names(safe, pkg.spdx), pkg.allowed, `${mirror}: ${pkg.name}@${pkg.version} (${pkg.spdx}) on the allow-list`);
      assert.equal(names(banned, pkg.spdx), !pkg.allowed, `${mirror}: ${pkg.name}@${pkg.version} (${pkg.spdx}) on the block-list`);
    }
    assert.ok(reference.includes("BSL-1.0 is permissive Boost; BUSL-1.1 is restricted Business Source."), `${mirror}: the distinction`);
    // Policy and every exception kept.
    for (const kept of ["MPL-2.0 is fine to use, but changes you make to its files must be published.",
      "GPL is for reading ideas only; never bundle or link it.", "LGPL only if linked dynamically and unmodified.",
      "Server parts are often licensed differently from client SDKs, so check the part you actually run."]) {
      assert.ok(reference.includes(kept), `${mirror}: the reference keeps ${kept}`);
    }
  }
});

test("AC-2587-1: WHEN the entry file is read THEN it holds no eager copy of the comparison and is smaller, on both mirrors", () => {
  const [master, copy] = MIRRORS.map((m) => read(`${m}/SKILL.md`));
  assert.equal(copy, master, "the mirrors are in sync");
  assert.equal(read(`${MIRRORS[1]}/references/licences.md`), read(`${MIRRORS[0]}/references/licences.md`));
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    for (const moved of ["BSL-1.0", "BUSL-1.1", "PolyForm", "MPL-2.0", "BlueOak-1.0.0"]) {
      assert.ok(!skill.includes(moved), `${mirror}: ${moved} lives only in the reference`);
    }
    for (const { file } of referenceRows(skill)) {
      assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
      assert.equal(dirname(file), "references");
    }
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE} B`);
  }
});
