import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3062 slice 4: references/sweep-end.md keeps every end-of-sweep check before a stop line, and moves the retro
// sub-agent's brief after it, under "## Retro due". A sweep whose due check says `not due` stops at the line. A shorter
// read must not lose a mandatory end check, the error branch or the brief a `due` result needs.
const SOURCE = ".agents/skills/coordinate/references/sweep-end.md";
const COPY = ".claude/skills/coordinate/references/sweep-end.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which every sweep had to read in full.
const BEFORE_BYTES = 6945;
const STOP = /^\*\*Retro not due\?\*\* Stop here: the rest of this file is only for a `due --since <time>` result\.$/m;
const BRIEF = "*\"Use the `retro` skill: `/retro --since <time>`, scope `run`. Open its pull request from branch `retro/<date>-run`, titled `Retro: run since <time>`.\"*";

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);

test("AC-1913114-1: WHEN the due check returns no retro THEN the read stops before the brief and keeps every end check", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "sweep-end.md has the stop line");
  // The due check itself, and both no-retro branches, are before the stop.
  assert.match(first, /\*\*retro when due\*\*: in your checkout of main, after `git fetch origin main`, run `node \.agents\/skills\/coordinate\/scripts\/ledger\.mjs list --project <project> --json > <cache>\/<project>-ledger\.json`, then `node \.agents\/skills\/retro\/scripts\/retro-due\.mjs sweep --prs <cache>\/<project>-prs\.json --ledger <cache>\/<project>-ledger\.json`\./);
  assert.match(first, /`not due \(…\)`: start none\./);
  assert.match(first, /Exit 2: start none, and put its line in the sweep report\./);
  // The due branch is still named, and points at its section.
  assert.match(first, /It prints `due --since <time>`\? Start the retro as "Retro due", at the end of this file, says;/);
  // Every mandatory end check stays on the not-due path, in order.
  const checks = [
    "record new real-use runs for Uplink", "clean up screenshots", "`[board] sheet`", "**orphan check:**", "**stopgaps:**",
    "**ledger check:**", "**wait check:**", "**land the records**", "**retro when due**", "**weekly report**",
    "`node .claude/hooks/notify.mjs --flush`", "**Under `/afk`:**", "**The sweep timer**", "Then go back to step 1.",
  ];
  let at = -1;
  for (const c of checks) {
    const i = first.indexOf(c);
    assert.ok(i > at, `the not-due read keeps ${c}, in order`);
    at = i;
  }
  // The brief is not on the not-due path, and that path is shorter than the whole file was.
  assert.ok(!first.includes(BRIEF), "the brief is reserved for a due result");
  assert.doesNotMatch(first, /background sub-agent|proof=pr:retro/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES, `the not-due read is under ${BEFORE_BYTES} B`);
});

test("AC-1913114-1: WHEN the due check prints due THEN the full retro brief is reachable and whole", () => {
  assert.ok(text.indexOf("## Retro due") > cut, "\"Retro due\" comes after the stop line");
  const due = rest.slice(rest.indexOf("\n## Retro due\n"));
  assert.match(due, /`retro-due\.mjs sweep` printed `due --since <time>`: start one background sub-agent, as a step 4 launch inside the in-flight cap and `machine\.mjs check`, briefed /);
  assert.ok(due.includes(BRIEF), "the brief is whole");
  assert.ok(due.includes("Its ledger row: `job=\"retro --since <time>\" kind=agent proof=pr:retro/<date>-run`."));
  assert.match(due, /Don't wait for it\. It runs `\/retro`, never an eval run\./);
});

test("AC-1913114-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "`board.md`", "\"Uplink\"", "`git ls-remote origin 'refs/heads/screenshots/*'`", "`git fetch origin --prune`",
    "`trust.mjs`", "`ask`", "`docs/stopgaps.md`", "`session-mode.mjs stalled --project <project>`",
    "`[lanes] coordination_issue`", "`node .agents/skills/coordinate/scripts/insights.mjs land --repo <owner>/<repo>`", "decision 332-1", "#1962",
    "`references/local-mode.md`", "`insights.md`", "`afk`", "`machine.mjs check`", "`retro`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `sweep-end.md still names ${d}`);
  assert.match(text, /^# End of sweep \(step 10\)$/m);
});
