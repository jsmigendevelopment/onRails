import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// join/SKILL.md on aimain f281f454, before step 4 moved into references/conventions.md (#2584).
const BEFORE_BYTES = 11913;
const REFERENCE = "references/conventions.md";
// The comparison's choices, which must arrive whole with the reference and never stay behind in the entry file.
const CHOICES = [
  "| Area | Theirs | Ours | Recommendation |",
  "**keep theirs, adopt ours, or merge.**",
  'take your recommendation for every row and record it as "AI pick, not reviewed"',
  '"Conventions this repo keeps" in `docs/architecture.md`',
  "the pick to confirm, not a question",
  "**Never silently switch a repo to the kit's conventions.**",
];

/** The text of each numbered step in a SKILL.md, keyed by its number. */
function steps(text) {
  const out = new Map();
  for (const m of text.matchAll(/^(\d+)\. ([\s\S]*?)(?=^\d+\. |^## )/gm)) out.set(Number(m[1]), m[2]);
  return out;
}

/** Backticked paths in the References table's File column, resolved against the skill folder. */
function indexed(skillDir, text) {
  const table = text.split(/^## References$/m)[1]?.split(/^## /m)[0] ?? "";
  return [...table.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => posix.join(skillDir, m[1]));
}

test("AC-2584-1: WHEN an initial repository inspection advances to the comparison step THEN the comparison procedure first enters context at step 4 with its existing choices intact", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/join`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${REFERENCE}`;

    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${REFERENCE}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);

    const byStep = steps(entry);
    assert.match(byStep.get(4) ?? "", /^\*\*Compare conventions\.\*\* Open `references\/conventions\.md` now/, `${entryPath} step 4 opens the reference`);
    for (const [n, body] of byStep) if (n !== 4) assert.ok(!body.includes(REFERENCE), `${entryPath} step ${n} does not load the comparison early`);
    assert.match(byStep.get(1) ?? "", /\*\*Read before you run\.\*\*/, `${entryPath} keeps the read-before-run step`);

    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const choice of CHOICES) {
      assert.ok(body.includes(choice), `${reference} keeps: ${choice}`);
      assert.ok(!entry.includes(choice), `${entryPath} has no eager copy of: ${choice}`);
    }
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${BEFORE_BYTES} B before the move`);
  }
});
