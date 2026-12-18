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

// new/SKILL.md on aimain d595d40, before step 5's change hand-off moved into references/change.md (#2740, slice 1).
const BEFORE_CHANGE_BYTES = 5900;
const CHANGE_REFERENCE = "references/change.md";
// The change path's duties: the reference holds each one whole, and the entry file holds no eager copy.
const CHANGE_DUTIES = [
  "only the topic it touches, three questions at most",
  "whose **Decision** line says `Replaces decision <id>` and names the old one",
  "Its originator is **person**, with their words as the source.",
  "Leave the old decision as it is",
  "`issues` writes the issue, and cites both decisions",
];
// What a bug already covered by the record needs, kept in the entry so a fix never opens a reference.
const FIX_DUTIES = [
  "3. **Sort it yourself, against the record.**",
  "Check each hit isn't replaced",
  "| The app breaks its own record: an AC, a decision or the design says one thing, and the app does another | **fix** |",
  "| The app does what the record says, and the person wants it different | **change** |",
  "write **one** issue now: what they saw, what the record says, the AC it breaks, and a try line",
  "Never file a change as a fix.",
  "**Too big for the current pass**",
  "6. **Report, in at most 5 lines:**",
];

/** The installed new skill in a fresh `init`, from both kit copies: [entry path, entry text, reference path, reference text]. */
function installedNew() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return [".agents/skills", ".claude/skills"].map((root) => {
    const skillDir = `${root}/new`;
    const entry = readFileSync(`${dir}/${skillDir}/SKILL.md`, "utf8");
    const reference = `${skillDir}/${CHANGE_REFERENCE}`;
    return { dir, skillDir, entryPath: `${skillDir}/SKILL.md`, entry, reference, body: exists(dir, reference) ? readFileSync(`${dir}/${reference}`, "utf8") : "" };
  });
}

test("AC-12181925-1: WHEN a request changes a recorded product decision THEN the installed skill points to the change-only questions, Replaces decision line, originator and citation of both decisions", () => {
  for (const { dir, skillDir, entryPath, entry, reference, body } of installedNew()) {
    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${CHANGE_REFERENCE}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(handoffs(entry).get("A change") ?? "", /^ open `references\/change\.md` now/, `${entryPath} the change hand-off opens the reference`);
    for (const [kind, text] of handoffs(entry)) if (kind !== "A change") assert.ok(!text.includes(CHANGE_REFERENCE), `${entryPath} "${kind}" does not load ${CHANGE_REFERENCE}`);
    for (const duty of CHANGE_DUTIES) assert.ok(body.includes(duty), `${reference} keeps: ${duty}`);
    // Each step of the procedure, in order, so a dropped step is caught and not only a dropped phrase.
    assert.deepEqual([...body.matchAll(/^(\d)\. /gm)].map((m) => m[1]), ["1", "2", "3"], `${reference} keeps its three steps`);
    for (const target of relativePaths(reference, body)) assert.ok(exists(dir, target), `${reference} points at ${target}, which is installed`);
  }
});

test("AC-12181925-2: WHEN the agent handles a bug already covered by the current decision THEN the default read omits the detailed walkthrough and retains the initial record comparison, distinction between a fix and a change, scope limit and report", () => {
  for (const { entryPath, entry, reference, body } of installedNew()) {
    assert.ok(!handoffs(entry).get("A fix")?.includes(CHANGE_REFERENCE), `${entryPath} a fix never opens ${CHANGE_REFERENCE}`);
    for (const duty of FIX_DUTIES) assert.ok(entry.includes(duty), `${entryPath} keeps: ${duty}`);
    for (const detail of ["three questions at most", "Leave the old decision as it is", "with their words as the source"]) {
      assert.ok(body.includes(detail), `${reference} holds: ${detail}`);
      assert.ok(!entry.includes(detail), `${entryPath} has no eager copy of: ${detail}`);
    }
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_CHANGE_BYTES, `${entryPath} is ${bytes} B, under the ${BEFORE_CHANGE_BYTES} B before the move`);
  }
});
