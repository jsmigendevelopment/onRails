import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3664 slice 3: an ordinary sweep finishes sweep-end.md without loading a retrospective that is not due, nor the
// stopgap retire and exit-2 procedure it has no result for. The due check, recording and rearm stay on the default path;
// each conditional result still reaches its whole procedure. The failure this catches: a routine path that drops a
// step, or a pointer whose section no longer holds every step it had inline.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const FILE = "skills/coordinate/references/sweep-end.md";
const end = read(`.agents/${FILE}`);
const bytes = (s) => Buffer.byteLength(s, "utf8");
// Before (aimain 02d2b0a2): an ordinary sweep read lines 1-27, then the stop line 31: 6,194 B.
const BEFORE = 6194;
const SKIP = "Only when `land` printed a records pull request number. Otherwise skip to \"Retro not due?\" below.\n";
const STOP = "**Retro not due?** Stop here: the rest of this file is only for a `due --since <time>` result.";
const ordinary = end.slice(0, end.indexOf(SKIP) + SKIP.length) + STOP;
/** The body of the `## <name>` section, up to the next heading or the stop line. */
const section = (name) => {
  const at = end.indexOf(`\n## ${name}\n`);
  assert.ok(at >= 0, `sweep-end.md has "## ${name}"`);
  const body = end.slice(at + name.length + 5);
  const next = [body.indexOf("\n## "), body.indexOf(STOP)].filter((i) => i >= 0);
  return body.slice(0, Math.min(...next));
};
// The steps that left the routine bullets, word for word as they stood inline on aimain 02d2b0a2.
const STOPGAP_STEPS = [
  "Commit a row right after `add`, before the next `check`: `check` reads only the rows committed at `HEAD`, and exits 2, running nothing, on an uncommitted, changed, staged or untracked table or a row of any other form.",
  "A row that prints `stopgap <id> retired: check passed` ends its gate in this same turn: lift the hold it stood for, say so in the post, and land the changed `docs/stopgaps.md` as a docs-only pull request (rule 12).",
  "Exit 2: say why in the report, and treat every row as still open.",
];

test("AC-3664-3: the .claude copy of sweep-end.md matches the source", () => {
  assert.equal(read(`.claude/${FILE}`), end);
});

test("AC-3664-3: retro not due, the ordinary sweep keeps the due check, recording and rearm, and loads no conditional procedure", () => {
  const order = ["record new real-use runs for Uplink", "clean up screenshots", "**orphan check:**", "**stopgaps:**",
    "Only a row in the table is a gate: a gate with no row is ignored.", "`stopgap <id> open <age>`",
    "A `retired` line or exit 2: \"Stopgap results\".", "**ledger check:**", "**wait check:**", "waits.mjs --github",
    "**land the records**", "Nothing printed: every record is on main.", "**retro when due**", "retro-due.mjs sweep",
    "`not due (…)`: start none.", "Exit 2: start none, and put its line in the sweep report.", "**weekly report**",
    "notify.mjs --flush", "**The sweep timer**", "arm the next one", "`T cancelled` and `T supervisor-cancelled`", STOP];
  let at = -1;
  for (const s of order) {
    const i = ordinary.indexOf(s);
    assert.ok(i > at, `ordinary sweep keeps ${s}, in order`);
    at = i;
  }
  for (const s of [...STOPGAP_STEPS, "land --verify <records pr>", "background sub-agent", "proof=pr:retro"]) {
    assert.ok(!ordinary.includes(s), `the ordinary sweep skips: ${s.slice(0, 60)}`);
  }
  assert.ok(bytes(ordinary) < BEFORE, `${bytes(ordinary)} B < ${BEFORE} B`);
});

test("AC-3664-3: a retired stopgap and a stopgap exit 2 each reach their whole procedure", () => {
  const stopgap = section("Stopgap results");
  for (const s of STOPGAP_STEPS) assert.ok(stopgap.includes(s), `"Stopgap results" keeps: ${s.slice(0, 60)}`);
  assert.match(stopgap, /An end check is only `node <repo script> <args>` \(`rules\.md`, "A temporary gate has a row"\)\./);
  // The section sits after the records skip line and before the retro stop, so the ordinary hop passes over it.
  const h = end.indexOf("\n## Stopgap results\n");
  assert.ok(h > end.indexOf(SKIP) && h < end.indexOf(STOP), "\"Stopgap results\" is off the ordinary path");
});

test("AC-3664-3: the end-check form the stopgap section points to is whole in rules.md", () => {
  const rules = read(".agents/skills/coordinate/references/rules.md");
  for (const s of ["- **A temporary gate has a row**", "The script is a `.mjs` file committed in the repo",
    "such as `node scripts/checks/pr-merged.mjs 1597`", "no shell"]) {
    assert.ok(rules.includes(s), `rules.md keeps ${s}`);
  }
});

test("AC-3664-3: retro due, the brief is still reached whole after the stop line", () => {
  const due = end.slice(end.indexOf(STOP) + STOP.length);
  assert.match(due, /\n## Retro due\n/);
  assert.match(due, /`retro-due\.mjs sweep` printed `due --since <time>`: start one background sub-agent/);
  assert.ok(due.includes("Its ledger row: `job=\"retro --since <time>\" kind=agent proof=pr:retro/<date>-run`."));
  assert.match(due, /Don't wait for it\. It runs `\/retro`, never an eval run\./);
});
