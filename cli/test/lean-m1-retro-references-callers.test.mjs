// #3094 slice 1: retro/references/callers.md, condensed. A return (/back) and the loop's scheduled sweep both decide
// here whether a retro starts. The compact form must keep the due command, the sweep's thresholds and exclusions, and
// each caller's scope apart, in fewer UTF-8 bytes than before, and identically on both targets (.agents, .claude).
// Case 1: the shipped copies, the complete example, pass. Case 2: a copy missing one required field or instruction,
// or one that moves text to the other client, fails, and the check names what is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REL = "retro/references/callers.md";
const TREES = [".agents/skills", ".claude/skills"];
// UTF-8 size of each copy before this slice (aimain db271163, both copies identical).
const BEFORE_BYTES = 755;

// What each line must carry, so the two deciders stay distinguishable. A fragment found on another line counts as lost.
const RULES = {
  gate: ["Read this only when you are deciding whether or when to start a retrospective", "(`retro`, Callers)"],
  return: [
    "`/back`", "on every return", "a quiet one too", "`retro-actions.mjs due`", "\"no due retro actions\" needs no model call",
    "the run's scope", "`--since` the last retro", "`retro-due.mjs since`",
  ],
  stop: ["`/afk`", "at the hard stop", "timed layer (#829)", "`--since 1h` or `4h`"],
  sweep: [
    "The loop's sweep (`coordinate` step 10)", "in a background sub-agent", "`scripts/retro-due.mjs sweep` prints `due --since <time>`",
    "the last retro on main is over 24 hours old", "5 or more pull requests merged since",
    "a retro pull request is open", "one is in flight", "today's retro is on main",
  ],
};
const LINE = { gate: /^Read this only/, return: /^- `\/back`/, stop: /^- `\/afk`/, sweep: /^- The loop's sweep/ };

const read = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** Every problem with one copy: a missing line, or a fragment missing from (or moved off) its line. */
function problems(text) {
  const lines = text.split("\n");
  const out = [];
  for (const [part, fragments] of Object.entries(RULES)) {
    const found = lines.filter((l) => LINE[part].test(l));
    if (found.length !== 1) { out.push(`${part}: ${found.length} lines`); continue; }
    for (const f of fragments) if (!found[0].includes(f)) out.push(`${part}: ${f}`);
  }
  if (/references\/[a-z-]+\.md/.test(text)) out.push("sends to another reference");
  return out;
}

/** The pair check: both copies complete, identical, and each under the old size. */
function checkPair(copies) {
  const out = [];
  for (const [tree, text] of Object.entries(copies)) {
    for (const p of problems(text)) out.push(`${tree} ${p}`);
    if (bytes(text) >= BEFORE_BYTES) out.push(`${tree}: ${bytes(text)} B, not under ${BEFORE_BYTES} B`);
  }
  const [a, b] = Object.values(copies);
  if (a !== b) out.push("copies differ");
  return out;
}

const shipped = () => Object.fromEntries(TREES.map((t) => [t, read(t)]));

test("AC-12-1: WHEN a return and a scheduled sweep coincide THEN both targets keep every rule apart in fewer bytes", () => {
  const copies = shipped();
  assert.deepEqual(checkPair(copies), []);
  for (const t of TREES) assert.ok(bytes(copies[t]) < BEFORE_BYTES, `${t}: ${bytes(copies[t])} B < ${BEFORE_BYTES} B`);
  // The return reads the due command; the sweep's thresholds and exclusions are not on the return's line, and the
  // return's due command is not on the sweep's line, so neither caller picks up the other's rule.
  const lines = copies[TREES[0]].split("\n");
  const ret = lines.find((l) => LINE.return.test(l));
  const sweep = lines.find((l) => LINE.sweep.test(l));
  for (const f of ["24 hours", "5 or more", "in flight", "`retro-due.mjs sweep`"]) assert.ok(!ret.includes(f), `return line holds ${f}`);
  for (const f of ["`retro-actions.mjs due`", "`/back`", "`/afk`"]) assert.ok(!sweep.includes(f), `sweep line holds ${f}`);
});

test("AC-12-1 catches: a copy missing any one required field or instruction fails and names it", () => {
  const base = shipped()[TREES[0]];
  for (const [part, fragments] of Object.entries(RULES)) {
    for (const f of fragments) {
      const cut = base.replace(f, "");
      assert.notEqual(cut, base, `${f} is in the shipped copy`);
      const found = checkPair({ [TREES[0]]: cut, [TREES[1]]: cut });
      assert.ok(found.some((p) => p.endsWith(`${part}: ${f}`) || p.endsWith(`${part}: 0 lines`)), `dropping ${f} is caught: ${found}`);
    }
  }
  // A threshold changed rather than dropped is lost too.
  assert.ok(checkPair(Object.fromEntries(TREES.map((t) => [t, base.replace("24 hours", "48 hours")]))).length > 0);
  // A sweep exclusion moved onto the return's line no longer separates the callers.
  const moved = base.replace(", or today's retro is on main", "").replace("(`retro-due.mjs since`)", "(`retro-due.mjs since`), or today's retro is on main");
  assert.ok(checkPair({ [TREES[0]]: moved, [TREES[1]]: moved }).includes(`${TREES[0]} sweep: today's retro is on main`));
});

test("AC-12-1 catches: a shortcut that shifts text to the other client, or saves bytes on one target only", () => {
  const base = shipped()[TREES[0]];
  // The sweep's exclusions cut from .agents but kept on .claude: .agents is incomplete and the copies differ.
  const cut = base.replace(" None while a retro pull request is open, one is in flight, or today's retro is on main.", "");
  const shifted = checkPair({ [TREES[0]]: cut, [TREES[1]]: base });
  assert.ok(shifted.includes("copies differ"), shifted.join("; "));
  assert.ok(shifted.some((p) => p.startsWith(`${TREES[0]} sweep:`)), shifted.join("; "));
  // One target condensed, the other left at the old text: the old copy is not under the old size.
  const old = `${base}${"\n".repeat(BEFORE_BYTES - bytes(base))}`;
  const oneSided = checkPair({ [TREES[0]]: base, [TREES[1]]: old });
  assert.ok(oneSided.some((p) => p.startsWith(`${TREES[1]}: `) && p.includes("not under")), oneSided.join("; "));
  assert.ok(oneSided.includes("copies differ"));
});

test("the selection rule and the sweep's due rule other tests rely on are unchanged", () => {
  for (const t of TREES) {
    const text = read(t);
    assert.match(text, /Read this only when you are deciding whether or when to start a retrospective/);
    assert.match(text, /`scripts\/retro-due\.mjs sweep` prints `due --since <time>`/);
  }
});
