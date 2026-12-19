import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3036 slice 3: the daily update check sits in its own section after steps 0 and 1, behind a stop line, so the second
// sweep of a day reads only the repeated steps. The failure this catches: a shorter path that loses a required step.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const SOURCE = ".agents/skills/coordinate/references/sweep-start.md";
const COPY = ".claude/skills/coordinate/references/sweep-start.md";
// sweep-start.md at f5881ead8b01, before the split: every sweep read the whole file.
const BEFORE_BYTES = 4725;
const DAILY = "## Daily: a newer onRails (step 1, on Full)";

const text = read(SOURCE);
const at = text.indexOf(`\n${DAILY}\n`);
/** What a later sweep of the day reads: everything up to and including the daily heading, where it stops. */
const repeated = at < 0 ? text : text.slice(0, at + DAILY.length + 2);
const daily = at < 0 ? "" : text.slice(at + 1);

test("the copy matches the source", () => {
  assert.equal(read(COPY), text);
});

test("AC-sweepstart-1: the second sweep of a day keeps presence, hard stop, level and deploy readiness", () => {
  assert.ok(at > 0, "the daily section exists");
  const keep = [
    "merge-ready.mjs --repo <owner>/<repo>", "`--cap 3`", "Exit 3", "`fix #<pr>`", "`escalate #<pr>`", "`release #<pr>`",
    "worklog.mjs presence", "--shared", "\"The Presence tab\" in `board.md`", "`away`", "`unknown`",
    "**Past a hard stop**", "presence's `--until`", "merge nothing, start nothing, arm nothing",
    "**The supervisor below Full**", "`T supervisor-cancelled`", "On Full it stays.",
    "\"Automation level\" in `docs/stack.md`", "hands-on", "never merge",
    "**Can the next merge reach the test site?**", "never a value", "`ci = \"local\"`", "pnpm exec wrangler whoami",
    "pnpm connect --dry-run", "push-secrets.mjs --dry-run", "`.env.cloudflare.local`", "never open it", "gcloud auth list",
    "--cloud-run", "gh secret list --env test", "🛑 blocker", "`secrets` checklist", "park it under \"Waiting on you\"",
  ];
  for (const phrase of keep) assert.ok(repeated.includes(phrase), `repeated path keeps ${phrase}`);
});

test("AC-sweepstart-1: the repeated path names when to stop and when to read the daily branch", () => {
  const intro = repeated.split("\n")[2];
  assert.match(intro, /Stop at "Daily: a newer onRails" below unless the level is Full and this is the day's first sweep/);
  assert.match(intro, /Below Full, run nothing there: `back` and the session start show the one-line suggestion\./);
  for (const phrase of ["latest.mjs plan", "update-prs.json", "update-onrails"]) {
    assert.ok(!repeated.includes(phrase), `the daily step ${phrase} is out of the repeated path`);
  }
});

test("AC-sweepstart-1: the daily branch keeps its trigger, cache and every step", () => {
  assert.match(daily, /On Full, once a day \(the check keeps its own daily cache, so a sweep that already ran it costs nothing\)/);
  const keep = [
    "pulls?state=open&per_page=100\" --paginate --slurp", "edit-data.mjs > <cache>/<project>-update-prs.json",
    "issues?state=open&per_page=100", "<cache>/<project>-update-issues.json",
    "update/scripts/latest.mjs plan --prs <cache>/<project>-update-prs.json --issues <cache>/<project>-update-issues.json",
    "\"Update onRails to <version>\"", "`feat/<n>-update-onrails`", "check-issue-readiness.mjs", "the claim is recorded",
    "\"On Full, as a pull request\"", "steps 6 and 7", "`wait`: open no update", "cached PR authorship is unverified",
    "`[updates] on_full = \"suggest\"`", "Exit 2: a list can't be read, so open nothing.",
  ];
  for (const phrase of keep) assert.ok(daily.includes(phrase), `daily branch keeps ${phrase}`);
  assert.match(daily, /a major also gets an ℹ️ FYI/);
});

test("AC-sweepstart-2: the second sweep of a day reads fewer UTF-8 bytes than the old full source", () => {
  const bytes = Buffer.byteLength(repeated, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `${bytes} B < ${BEFORE_BYTES} B`);
});
