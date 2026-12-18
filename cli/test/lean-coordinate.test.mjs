import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2743 slice 1: step 7's conflict handling and CHANGELOG union check load only when merging main into a branch
// conflicts or both sides changed CHANGELOG.md. The checked-in plugin CLI carries the bundled core kit, so this
// installs what a person gets and reads both mirrors there.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// coordinate/SKILL.md and its step 7 on aimain d595d40, before the conflict handling moved out.
const BEFORE_BYTES = 94224;
const BEFORE_STEP7_BYTES = 8402;
const REFERENCE_ROW = /^\| `references\/merge-conflicts\.md` \| Step 7, merging main into a branch: the merge conflicts, or both sides changed `CHANGELOG\.md`\. Never for a branch already level with main\. \|$/m;

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** Step 7 of the coordinate loop: its first line and its sub-bullets, up to step 8. */
function step7(entry) {
  const start = entry.indexOf("\n7. **Merge through one queue,**");
  assert.ok(start > 0, "found coordinate step 7");
  return entry.slice(start + 1, entry.indexOf("\n8. ", start));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-12182016-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const step = step7(entry);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is smaller than ${BEFORE_BYTES} B`);
    assert.ok(Buffer.byteLength(step, "utf8") < BEFORE_STEP7_BYTES, `${entryPath} step 7 is smaller than ${BEFORE_STEP7_BYTES} B`);
    // The trigger stays: the catch-up bullet still names the conflict and CHANGELOG cases.
    assert.match(step, /\*\*The merge conflicts, or both sides changed `CHANGELOG\.md`\?\*\* Read \[references\/merge-conflicts\.md\]/, entryPath);
    // The long examples are gone from the entry, so a move that left both copies inline fails here.
    assert.doesNotMatch(entry, /manifest-merge\.mjs <base> <ours> <theirs>|`git show :1:`/, `${entryPath} carries no manifest merge example`);
    assert.doesNotMatch(entry, /union keeps the old wording next to the new|a removed entry comes back/, `${entryPath} carries no union walkthrough`);
    assert.doesNotMatch(entry, /^ {3}- \*\*Where `\.gitattributes` has `CHANGELOG\.md merge=union`/m, `${entryPath} has no union bullet`);
  }
});

test("AC-12182016-2: WHEN the existing branch comparison calls for conflict handling THEN the entry point routes to readable instructions preserving the conflict ownership rules, no force-push and CHANGELOG union verification", () => {
  const dir = install();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const reference = `${root}/coordinate/references/merge-conflicts.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const bullet = step7(entry).split("\n").find((l) => l.includes("**Base behind main?**"));
    assert.ok(bullet, `${entryPath} step 7 keeps the catch-up bullet`);
    // The mandatory steps stay inline: merge commit, no rebase or force-push, step 6.1 again, carry.
    assert.match(bullet, /merge main into the branch \(a merge commit: never rebase or force-push a checked branch\), then run step 6\.1 again on that merge commit/);
    assert.match(bullet, /carries over to it only through `carry`/);
    // The pointer resolves to an installed file, and the References table loads it only on that condition.
    assert.ok(links(entryPath, bullet).includes(reference), `${entryPath} step 7 links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(entry, REFERENCE_ROW, `${entryPath} indexes the reference`);
    // The reference holds the conflict ownership rules, no force-push and the CHANGELOG union check.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(ref, /never a rebase or a force-push of a checked branch/);
    assert.match(ref, /\*\*You fix the manifest only\.\*\* A merge that conflicts only in `plugin\/cli\/kit\/manifest\.json`\? Write that file from `manifest-merge\.mjs` \(`node \.agents\/skills\/coordinate\/scripts\/manifest-merge\.mjs <base> <ours> <theirs>`/);
    assert.match(ref, /Any other conflict goes back to the branch's lane, as today\./);
    assert.match(ref, /\*\*A conflict fix is a code change\.\*\* `carry` sends the merge commit back to review/);
    assert.match(ref, /\*\*Where `\.gitattributes` has `CHANGELOG\.md merge=union`,\*\* that file never stops the merge/);
    assert.match(ref, /check the merged `CHANGELOG\.md` once for an entry reworded or removed/);
    assert.match(ref, /Keep only the newer wording, and drop the removed entry\./);
  }
});

test("AC-12182016-2: WHEN the kit is checked in THEN both repo mirrors carry the same entry and reference", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  for (const file of ["SKILL.md", "references/merge-conflicts.md"]) {
    const master = readFileSync(`${repo}/.agents/skills/coordinate/${file}`, "utf8");
    assert.equal(readFileSync(`${repo}/.claude/skills/coordinate/${file}`, "utf8"), master, `.claude copy of ${file}`);
  }
});
