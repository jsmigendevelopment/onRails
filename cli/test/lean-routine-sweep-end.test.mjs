import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3929 slice 5: a pass with no retro due reads sweep-end.md from the top to the records skip line, then the stop line.
// That read still reaches the board refresh, the cleanup and the next timer decision, with fewer bytes, and never the
// retro procedure. The rare `land` and wait-check details moved off that read and stay whole in their own section.
// The failure this catches: dropping cleanup when the retro is skipped.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const FILE = "skills/coordinate/references/sweep-end.md";
const end = read(`.agents/${FILE}`);
const bytes = (s) => Buffer.byteLength(s, "utf8");
// Before (aimain 775f4a2a): the same read, lines 1-22 plus the stop line, was 5,586 B.
const BEFORE = 5586;
const SKIP = "Only when `land` printed a records pull request number. Otherwise skip to \"Retro not due?\" below.\n";
const STOP = "**Retro not due?** Stop here: the rest of this file is only for a `due --since <time>` result.";
const routine = (text) => text.slice(0, text.indexOf(SKIP) + SKIP.length) + STOP;
const DETAILS = "\n## Land and wait details\n";

test("AC-12281005-5: the .claude copy of sweep-end.md matches the source", () => {
  assert.equal(read(`.claude/${FILE}`), end);
});

for (const host of [".agents", ".claude"]) {
  test(`AC-12281005-5 (${host}): no retro due, the pass reaches board refresh, cleanup and the timer decision in fewer bytes`, () => {
    const text = read(`${host}/${FILE}`);
    assert.ok(text.includes(SKIP) && text.includes(STOP), "the skip and stop lines are there");
    const path = routine(text);
    const order = [
      "render the board", "clean up screenshots", "`git ls-remote origin 'refs/heads/screenshots/*'`",
      "closed unmerged", "is gone from origin", "once the test site is live, each whose pull request merged",
      "**orphan check:**", "**stopgaps:**", "**ledger check:**", "**wait check:**", "Exit 2: say why in the report;",
      "**land the records**", "`held: <n> records, oldest <m> min; lands at 12 records, 90 min or with --now` line: nothing to do this sweep.",
      "**retro when due**", "`not due (…)`: start none.", "notify.mjs --flush", "**The sweep timer**", "arm the next one",
      "Any other sweep arms nothing.", "`T cancelled` and `T supervisor-cancelled`", "Then go back to step 1.", STOP,
    ];
    let at = -1;
    for (const s of order) {
      const i = path.indexOf(s);
      assert.ok(i > at, `the no-retro pass keeps ${s}, in order`);
      at = i;
    }
    for (const s of ["background sub-agent", "proof=pr:retro", "/retro --since <time>", "land --verify <records pr>", "other flags exit 2"]) {
      assert.ok(!path.includes(s), `the no-retro pass skips ${s}`);
    }
    assert.ok(bytes(path) < BEFORE, `${bytes(path)} B < ${BEFORE} B`);
  });
}

test("AC-12281005-5: the land and wait details are whole off the routine read, and each pointer names that section", () => {
  const at = end.indexOf(DETAILS);
  assert.ok(at > end.indexOf(SKIP) && at < end.indexOf(STOP), "the section sits between the skip and stop lines");
  const body = end.slice(at, end.indexOf(STOP));
  for (const s of ["`land` takes only `--repo`, `--verify <pr>` and `--now` (`--verify` alone); other flags exit 2.",
    "Held records stay in your checkout for the next sweep", "`afk` and `back` run `land --now` at the hard stop",
    "names others to close", "the list holds only the first 100", "`comments` in first, as `board.md`, \"Render\", says."]) {
    assert.ok(body.includes(s), `the section keeps ${s}`);
  }
  const path = routine(end);
  assert.match(path, /\*\*wait check:\*\*[^\n]*100 comments or more: "Land and wait details" first/);
  assert.match(path, /\*\*land the records\*\*[^\n]*Its flags: "Land and wait details"\./);
});
