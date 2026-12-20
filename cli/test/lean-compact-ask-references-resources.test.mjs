// #3250 slice 2 (M1): a session short on memory loads ask's references/resources.md and climbs its six rungs. On
// aimain rung 1 carried the whole worktree-cleanup detail on the same line, so every memory shortfall read it, even with
// no worktree to clean. The cut moves that detail, word for word, to one indented line under rung 1, and adds one cue
// that sends a reader with no worktree leftovers straight to rung 2. Every other word stays, in the source and its host
// copy. Existing checks (lean-ask, short-on-resources, machine-budget, procs-longrun) still pin the ladder's text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/ask/references/resources.md";
const MIRROR = ".claude/skills/ask/references/resources.md";
const bytes = (s) => Buffer.byteLength(s, "utf8");

// The source on aimain before this slice (08a97ae2): its UTF-8 bytes and sha256. With no cue, a reader short on memory
// had to read the whole file, so the whole file is the baseline for that task.
const BASE_BYTES = 2372;
const BASE_SHA = "e83e5c0482fca2a0fc1deebee686303e80fb5548cd25fd0fbe1c210de1cf1613";

const CUE = "Servers or watchers left in a worktree this loop made? Read the indented line below. None? Go on to rung 2.";
const LABEL = "\n   - **Worktrees.**";
const WORKTREE_LINE = "   - **Worktrees.** The one exception";

/** The file with the cut undone: the cue and the indented label removed. Equal to aimain when nothing else changed. */
const restore = (text) => text.replace(` ${CUE}`, "").replace(LABEL, "");
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** What a session with no worktree leftovers reads: every line but the indented worktree line. No cue: all of it. */
function memoryRead(text) {
  if (!text.includes(CUE)) return text;
  return text.split("\n").filter((l) => !l.startsWith(WORKTREE_LINE)).join("\n");
}

// Realistic prompt: "`pnpm check` died out of memory (exit 137) and nothing else of mine is running in a worktree. Free
// room and keep going." Each item it still needs, in order: the ownership limit, its own leftovers one by one, what it
// must never stop, the cue, then rungs 2 to 6 with the measured floor, the bounded wait and the independent work.
const MEMORY_PATH = [
  "never ask the person to free anything, and never touch a process this session didn't start. Climb in order:",
  "1. **Stop your own leftovers.** `node .agents/skills/ask/scripts/procs.mjs list --mine`, then `procs.mjs stop <id>` for each one this session no longer needs",
  "Never stop a running builder, a strongest-tier run (see \"A running job\") or the person's dev server.",
  "Never `stop all`, `stop mine`, `pkill` or `kill <pid>`.",
  CUE,
  "2. **Run less at once.** One builder in flight. The check contract's steps one at a time, never in parallel.",
  "3. **Make each step smaller.** One test worker (`vitest run --maxWorkers=1`, `jest --maxWorkers=1`, `node --test --test-concurrency=1`, `-j1`)",
  "`pnpm check:lowmem` in TanStack Start.",
  "4. **Lower your own floor**",
  "measured (run it once and read its peak",
  "never guessed. A floor you set yourself is never a reason to wait.",
  "5. **Split the work.** Run the slow part (an e2e suite, a big build) on its own, after the rest, or in a cloud session if the profile allows one.",
  "6. **Only then wait,** with a timer and a try limit (rule 15), and keep building other things.",
  "The wait sends one ℹ️ FYI with the reason and the retry time, never a question.",
];
// Worktree detail a session with no worktree leftovers never needs.
const WORKTREE_ONLY = [
  "The one exception to \"never touch a process this session didn't start\" is a worktree this loop made",
  "`procs.mjs stop worktrees --in <folder>` lists what still runs in that one worktree",
  "but leaves what another live agent started.",
  "It says it can't tell where processes run (macOS, Windows)? Say so and go on with the removal.",
  "`procs.mjs stop worktrees` clears this repo's worktrees of servers and watchers older than 3 hours that no live session started",
  "On Full, add `--yes`; below Full, the command lists first and stops nothing until the person says yes.",
];
// Nearby alternative: "Out of memory, and two old review worktrees this loop made still run dev servers." It reads
// rung 1, the cue, the worktree line, then the same rungs 2 to 6.
const WORKTREE_PATH = [...MEMORY_PATH.slice(0, 5), ...WORKTREE_ONLY, ...MEMORY_PATH.slice(5)];

/** Each item missing from `path` or out of order, as a sentence; empty when the path holds. */
function inOrder(path, items, what) {
  const out = [];
  let pos = -1;
  for (const item of items) {
    const i = path.indexOf(item, pos + 1);
    if (i < 0) out.push(`${what} ${path.includes(item) ? "has out of order" : "drops"} "${item}"`);
    else pos = i;
  }
  return out;
}

