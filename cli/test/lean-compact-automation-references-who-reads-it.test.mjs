// #3251 slice 2 (M1): trace which skill consumes an automation choice.
//
// Route (current instructions): `automation`'s entry file says "Which skill reads a switch? Load
// `references/who-reads-it.md`." and its References row adds "Not needed to read, pick or write the level." The
// reference used to open by restating that load trigger ("Load when you trace which skill reads an automation switch");
// the loader already carries it, so the intro now says only what the map is and that reading or setting the level
// doesn't need it. The `coordinate` and `build` rows of "By skill" lost filler words. Every switch row, every reader,
// both lookup directions (by switch, by skill) and the pr-review Full caveat are unchanged.
//
// Task cost = the entry file's pointer line (unchanged) + the reference for a switch trace; the entry file alone for
// reading or setting the level. The reference is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const REF = "automation/references/who-reads-it.md";
const SKILL = "automation/SKILL.md";
// The reference's UTF-8 bytes on aimain before this slice (99cc0ed2), the same in both trees.
const BYTES_BEFORE = 1060;
const POINTER = "Which skill reads a switch? Load `references/who-reads-it.md`.";
const ROW_NOT_SETUP = "Not needed to read, pick or write the level.";

// Every switch and its readers, exactly as the baseline map offered them.
const BY_SWITCH = {
  Loop: ["coordinate"],
  "Merges, tiny, normal and risky lane": ["coordinate", "pr-review", "issues"],
  "Opens pull requests": ["coordinate", "build"],
  "In flight at once": ["coordinate"],
  "Overnight loop": ["afk"],
  "Ping level": ["notify.mjs", "ask"],
};
const SKILLS = ["`coordinate`", "`build`", "`pr-review`", "`issues`", "`afk`", "`notify.mjs` (via `ask`)"];

// What the reference must keep to tell a reader apart from a setter, and what each reader does with a switch.
const INLINE = [
  "# Who reads it",
  "Reading or setting the level doesn't need this.",
  "## By switch",
  "| Switch | Read by |",
  "`coordinate` merges; `pr-review` says whether the person looks first; `issues` writes who merges into each issue's lane",
  "## By skill",
  "| Skill | Uses it for |",
  "who merges each lane",
  "stop at a pushed branch",
  "| `pr-review` | Whether the verdict says the person must look before merge (below Full; on Full it says no, outside the always-stop list). |",
  "| `issues` | Writing who merges into each issue's lane. |",
  "| `afk` | Whether the loop keeps going overnight. |",
  "| `notify.mjs` (via `ask`) | The ping level. |",
];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");
const size = (text) => Buffer.byteLength(text, "utf8");
function bytes(tree, rel) {
  const n = size(read(tree, rel));
  assert.equal(n, statSync(join(REPO, tree, rel)).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return n;
}

/** The rows of the table under a `## heading`: [first cell, second cell]. */
function rows(text, heading) {
  const at = text.indexOf(`## ${heading}\n`);
  if (at < 0) return [];
  const body = text.slice(at).split(/\n## /)[0];
  return [...body.matchAll(/^\| (.+?) \| (.+?) \|$/gm)].map((m) => [m[1], m[2]]).filter(([a]) => !/^(Switch|Skill|---)$/.test(a));
}

/** Switch → the readers the map names (backticked names, in order). */
function switchMap(text) {
  return Object.fromEntries(rows(text, "By switch").map(([sw, by]) => [sw, [...by.matchAll(/`([^`]+)`/g)].map((m) => m[1])]));
}

const missing = (text) => [
  ...INLINE.filter((l) => !text.includes(l)),
  ...SKILLS.filter((s) => !text.includes(`| ${s} |`)).map((s) => `by skill: ${s}`),
];

/** Everything a switch trace would lose: missing lines, plus any switch whose readers differ from the baseline. */
function problems(text) {
  const map = switchMap(text);
  const drift = Object.entries(BY_SWITCH)
    .filter(([sw, readers]) => JSON.stringify(map[sw]) !== JSON.stringify(readers))
    .map(([sw]) => `switch: ${sw}`);
  return [...missing(text), ...drift];
}

/** The entry file line or row a session follows from `automation`. */
const entry = (tree) => read(tree, SKILL);

/**
 * What a session does with one prompt: a switch trace opens the map and returns the switch's readers and what each
 * uses it for; reading or setting the level stays in the entry file and opens nothing.
 */
function route(tree, text, { kind, sw }) {
  const e = entry(tree);
  assert.ok(e.includes(POINTER), `${tree}: the entry file points at the map`);
  if (kind === "setup") {
    assert.ok(e.includes(ROW_NOT_SETUP), `${tree}: the References row keeps the map out of setup`);
    return { opens: false, readers: [] };
  }
  const readers = switchMap(text)[sw] ?? [];
  const uses = Object.fromEntries(rows(text, "By skill").map(([s, u]) => [s.replace(/`/g, ""), u]));
  return { opens: true, readers, uses: readers.filter((r) => r !== "ask").map((r) => uses[r === "notify.mjs" ? "notify.mjs (via ask)" : r]) };
}

// A realistic merge-switch trace, a nearby alternative (another switch), and the setup path that needs no map.
const CASES = [
  { prompt: "On Recommended, who actually merges a normal-lane PR, and does the person still look first?", kind: "trace", sw: "Merges, tiny, normal and risky lane" },
  { prompt: "If I turn off opening pull requests, which skills change what they do?", kind: "trace", sw: "Opens pull requests" },
  { prompt: "Switch this project to Full automation", kind: "setup" },
];

test("AC-12-2: both host copies are identical and keep every switch mapping, both lookups and the lookup/setup split", () => {
  const [a, b] = TREES.map((tree) => read(tree, REF));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, REF);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing`);
    assert.deepEqual(switchMap(text), BY_SWITCH, `${tree}: every switch, every reader`);
    const skills = rows(text, "By skill").map(([s]) => s.replace(/`/g, ""));
    for (const readers of Object.values(switchMap(text))) {
      for (const r of readers) if (r !== "ask") assert.ok(skills.some((s) => s.startsWith(r)), `${tree}: ${r} has a By skill row`);
    }
    assert.ok(text.indexOf("## By switch") < text.indexOf("## By skill"), `${tree}: by switch, then by skill`);
    const e = entry(tree);
    for (const line of [POINTER, ROW_NOT_SETUP]) assert.ok(e.includes(line), `${tree}: the entry file keeps "${line}"`);
  }
});

