import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3069 slice 2: references/merge-conflicts.md answers "who owns a source conflict" first and stops there. The
// manifest-only fix and the CHANGELOG union check read on. A shorter first read must not lose the ownership split, the
// review obligations, the step 7 rules or a destination.
const SOURCE = ".agents/skills/coordinate/references/merge-conflicts.md";
const COPY = ".claude/skills/coordinate/references/merge-conflicts.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 57f67e9e), which a source-conflict reader had to read in full.
const BEFORE_BYTES = 1405;
const STOP = /^\*\*Sent to the lane\?\*\* Stop here; read "CHANGELOG union" only if both sides changed `CHANGELOG\.md`\. Only the manifest conflicts\? Read on\.$/m;

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}\n`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};

test("AC-1913182-1: WHEN a change has both a manifest and a source conflict THEN the first read sends all of it to the branch's lane and keeps the review obligations", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "merge-conflicts.md has the stop line");
  // Step 7's rules still hold before any ownership question.
  assert.match(first, /Step 7 still holds: a merge commit, never a rebase or a force-push of a checked branch; step 6\.1 again on the merge commit; `carry` before you merge\./);
  const who = section(first, "Who fixes a conflict");
  // Source ownership: any non-manifest conflict, manifest included, goes to the lane; the merger doesn't fix it.
  assert.match(who, /\*\*Any file but the manifest conflicts\? All of it goes back to the branch's lane,\*\* the manifest too; you don't fix it in the merge checkout\./);
  // Review obligations: the fix is a code change, back to review, and to qa and security where they ran.
  assert.match(who, /\*\*A conflict fix is a code change\.\*\* `carry` sends the merge commit back to review, and back to `qa` and security where they ran\./);
  // The source-conflict reader stops before the manifest-only steps, and the CHANGELOG branch is still named.
  assert.doesNotMatch(first, /manifest-merge\.mjs|git show :1:|merge=union/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES, `the first read is under ${BEFORE_BYTES} B`);
});

test("AC-1913182-1: WHEN only the manifest conflicts THEN the rest keeps the manifest-only fix, distinct from source ownership", () => {
  assert.match(rest, /\*\*You fix the manifest only\.\*\* A merge that conflicts only in `plugin\/cli\/kit\/manifest\.json`\? Write that file from `manifest-merge\.mjs` \(`node \.agents\/skills\/coordinate\/scripts\/manifest-merge\.mjs <base> <ours> <theirs>`, from your checkout of main, on the three versions `git show :1:`, `:2:` and `:3:` give\), add it, and commit the merge\. Then `carry` as usual\. Any other conflict goes back to the branch's lane, as today\./);
  // The manifest-only route comes after the ownership rule, so a mixed conflict never reaches it first.
  assert.ok(text.indexOf("**You fix the manifest only.**") > text.indexOf("All of it goes back to the branch's lane"));
});

test("AC-1913182-1: WHEN both sides changed CHANGELOG.md THEN the union check is still reachable and whole", () => {
  const union = section(rest, "CHANGELOG union");
  assert.match(union, /\*\*Where `\.gitattributes` has `CHANGELOG\.md merge=union`,\*\* that file never stops the merge\./);
  assert.match(union, /check the merged `CHANGELOG\.md` once for an entry reworded or removed: when either side reworded an entry near the other side's change, union keeps the old wording beside the new, and a removed entry comes back\./);
  assert.match(union, /Keep only the newer wording, and drop the removed entry\./);
});

test("AC-1913182-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "step 7", "\"Base behind main?\"", "step 6.1", "`carry`", "`CHANGELOG.md`", "`plugin/cli/kit/manifest.json`",
    "`manifest-merge.mjs`", "`node .agents/skills/coordinate/scripts/manifest-merge.mjs <base> <ours> <theirs>`",
    "`git show :1:`", "`:2:`", "`:3:`", "`qa`", "security", "`.gitattributes`", "`CHANGELOG.md merge=union`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `merge-conflicts.md still names ${d}`);
  assert.match(text, /^# Merging main into a branch: conflicts and CHANGELOG union$/m);
});
