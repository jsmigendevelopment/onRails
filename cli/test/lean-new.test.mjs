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

// new/SKILL.md on aimain 63c3f165, before step 5's change hand-off moved into references/change.md (#2740 slice 1).
const CHANGE_BEFORE_BYTES = 5900;
const CHANGE_REFERENCE = "references/change.md";
// The change path's duties: they must arrive whole with the reference, before the step that uses them.
const CHANGE_DUTIES = [
  "only the topic it touches, three questions at most",
  "`docs/decisions/<issue>-<n>.md`, whose **Decision** line says `Replaces decision <id>` and names the old one",
  "Its originator is **person**, with their words as the source",
  "Leave the old decision as it is",
  "`issues` writes the issue, and cites both decisions",
];
// A detail only the destination carries, so a move that leaves the walkthrough inline is caught.
const CHANGE_ONLY = "three questions at most";
// What a bug already covered by the record still reads in the entry, without opening any reference.
const FIX_PATH = [
  "3. **Sort it yourself, against the record.**",
  "`docs/decisions.md` and `docs/decisions/`, searched for the area's words",
  "| **fix** | The record already says what's right. |",
  "| **change** | The old decision stands until a new one replaces it.",
  "write **one** issue now: what they saw, what the record says, the AC it breaks, and a try line",
  "Never file a change as a fix.",
  "**Too big for the current pass**",
  "6. **Report, in at most 5 lines:**",
];

test("AC-12181925-1: WHEN a request changes a recorded product decision THEN the installed skill points to the change-only questions, Replaces decision line, originator and citation of both decisions", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/new`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${CHANGE_REFERENCE}`;

    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${CHANGE_REFERENCE}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);
    // The pointer sits in the change hand-off itself, the step where the duties are needed, and nowhere else.
    const byKind = handoffs(entry);
    assert.match(byKind.get("A change") ?? "", /^ open `references\/change\.md` now/, `${entryPath} the change hand-off opens the reference`);
    for (const [kind, body] of byKind) if (kind !== "A change") assert.ok(!body.includes(CHANGE_REFERENCE), `${entryPath} "${kind}" does not load the change reference`);
    assert.equal(entry.split(CHANGE_REFERENCE).length - 1, 2, `${entryPath} names the change reference only in its trigger and the References table`);

    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const duty of CHANGE_DUTIES) assert.ok(body.includes(duty), `${reference} keeps: ${duty}`);
    // Steps arrive in order: grill, then the decision, then the issue that cites both.
    const at = (s) => body.indexOf(s);
    assert.ok(at("1. a short grill") < at("2. write a new decision file") && at("2. write a new decision file") < at("3. `issues` writes the issue"), `${reference} keeps its steps in order`);
    assert.match(body, /go back to `\/new` step 6/, `${reference} returns to the report`);
    const links = relativePaths(reference, body);
    assert.ok(links.length > 0, `${reference} links the grill`);
    for (const target of links) assert.ok(exists(dir, target), `${reference} points at ${target}, which is installed`);
  }
});

test("AC-12181925-2: WHEN the agent handles a bug already covered by the current decision THEN the default read omits the detailed walkthrough and retains the initial record comparison, distinction between a fix and a change, scope limit and report", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/new/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    for (const rule of FIX_PATH) assert.ok(entry.includes(rule), `${entryPath} keeps: ${rule}`);
    assert.ok(!handoffs(entry).get("A fix")?.includes("references/"), `${entryPath} the fix hand-off loads no reference`);
    assert.ok(entry.includes("`Replaces decision <id>`"), `${entryPath} the change trigger still names the Replaces decision line`);
    assert.ok(!entry.includes(CHANGE_ONLY), `${entryPath} has no eager copy of the change walkthrough`);
    assert.ok(!entry.includes("Its originator is **person**"), `${entryPath} has no eager copy of the originator rule`);
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < CHANGE_BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${CHANGE_BEFORE_BYTES} B before the move`);
  }
});
