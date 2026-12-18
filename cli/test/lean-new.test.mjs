import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// new/SKILL.md on aimain 581c03f4, before step 5's feature hand-off moved into references/feature.md (#2676).
const BEFORE_BYTES = 6195;
const REFERENCE = "references/feature.md";
// The feature path's duties, which must arrive whole with the reference and never stay behind in the entry file.
const FEATURE_DUTIES = [
  "what it does, who it's for, and the decisions people forget, for this feature only",
  "both wireframes stages",
  "`pyramid` cuts it into thin steps a person can try",
  "`issues` writes one issue per step",
  '*"Build it now, in this pass, or next pass?"*',
  "On Full, it goes in `docs/features.md` for the next pass gate, unless the person said now.",
];
// What every kind still needs from the entry file, so a fix never has to open the reference.
const ENTRY_DUTIES = [
  "| **fix** |",
  "| **change** |",
  "| **feature** |",
  "write **one** issue now: what they saw, what the record says, the AC it breaks, and a try line",
  "`Replaces decision <id>`",
  "**Too big for the current pass**",
  "6. **Report, in at most 5 lines:**",
];

/** The text of each step 5 bullet in a SKILL.md, keyed by its bold label. */
function handoffs(text) {
  const step5 = text.split(/^5\. /m)[1]?.split(/^6\. /m)[0] ?? "";
  const out = new Map();
  for (const m of step5.matchAll(/^ {3}- \*\*([^*]+?)[:*]+([\s\S]*?)(?=^ {3}- \*\*|$(?![\s\S]))/gm)) out.set(m[1].trim(), m[2]);
  return out;
}

/** Backticked paths in the References table's File column, resolved against the skill folder. */
function indexed(skillDir, text) {
  const table = text.split(/^## References$/m)[1]?.split(/^## /m)[0] ?? "";
  return [...table.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => posix.join(skillDir, m[1]));
}

/** Backticked relative paths (`../...`) in a file, resolved against that file's folder. */
function relativePaths(file, text) {
  return [...text.matchAll(/`(\.\.\/[^`\s]+\.md)`/g)].map((m) => posix.join(dirname(file), m[1]));
}

test("AC-2676-1: WHEN the installed new instructions are followed for a confirmed bug and for a new feature THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/new`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${REFERENCE}`;

    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${REFERENCE}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);

    const byKind = handoffs(entry);
    assert.match(byKind.get("A feature") ?? "", /^ open `references\/feature\.md` now/, `${entryPath} the feature hand-off opens the reference`);
    for (const [kind, body] of byKind) if (kind !== "A feature") assert.ok(!body.includes(REFERENCE), `${entryPath} "${kind}" does not load the reference`);
    assert.equal(entry.split(REFERENCE).length - 1, 2, `${entryPath} names the reference only in the feature trigger and the References table`);
    for (const duty of ENTRY_DUTIES) assert.ok(entry.includes(duty), `${entryPath} keeps: ${duty}`);

    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const duty of FEATURE_DUTIES) {
      assert.ok(body.includes(duty), `${reference} keeps: ${duty}`);
      assert.ok(!entry.includes(duty), `${entryPath} has no eager copy of: ${duty}`);
    }
    for (const target of relativePaths(reference, body)) assert.ok(exists(dir, target), `${reference} points at ${target}, which is installed`);
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${BEFORE_BYTES} B before the move`);
  }
});