/** What either reader would miss, or load for nothing, or a word the cut changed; empty when the route holds. */
function problems(text) {
  const out = [];
  if (text.split(CUE).length !== 2) out.push("the cue is missing or repeated");
  if (text.split("\n").filter((l) => l.startsWith(WORKTREE_LINE)).length !== 1) out.push("the worktree line is missing or repeated");
  if (sha(restore(text)) !== BASE_SHA) out.push("a word was edited, added or dropped beyond the cue and the worktree label");
  const path = memoryRead(text);
  out.push(...inOrder(path, MEMORY_PATH, "the memory route"));
  for (const w of WORKTREE_ONLY) if (path.includes(w)) out.push(`the memory route loads "${w}"`);
  out.push(...inOrder(text, WORKTREE_PATH, "the worktree route"));
  return out;
}

test("AC-12-2: WHEN a session lacks memory THEN the ordered recovery steps retain job ownership, bounded waits and independent work", () => {
  const text = read(SOURCE);
  assert.deepEqual(problems(text), []);
  const path = memoryRead(text);
  assert.notEqual(path, text, "a session with no worktree leftovers skips the worktree detail");
  // The six rungs stay, numbered 1 to 6, in order, on the memory route.
  assert.deepEqual([...path.matchAll(/^(\d)\. \*\*/gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6]);
  // The cue closes rung 1's own leftovers and comes before the worktree line and rung 2.
  const cue = text.indexOf(CUE);
  assert.ok(text.indexOf("Never `stop all`, `stop mine`, `pkill` or `kill <pid>`.") < cue);
  assert.ok(cue < text.indexOf(WORKTREE_LINE) && text.indexOf(WORKTREE_LINE) < text.indexOf("2. **Run less at once.**"));
});

test("AC-12-2 alternative: WHEN worktrees this loop made still run servers THEN the worktree detail stays inside rung 1, in full and in order", () => {
  const text = read(SOURCE);
  assert.deepEqual(inOrder(text, WORKTREE_PATH, "the worktree route"), []);
  // The whole worktree detail is one line under rung 1, ending with the guard hook, as the existing checks expect.
  const line = text.split("\n").find((l) => l.startsWith(WORKTREE_LINE));
  assert.match(line, /`procs\.mjs stop worktrees --in <folder>`.*On Full, add `--yes`; below Full, the command lists first and stops nothing until the person says yes\. A hook \(`procs\.mjs guard`\) already blocks a bare dev server and prints the registry line to run instead\.$/);
  for (const w of WORKTREE_ONLY) assert.ok(line.includes(w), `the worktree line keeps "${w}"`);
});

test("AC-12-2 catches: a shorter path that drops a required choice or instruction, or differing host copies", () => {
  const text = read(SOURCE);
  const cuts = [
    ["no cue", text.replace(` ${CUE}`, "")],
    ["the cue placed after the worktree line", text.replace(` ${CUE}`, "").replace("\n2. **Run less", ` ${CUE}\n2. **Run less`)],
    ["the ownership limit moved into the worktree line", text.replace(" Never stop a running builder, a strongest-tier run (see \"A running job\") or the person's dev server.", "").replace("   - **Worktrees.**", "   - **Worktrees.** Never stop a running builder, a strongest-tier run (see \"A running job\") or the person's dev server.")],
    ["the bounded wait dropped", text.replace(" with a timer and a try limit (rule 15),", "")],
    ["the independent work dropped", text.replace(", and keep building other things.", ".")],
    ["the FYI line dropped", text.replace(" The wait sends one ℹ️ FYI with the reason and the retry time, never a question.", "")],
    ["a choice cut: the cloud session", text.replace(", or in a cloud session if the profile allows one", "")],
    ["a worktree choice cut: the macOS, Windows fallback", text.replace(" It says it can't tell where processes run (macOS, Windows)? Say so and go on with the removal.", "")],
    ["rungs out of order", text.replace(/^(2\. .*\n)(3\. .*\n)/m, "$2$1")],
    ["the never-guess rule reworded", text.replace("never guessed.", "not guessed.")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name}: the mutation applies`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  const mirror = read(MIRROR);
  assert.equal(mirror, text, "the .claude host copy matches the source");
  assert.notDeepEqual(problems(mirror.replace("in order:", "in  order:")), [], "a host copy that drifts by one space is caught");
});

test("AC-12-2 bytes: the memory route reads less than on aimain; the file grows by the cue and label only; startup is not measured here", () => {
  const text = read(SOURCE);
  const memory = bytes(memoryRead(text));
  assert.ok(memory < BASE_BYTES, `a session short on memory reads ${memory} B, under aimain's ${BASE_BYTES} B`);
  const line = text.split("\n").find((l) => l.startsWith(WORKTREE_LINE));
  assert.equal(bytes(text) - memory, bytes(line) + 1, "the saving is exactly the worktree line");
  assert.equal(bytes(text) - BASE_BYTES, bytes(` ${CUE}`) + bytes(LABEL), "the whole file grows only by the cue and the label");
  assert.equal(bytes(read(MIRROR)), bytes(text), "the host copy has the same size");
  // Startup is separate: the startup measure still runs on its own and never counts this reference.
  const out = spawnSync(process.execPath, ["scripts/lean/context-size.mjs", "--json"], { cwd: new URL("../..", import.meta.url), encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(Array.isArray(JSON.parse(out.stdout).targets));
  assert.ok(!out.stdout.includes("ask/references/resources.md"), "resources.md is not startup context");
});