test("AC-12-2: a merge-switch trace and a nearby switch read the pointer plus the smaller map; setting the level reads the entry file only", () => {
  for (const tree of TREES) {
    const after = bytes(tree, REF);
    assert.ok(after < BYTES_BEFORE, `${tree}: reference ${after} B < ${BYTES_BEFORE} B`);
    const text = read(tree, REF);
    const pointer = size(POINTER);
    for (const c of CASES) {
      const got = route(tree, text, c);
      if (c.kind === "setup") {
        assert.equal(got.opens, false, `${tree} "${c.prompt}": setup opens no map`);
        continue;
      }
      assert.deepEqual(got.readers, BY_SWITCH[c.sw], `${tree} "${c.prompt}": every reader of the switch`);
      for (const u of got.uses) assert.ok(u, `${tree} "${c.prompt}": each reader says what it uses the switch for`);
      assert.ok(pointer + after < pointer + BYTES_BEFORE, `${tree} "${c.prompt}": ${pointer + after} B < ${pointer + BYTES_BEFORE} B`);
    }
    const merge = route(tree, text, CASES[0]);
    assert.match(merge.uses.join(" "), /who merges each lane/, `${tree}: coordinate merges`);
    assert.match(merge.uses.join(" "), /below Full; on Full it says no/, `${tree}: pr-review's Full caveat`);
    assert.match(merge.uses.join(" "), /who merges into each issue's lane/, `${tree}: issues writes the lane`);
  }
});

test("AC-12-2 catches: a shorter map that drops a reader, a switch, a skill row, the Full caveat or the setup split, or differing host copies", () => {
  const text = read(TREES[0], REF);
  const cuts = [
    ["a dropped merge reader", text.replace("; `issues` writes who merges into each issue's lane", "")],
    ["a dropped switch", text.replace("| Overnight loop | `afk` |\n", "")],
    ["a dropped skill row", text.replace("| `build` | Open the pull request, or stop at a pushed branch. |\n", "")],
    ["a dropped Full caveat", text.replace(" (below Full; on Full it says no, outside the always-stop list)", "")],
    ["a dropped setup split", text.replace(" Reading or setting the level doesn't need this.", "")],
    ["a merged-away lookup", text.replace(/## By skill[\s\S]*$/, "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(size(cut) < size(text), `${name} is shorter`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.notDeepEqual(switchMap(cuts[0][1]), BY_SWITCH, "a dropped merge reader changes the mapping");
  assert.deepEqual(route(TREES[0], cuts[0][1], CASES[0]).readers, ["coordinate", "pr-review"], "the merge trace loses issues");
  const drifted = text.replace("stop at a pushed branch", "stop at a branch");
  assert.notEqual(drifted, read(TREES[1], REF), "a differing host copy is caught by the identity check");
});
