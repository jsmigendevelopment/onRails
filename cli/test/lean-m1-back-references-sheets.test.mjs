// #3094 slice 2: back/references/sheets.md, shortened. A return with a sheet configured reads this before the return
// report. The compact form must keep the Presence tab's read-then-write order, the stale message and the worklog's
// append-before-mark sequence explicit, in fewer UTF-8 bytes than before, and identically on both targets
// (.agents, .claude). Case 1: the shipped copies, the complete example, pass. Case 2: a copy missing one required field
// or instruction, one with a step out of order, or one that moves text to the other client, fails and names what broke.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REL = "back/references/sheets.md";
const TREES = [".agents/skills", ".claude/skills"];
// UTF-8 size of each copy before this slice (aimain b5999745, both copies identical).
const BEFORE_BYTES = 971;

const STALE = "*\"An /afk from <since> was never ended, so the loop treated you as unknown.\"*";
const READ = "read the Presence tab and note whether it's a stale away";
const WRITE = "**After** it, write the Presence tab, so it says `here` everywhere";
const APPEND = "append each line as a row (time, project, event, machine, branch, note)";
const MARK = "then `node .agents/skills/afk/scripts/worklog.mjs pending --mark`";

// What each line must carry. A fragment found on another line counts as lost.
const RULES = {
  gate: [
    "`/back` step 0", "`[board] sheet`", "`[worklog] sheet`", "in the profile", "the Google Sheets connector",
    "presence command, report line and who to tell stay in `SKILL.md`",
  ],
  presenceHeading: ["## Presence tab (`[board] sheet`)"],
  presence: [
    "**Before** `worklog.mjs presence back`", READ, "\"The Presence tab\" in `../../coordinate/board.md`", WRITE,
    "A stale tab counts as `staleAway` true", STALE,
  ],
  worklogHeading: ["## Worklog sheet (`[worklog] sheet`)"],
  worklog: [
    "Run `node .agents/skills/afk/scripts/worklog.mjs pending`,", APPEND, MARK,
    "Cloud sessions keep hours this way", "their local log disappears with the container",
  ],
};
const LINE = {
  gate: /^Load only/, presenceHeading: /^## Presence tab/, presence: /^\*\*Before\*\*/,
  worklogHeading: /^## Worklog sheet/, worklog: /^Run `node/,
};
// Steps that must come in this order on their line: read before write, append before mark.
const ORDER = { presence: ["**Before** `worklog.mjs presence back`", READ, WRITE, STALE], worklog: [APPEND, MARK] };

const read = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** Every problem with one copy: a missing line, a fragment missing from (or moved off) its line, or a step out of order. */
function problems(text) {
  const lines = text.split("\n");
  const out = [];
  for (const [part, fragments] of Object.entries(RULES)) {
    const found = lines.filter((l) => LINE[part].test(l));
    if (found.length !== 1) { out.push(`${part}: ${found.length} lines`); continue; }
    for (const f of fragments) if (!found[0].includes(f)) out.push(`${part}: ${f}`);
    const steps = (ORDER[part] ?? []).map((f) => found[0].indexOf(f));
    if (steps.every((i) => i >= 0) && steps.some((i, n) => n > 0 && i < steps[n - 1])) out.push(`${part}: out of order`);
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
const both = (text) => Object.fromEntries(TREES.map((t) => [t, text]));

test("AC-12-2: WHEN a return finds pending rows and a stale presence tab THEN read/write order, stale message and append-before-mark stay explicit in fewer bytes", () => {
  const copies = shipped();
  assert.deepEqual(checkPair(copies), []);
  for (const t of TREES) assert.ok(bytes(copies[t]) < BEFORE_BYTES, `${t}: ${bytes(copies[t])} B < ${BEFORE_BYTES} B`);
  // The stale tab and the pending rows are handled on separate lines: the worklog line holds no Presence step, and the
  // Presence line holds no worklog command.
  const lines = copies[TREES[0]].split("\n");
  const presence = lines.find((l) => LINE.presence.test(l));
  const worklog = lines.find((l) => LINE.worklog.test(l));
  for (const f of ["pending", "--mark", "(time, project"]) assert.ok(!presence.includes(f), `presence line holds ${f}`);
  for (const f of ["Presence tab", "staleAway", "presence back"]) assert.ok(!worklog.includes(f), `worklog line holds ${f}`);
});

test("AC-12-2 catches: a copy missing any one required field or instruction fails and names it", () => {
  const base = shipped()[TREES[0]];
  for (const [part, fragments] of Object.entries(RULES)) {
    for (const f of fragments) {
      const cut = base.replace(f, "");
      assert.notEqual(cut, base, `${f} is in the shipped copy`);
      const found = checkPair(both(cut));
      assert.ok(found.some((p) => p.endsWith(`${part}: ${f}`) || p.endsWith(`${part}: 0 lines`)), `dropping ${f} is caught: ${found}`);
    }
  }
  // A worklog column dropped from the row list is lost too.
  assert.ok(checkPair(both(base.replace("machine, branch, ", "branch, "))).length > 0);
});

test("AC-12-2 catches: the Presence tab written before it is read, or rows marked before they are appended", () => {
  const base = shipped()[TREES[0]];
  const swap = (text, a, b) => text.replace(a, "\u0000").replace(b, a).replace("\u0000", b);
  const writeFirst = swap(base, READ, WRITE);
  assert.ok(checkPair(both(writeFirst)).includes(`${TREES[0]} presence: out of order`), checkPair(both(writeFirst)).join("; "));
  const markFirst = swap(base, APPEND, MARK);
  assert.ok(checkPair(both(markFirst)).includes(`${TREES[0]} worklog: out of order`), checkPair(both(markFirst)).join("; "));
});

test("AC-12-2 catches: a shortcut that shifts text to the other client, or saves bytes on one target only", () => {
  const base = shipped()[TREES[0]];
  // The stale message cut from .agents but kept on .claude: .agents is incomplete and the copies differ.
  const shifted = checkPair({ [TREES[0]]: base.replace(` ${STALE}`, ""), [TREES[1]]: base });
  assert.ok(shifted.includes("copies differ"), shifted.join("; "));
  assert.ok(shifted.includes(`${TREES[0]} presence: ${STALE}`), shifted.join("; "));
  // One target shortened, the other left at the old size: the old copy is not under the old size.
  const old = `${base}${"\n".repeat(BEFORE_BYTES - bytes(base))}`;
  const oneSided = checkPair({ [TREES[0]]: base, [TREES[1]]: old });
  assert.ok(oneSided.some((p) => p.startsWith(`${TREES[1]}: `) && p.includes("not under")), oneSided.join("; "));
  assert.ok(oneSided.includes("copies differ"));
});

test("the phrases the earlier #2673 return-path tests match in sheets.md are unchanged, in order", () => {
  const phrases = [
    READ, "\"The Presence tab\" in `../../coordinate/board.md`", "write the Presence tab, so it says `here` everywhere",
    "A stale tab counts as `staleAway` true", "`node .agents/skills/afk/scripts/worklog.mjs pending`",
    "(time, project, event, machine, branch, note)", "`node .agents/skills/afk/scripts/worklog.mjs pending --mark`",
    "their local log disappears with the container",
  ];
  for (const t of TREES) {
    const text = read(t);
    let at = -1;
    for (const p of phrases) { const next = text.indexOf(p, at + 1); assert.ok(next > at, `${t}: ${p}, in order`); at = next; }
  }
});
