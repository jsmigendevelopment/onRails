// #3958 slice 1: references/conventions.md, comparing an existing project with the kit at `join` step 4, reads fewer
// bytes and keeps its per-row options, the split between a hands-on pick and an automatic one on Full, the two record
// locations and the separate migration issue. The test follows the reference's own lines over a mock project with one
// existing choice (Redux for state) and one uncovered area (no charts yet), in both host copies, from the repo source.
// Everything is offline: no sub-agent, no CLI run, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const REF = "join/references/conventions.md";
const ENTRY = "join/SKILL.md";
// UTF-8 bytes of references/conventions.md on aimain before #3958 slice 1 (ecbbfb45), the same on both hosts.
const REF_BYTES_BEFORE = 1394;
const OPTIONS = "**keep theirs, adopt ours, or merge.**";
const AI_PICK = '"AI pick, not reviewed"';
const RECORDS = ["`docs/decisions.md`", '"Conventions this repo keeps" in `docs/architecture.md`'];
const MIGRATION = '"Adopt ours" means an issue for the move, not a quiet rewrite.';

const read = (host, path) => readFileSync(join(ROOT, host, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");
const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** The rules the reference states, read from its own lines. A missing rule is `null`, so a dropped line shows. */
function rules(ref) {
  const lines = ref.split("\n");
  const find = (re) => lines.find((l) => re.test(l)) ?? null;
  const header = find(/^\s*\| Area \|/);
  const options = find(/The person picks per row:/);
  const full = find(/^- On Full, /);
  const write = find(/^- Write each answer to /);
  const uncovered = find(/^- An area with no code yet \(/);
  const never = find(/Never silently switch a repo/);
  return {
    columns: header ? cells(header) : null,
    options: options?.match(/\*\*(.+?)\.\*\*/)?.[1].split(/, or |, /) ?? null,
    perRound: Number(options?.match(/(\w+) rows a round/)?.[1] === "Three" ? 3 : NaN),
    fullPick: full?.includes("take your recommendation for every row") && full.includes(AI_PICK) ? "AI pick, not reviewed" : null,
    records: write ? RECORDS.filter((r) => write.includes(r)) : [],
    uncoveredAreas: uncovered?.match(/\(([^)]+)\)/)?.[1].split(", ") ?? [],
    uncoveredConfirms: uncovered?.includes("is the pick to confirm, not a question.") ?? false,
    usedLibraryClashes: uncovered?.includes("A library the code already uses there is a clash row.") ?? false,
    migrationIssue: never?.includes(MIGRATION) ?? false,
  };
}

/**
 * Follows the rules over a mock comparison: the clash table, what happens to each row, where it is recorded and what
 * is filed. `answers` holds the person's pick per area (hands-on); on Full every row takes the recommendation.
 */
function compare(ref, { project, kit, recommend, mode, answers = {} }) {
  const r = rules(ref);
  const rows = [];
  const confirms = [];
  for (const [area, ours] of Object.entries(kit)) {
    const theirs = project[area];
    if (theirs === undefined) {
      // No code there yet: the kit default is confirmed, not asked, and makes no row.
      if (r.uncoveredAreas.includes(area.toLowerCase()) && r.uncoveredConfirms) confirms.push({ area, pick: ours });
      else rows.push({ area, theirs: "(none)", ours });
      continue;
    }
    if (theirs === ours) continue;
    rows.push({ area, theirs, ours });
  }
  const decided = rows.map((row) => {
    const recommendation = recommend[row.area];
    const pick = mode === "full" ? recommendation.choice : answers[row.area];
    assert.ok(r.options.includes(pick), `"${pick}" is one of the per-row options`);
    return { ...row, recommendation: recommendation.text, pick, by: mode === "full" ? r.fullPick : "person" };
  });
  const records = decided.flatMap((d) => r.records.map((at) => ({ at, area: d.area, pick: d.pick, by: d.by })));
  const issues = r.migrationIssue ? decided.filter((d) => d.pick === "adopt ours").map((d) => `Move ${d.area} to ${d.ours}`) : [];
  const rewrites = r.migrationIssue ? [] : decided.filter((d) => d.pick === "adopt ours").map((d) => d.area);
  const table = [r.columns, ...decided.map((d) => [d.area, d.theirs, d.ours, d.recommendation])];
  return { table, confirms, decided, records, issues, rewrites, rounds: Math.ceil(decided.length / r.perRound) };
}

// One existing project choice (Redux for state) and one uncovered area (no chart code yet).
const PROJECT = { State: "Redux for everything" };
const KIT = { State: "local, then the URL, then Zustand", Charts: "TanStack Charts" };
const RECOMMEND = { State: { choice: "keep theirs", text: "keep theirs for now; new modules use ours" } };

test("AC-3958-1: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-3958-1: the per-row options, the Full pick, the record locations and the migration issue survive in both copies", () => {
  for (const host of HOSTS) {
    const ref = read(host, REF);
    const r = rules(ref);
    assert.ok(ref.startsWith("# Compare conventions (join step 4)\n"), `${host}: the heading`);
    assert.deepEqual(r.columns, ["Area", "Theirs", "Ours", "Recommendation"], host);
    assert.deepEqual(r.options, ["keep theirs", "adopt ours", "merge"], `${host}: per-row options`);
    assert.ok(ref.includes(OPTIONS), host);
    assert.equal(r.perRound, 3, `${host}: three rows a round`);
    assert.equal(r.fullPick, "AI pick, not reviewed", `${host}: Full takes the recommendation and labels it`);
    assert.deepEqual(r.records, RECORDS, `${host}: both record locations`);
    assert.ok(r.uncoveredAreas.includes("charts") && r.uncoveredConfirms && r.usedLibraryClashes, `${host}: the uncovered-area rule`);
    assert.ok(r.migrationIssue, `${host}: adopt ours files an issue`);
    assert.match(ref, /Run it in a background sub-agent/, `${host}: still a background comparison`);
    // The entry still routes step 4 here.
    assert.match(read(host, ENTRY), /^4\. \*\*Compare conventions\.\*\* Open `references\/conventions\.md` now and follow it/m, host);
  }
});

test("AC-3958-1 example: hands-on, the existing Redux choice is a clash row the person keeps, recorded twice", () => {
  const r = compare(read(HOSTS[0], REF), { project: PROJECT, kit: KIT, recommend: RECOMMEND, mode: "hands-on", answers: { State: "keep theirs" } });
  assert.deepEqual(r.table, [
    ["Area", "Theirs", "Ours", "Recommendation"],
    ["State", "Redux for everything", "local, then the URL, then Zustand", "keep theirs for now; new modules use ours"],
  ]);
  assert.deepEqual(r.records, [
    { at: RECORDS[0], area: "State", pick: "keep theirs", by: "person" },
    { at: RECORDS[1], area: "State", pick: "keep theirs", by: "person" },
  ]);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.rewrites, []);
  assert.equal(r.rounds, 1);
});

test("AC-3958-1 example: the uncovered Charts area is confirmed as the kit default, with no row and no question", () => {
  const r = compare(read(HOSTS[1], REF), { project: PROJECT, kit: KIT, recommend: RECOMMEND, mode: "hands-on", answers: { State: "keep theirs" } });
  assert.deepEqual(r.confirms, [{ area: "Charts", pick: "TanStack Charts" }]);
  assert.ok(!r.table.some((row) => row[0] === "Charts"), "no clash row for an area with no code");
  // Once the code uses a chart library, the same area is a clash row instead.
  const used = compare(read(HOSTS[1], REF), {
    project: { ...PROJECT, Charts: "Recharts" },
    kit: KIT,
    recommend: { ...RECOMMEND, Charts: { choice: "keep theirs", text: "keep theirs" } },
    mode: "hands-on",
    answers: { State: "keep theirs", Charts: "keep theirs" },
  });
  assert.deepEqual(used.confirms, []);
  assert.deepEqual(used.table.at(-1), ["Charts", "Recharts", "TanStack Charts", "keep theirs"]);
});

test("AC-3958-1 example: on Full the recommendation is taken and labelled; adopt ours files a separate issue, never a rewrite", () => {
  const ref = read(HOSTS[0], REF);
  const full = compare(ref, { project: PROJECT, kit: KIT, recommend: RECOMMEND, mode: "full" });
  assert.deepEqual(full.decided.map((d) => [d.pick, d.by]), [["keep theirs", "AI pick, not reviewed"]]);
  assert.ok(full.records.every((rec) => rec.by === "AI pick, not reviewed"));
  const adopt = compare(ref, { project: PROJECT, kit: KIT, recommend: RECOMMEND, mode: "hands-on", answers: { State: "adopt ours" } });
  assert.deepEqual(adopt.issues, ["Move State to local, then the URL, then Zustand"]);
  assert.deepEqual(adopt.rewrites, [], "nothing switches silently");
  assert.equal(adopt.records.length, 2, "the choice is still recorded in both places");
});

test("AC-3958-1 catches: a dropped option, a lost record location, or a quiet rewrite", () => {
  const ref = read(HOSTS[0], REF);
  assert.notDeepEqual(rules(ref.replace(", or merge.**", ".**")).options, ["keep theirs", "adopt ours", "merge"]);
  assert.deepEqual(rules(ref.replace(' and to "Conventions this repo keeps" in `docs/architecture.md`', "")).records, [RECORDS[0]]);
  const quiet = ref.replace(MIGRATION, '"Adopt ours" means switching the code now.');
  const r = compare(quiet, { project: PROJECT, kit: KIT, recommend: RECOMMEND, mode: "hands-on", answers: { State: "adopt ours" } });
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.rewrites, ["State"], "without the issue rule the move would be a silent rewrite");
  assert.equal(rules(ref.replace(AI_PICK, '"AI pick"')).fullPick, null, "an unlabelled Full pick is caught");
});

test("AC-3958-1: the comparison task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, ENTRY));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} B after`);
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} B after`);
  }
});
