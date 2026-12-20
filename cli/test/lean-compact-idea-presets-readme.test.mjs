// #3267 slice 4 (M1): find the relevant preset without loading all alternatives.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to
// presets/README.md ("see `idea`'s `presets/README.md`") and says "Load it". The README is the picker: its table names
// every preset, and the reader loads only the matched `<preset>.md`. grill.md already states the profile default and the
// Full rule ("On Full, take the profile's `preset`, else your pick"), so the README no longer repeats them; the README
// keeps the topic, the confirm-not-ask rule, the person's override and the unmatched case.
//
// Task cost = README bytes + the one matched preset file (no preset file at all when nothing fits). The other four
// preset files are never part of the cost. The README is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const README = "idea/presets/README.md";
const GRILL = "idea/references/grill.md";
// The README's UTF-8 bytes on aimain before this slice (9913f569), the same in both trees.
const BYTES_BEFORE = 841;

// Every alternative, exactly as the baseline table offered it: the id (the profile's `preset` value) and what it is for.
const ROWS = [
  "| `saas` | Paid software people sign up for: accounts, plans, billing |",
  "| `internal-tool` | A tool for one team or company: sign-in, roles, data tables, no billing |",
  "| `content-site` | Marketing site, portfolio, blog or docs: fast, public, no accounts |",
  "| `marketplace` | Two sides (buyers and sellers, hosts and guests) and payments between them |",
  "| `api-service` | A backend or AI service other apps call: keys, rate limits, no UI |",
];

// What the README must keep inline to act on a match, an override and a miss.
const INLINE = [
  "# Presets",
  "| Preset | For |",
  'In the "who and why" topic',
  "ask which one the idea is closest to",
  "load only that `<preset>.md`",
  "**Confirm** its answers instead of asking from zero.",
  "Anything the person changes wins.",
  "No good fit? Skip presets and grill from scratch.",
];

// What the README may drop only because grill.md, the README's one selector, already carries it.
const IN_GRILL = [
  "see `idea`'s `presets/README.md`",
  "The profile's `preset` is the default.",
  'confirm its "Preloaded" answers in one round, and ask its "Still ask" questions',
  "On Full, take the profile's `preset`, else your pick.",
  "What the person says always beats the profile and the preset.",
];

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** What a README text is missing for the task: absent inline rules and absent alternatives. */
function missing(text) {
  return [...INLINE, ...ROWS].filter((line) => !text.includes(line));
}

/** The preset ids the README's table offers, in order. */
function presets(text) {
  return [...text.matchAll(/^\| `([a-z-]+)` \| [^|]+ \|$/gm)].map((m) => m[1]);
}

/** The files a reader opens for one idea: the README, then the matched preset only (none when nothing fits). */
function route(tree, pick) {
  const ids = presets(read(tree, README));
  if (pick === null) return [README];
  assert.ok(ids.includes(pick), `${tree}: ${pick} is offered`);
  return [README, `idea/presets/${pick}.md`];
}

const cost = (tree, files) => files.reduce((t, f) => t + bytes(tree, f), 0);

// A realistic prompt, a nearby alternative (same shape of app, no billing), and the unmatched case.
const CASES = [
  { prompt: "A habit tracker people sign up for and pay monthly", pick: "saas" },
  { prompt: "A dashboard for our support team to see and assign tickets", pick: "internal-tool" },
  { prompt: "A two-player chess clock that runs offline", pick: null },
];

test("AC-12-4: both host copies are identical and keep every alternative, the override and the unmatched case", () => {
  const [a, b] = TREES.map((tree) => read(tree, README));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, README);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    assert.deepEqual(presets(text), ["saas", "internal-tool", "content-site", "marketplace", "api-service"], `${tree}: all five alternatives`);
    for (const id of presets(text)) {
      const preset = read(tree, `idea/presets/${id}.md`);
      assert.match(preset, /^## Preloaded \(confirm, don't ask\)$/m, `${tree}: ${id}.md has the answers to confirm`);
      assert.match(preset, /^## Still ask$/m, `${tree}: ${id}.md has the questions to ask`);
    }
    const grill = read(tree, GRILL);
    for (const line of IN_GRILL) assert.ok(grill.includes(line), `${tree}: grill.md keeps "${line}"`);
  }
});

test("AC-12-4: a matched project reads the README plus one preset, smaller than before; a miss reads the README only", () => {
  for (const tree of TREES) {
    const after = bytes(tree, README);
    assert.ok(after < BYTES_BEFORE, `${tree}: README ${after} B < ${BYTES_BEFORE} B`);
    for (const { prompt, pick } of CASES) {
      const files = route(tree, pick);
      const others = presets(read(tree, README)).filter((id) => id !== pick).map((id) => `idea/presets/${id}.md`);
      for (const f of others) assert.ok(!files.includes(f), `${tree} "${prompt}": ${f} is not loaded`);
      const before = BYTES_BEFORE + (pick ? bytes(tree, `idea/presets/${pick}.md`) : 0);
      assert.equal(cost(tree, files), before - (BYTES_BEFORE - after), `${tree} "${prompt}": saves exactly the README cut`);
      assert.ok(cost(tree, files) < before, `${tree} "${prompt}": ${cost(tree, files)} B < ${before} B`);
    }
    // Loading every alternative, what a reader would do without the table's pick, costs far more than one match.
    const all = cost(tree, route(tree, null)) + presets(read(tree, README)).reduce((t, id) => t + bytes(tree, `idea/presets/${id}.md`), 0);
    assert.ok(cost(tree, route(tree, "saas")) < all, `${tree}: one preset is cheaper than all five`);
  }
});

test("AC-12-4 catches: a shorter README that drops a choice, the override or the miss, or differing host copies", () => {
  const text = read(TREES[0], README);
  const cuts = [
    ["a dropped alternative", text.replace(`${ROWS[3]}\n`, "")],
    ["a dropped override", text.replace(" Anything the person changes wins.", "")],
    ["a dropped unmatched case", text.replace("No good fit? Skip presets and grill from scratch.\n", "")],
    ["a dropped confirm rule", text.replace(" **Confirm** its answers instead of asking from zero.", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  assert.deepEqual(presets(cuts[0][1]).length, 4, "the dropped alternative is gone from the picker");
  const drifted = text.replace("grill from scratch", "grill from zero");
  assert.notEqual(drifted, read(TREES[1], README), "a differing host copy is caught by the identity check");
});
