// #3250 slice 4 (M1): find the right planning effort.
//
// Route (current instructions): a planning interview that turns into an auto grill reaches routing's Jobs table row
// "**Auto grill:**", which says "Choosing its model? Load `references/auto-grill.md`." (idea's grill-auto.md step 1 is
// the other loader). The reference used to open by pointing back at that same row ("the Jobs table's "Auto grill" row
// in `SKILL.md`"), which the reader has just come from; the intro now names only the choice and the builder exclusion.
// The recommendation table (both rows, their trigger labels, both hosts' models and efforts), the tier mapping, the
// Below Full / On Full consent line, the once-per-session answer and the can't-switch provenance step are unchanged.
//
// Task cost = the Auto grill row (unchanged) + the reference; a builder assignment reads the build row only, and its
// cost is unchanged. The reference is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const REF = "routing/references/auto-grill.md";
const SKILL = "routing/SKILL.md";
const GRILL = "idea/references/grill-auto.md";
// The reference's UTF-8 bytes on aimain before this slice (08a97ae2), the same in both trees.
const BYTES_BEFORE = 894;

// The model and effort rows, exactly as the baseline table offered them: trigger label -> [Claude, ChatGPT / Codex].
const ROWS = {
  "Fine for most people": ["Opus 5.5 at high or extra-high effort", "GPT-6.2 Sol at high or extra-high effort"],
  "Best result": ["Fable 5.2 at high effort", "GPT-6.2 Astra at extra-high effort"],
};

// What the reference must keep to choose a run.
const INLINE = [
  "# Auto grill: which model runs it",
  "Load this to choose an auto grill run's model and effort.",
  "A builder assignment never needs it.",
  "Recommend a run from this table when the person picks auto grill.",
  "The model names are the example setup (checked 2026-11); map them to your own tiers.",
  "| | Claude | ChatGPT / Codex |",
  "Below Full, ask before the strongest tier, as the rules say. On Full, use the current model and don't ask.",
  "The yes or no is asked once per session (`SKILL.md`'s Rules).",
  "Can't switch models in this session? Say so once, carry on with the current model, and write the model and effort used to the grill log's provenance.",
];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");
const size = (text) => Buffer.byteLength(text, "utf8");
function bytes(tree, rel) {
  const n = size(read(tree, rel));
  assert.equal(n, statSync(join(REPO, tree, rel)).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return n;
}

/** A Jobs table row of routing's SKILL.md, by its first cell's start. */
const row = (tree, start) => read(tree, SKILL).split("\n").find((l) => l.startsWith(`| ${start}`)) ?? "";

/** The table's model and effort rows: label -> [Claude, ChatGPT / Codex]. */
function rows(text) {
  const out = {};
  for (const m of text.matchAll(/^\| \*\*([^*]+)\*\* \| ([^|]+) \| ([^|]+) \|$/gm)) out[m[1]] = [m[2].trim(), m[3].trim()];
  return out;
}

const missing = (text) => [...INLINE, ...Object.entries(ROWS).map(([k, [c, x]]) => `| **${k}** | ${c} | ${x} |`)].filter((l) => !text.includes(l));

/**
 * What a reader does for one prompt: the Jobs row it lands on, whether that row sends it to the reference, and, for an
 * auto grill, the run it recommends (the "Best result" row when the person asks for the best, else the default row).
 */
function route(tree, { job, best }) {
  const jobRow = job === "grill" ? row(tree, "**Auto grill:**") : row(tree, "Building an issue");
  const loads = /Load `references\/auto-grill\.md`/.test(jobRow);
  if (!loads) return { jobRow, loads, run: null };
  const table = rows(read(tree, REF));
  return { jobRow, loads, run: table[best ? "Best result" : "Fine for most people"] };
}

// A realistic planning interview whose complexity grew, the same interview asking for the best result, and a nearby
// alternative: the planned work handed to a builder (the reference is not opened).
const CASES = [
  { prompt: "The plan grew: payments and multi-tenant auth now. Auto grill it", job: "grill", best: false, want: ROWS["Fine for most people"] },
  { prompt: "This is complexity 5 now. Auto grill it with the best model you have", job: "grill", best: true, want: ROWS["Best result"] },
  { prompt: "Plan's done, complexity 3. Build issue 12", job: "build", best: false, want: null },
];

test("AC-12-4: both host copies are identical and keep both model and effort rows, their triggers and the consent steps", () => {
  const [a, b] = TREES.map((tree) => read(tree, REF));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, REF);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    assert.deepEqual(rows(text), ROWS, `${tree}: every row, both hosts, in order`);
    const at = (l) => text.indexOf(l);
    assert.ok(at(INLINE[3]) < at(INLINE[5]) && at(INLINE[5]) < at(INLINE[6]) && at(INLINE[6]) < at(INLINE[8]), `${tree}: recommend, table, consent, then fallback`);
    // The dropped pointer is the loader itself: both loaders still name this reference.
    assert.match(row(tree, "**Auto grill:**"), /Choosing its model\? Load `references\/auto-grill\.md`\./, `${tree}: the Auto grill row loads it`);
    assert.match(read(tree, GRILL), /from `routing`'s `references\/auto-grill\.md`\./, `${tree}: grill-auto step 1 loads it`);
  }
});

