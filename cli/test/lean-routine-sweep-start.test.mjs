import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3929 slice 1: the second sweep of a day reads only the recurring startup checks in sweep-start.md, in fewer bytes,
// and still checks presence and the hard stop and learns when the daily update check is due. The failure this
// catches: a shorter recurring path that skips the hard stop after the first sweep of the day.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const FILE = "skills/coordinate/references/sweep-start.md";
const source = read(`.agents/${FILE}`);
const bytes = (s) => Buffer.byteLength(s, "utf8");
const DAILY = "\n## Daily: a newer onRails (step 1, on Full)\n";
// Before: a later sweep of the day read sweep-start.md down to the daily heading (lines 1-14 on aimain 775f4a2a): 3,457 B.
const BEFORE = 3457;

/** What a later sweep of the day reads on one host: everything up to and including the daily heading. */
const recurring = (text) => {
  const at = text.indexOf(DAILY);
  assert.ok(at > 0, "the daily section exists");
  return text.slice(0, at + DAILY.length);
};

test("AC-12281005-1: the .claude copy matches the source", () => {
  assert.equal(read(`.claude/${FILE}`), source);
});

for (const host of [".agents", ".claude"]) {
  const path = recurring(read(`${host}/${FILE}`));

  test(`AC-12281005-1 (${host}): the second sweep of a day still checks presence and the hard stop`, () => {
    const presence = path.indexOf("`node .agents/skills/afk/scripts/worklog.mjs presence`");
    const hardStop = path.indexOf("**Past a hard stop**");
    assert.ok(presence > 0, "presence check is on the recurring path");
    assert.ok(hardStop > presence, "the hard stop follows presence on the recurring path");
    assert.match(path, /1\. \*\*Check presence and the automation level\.\*\* Every sweep, not only the first of the day:/);
    assert.match(path.slice(hardStop), /^\*\*Past a hard stop\*\* \(wins over `unknown`\): [^\n]*presence's `--until` has passed\? Follow `afk`'s hard stop: merge nothing, start nothing, arm nothing, and note new pushes for `\/back`\./);
  });

  test(`AC-12281005-1 (${host}): the recurring path says when the update check is due, before any update step`, () => {
    const intro = path.split("\n")[2];
    assert.match(intro, /Stop at "Daily: a newer onRails" below unless the level is Full and this is the day's first sweep/);
    assert.match(intro, /a later sweep that day skips it \(the check keeps its own daily cache\)/);
    for (const s of ["latest.mjs plan", "update-prs.json", "update-onrails"]) assert.ok(!path.includes(s), `${s} is past the stop`);
  });

  test(`AC-12281005-1 (${host}): the recurring path keeps its commands and exits in fewer bytes`, () => {
    for (const s of ["merge-ready.mjs --repo <owner>/<repo>", "`--cap 3`", "`fix #<pr>`", "`escalate #<pr>`", "`release #<pr>`",
      "Exit 1:", "Exit 2:", "Exit 3:", "Exits 2 and 3 continue to step 1.", "`T supervisor-cancelled`", "\"Automation level\" in `docs/stack.md`",
      "pnpm exec wrangler whoami", "pnpm connect --dry-run", "push-secrets.mjs --dry-run --cloud-run", "gh secret list --env test", "🛑 blocker"]) {
      assert.ok(path.includes(s), `keeps ${s}`);
    }
    assert.ok(bytes(path) < BEFORE, `${bytes(path)} B < ${BEFORE} B`);
  });
}