test("AC-12-4: an auto grill reads the row plus the smaller reference and gets a run; a builder assignment reads its row only", () => {
  for (const tree of TREES) {
    const after = bytes(tree, REF);
    assert.ok(after < BYTES_BEFORE, `${tree}: reference ${after} B < ${BYTES_BEFORE} B`);
    for (const { prompt, job, best, want } of CASES) {
      const got = route(tree, { job, best });
      assert.deepEqual(got.run, want, `${tree} "${prompt}": the recommended model and effort`);
      const base = size(got.jobRow);
      assert.ok(base > 0, `${tree} "${prompt}": the Jobs row exists`);
      if (got.loads) assert.ok(base + after < base + BYTES_BEFORE, `${tree} "${prompt}": ${base + after} B < ${base + BYTES_BEFORE} B`);
      else {
        // Builder assignment stays separate: its own role and effort, no reference.
        assert.match(got.jobRow, /Fast · \*\*medium\*\*\. The \*\*builder\*\* role\./, `${tree} "${prompt}": the builder row`);
        assert.doesNotMatch(got.jobRow, /references\//, `${tree} "${prompt}": the build row names no reference`);
      }
    }
  }
});

test("AC-12-4 catches: a shorter reference that drops a row, a trigger, the builder exclusion or a consent step, or differing host copies", () => {
  const text = read(TREES[0], REF);
  const cuts = [
    ["a dropped row", text.replace(/^\| \*\*Best result\*\*.*\n/m, "")],
    ["a dropped trigger", text.replace("**Fine for most people**", "")],
    ["a dropped effort", text.replace("Fable 5.2 at high effort", "Fable 5.2")],
    ["a dropped builder exclusion", text.replace(" A builder assignment never needs it.", "")],
    ["a dropped tier mapping", text.replace(" map them to your own tiers.", "")],
    ["a dropped On Full", text.replace(" On Full, use the current model and don't ask.", "")],
    ["a dropped once per session", text.replace(" The yes or no is asked once per session (`SKILL.md`'s Rules).", "")],
    ["a dropped provenance", text.replace(", and write the model and effort used to the grill log's provenance", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(size(cut) < size(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  // Without the Best result row, the higher-complexity request has no run to recommend.
  assert.equal(rows(cuts[0][1])["Best result"], undefined, "the dropped row leaves the best-result request unanswered");
  const drifted = text.replace("GPT-6.2 Astra", "GPT-6.3 Astra");
  assert.notEqual(drifted, read(TREES[1], REF), "a differing host copy is caught by the identity check");
});
