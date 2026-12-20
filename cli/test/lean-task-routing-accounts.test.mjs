import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3067 slice 5: references/accounts.md puts the assigned-account path ("The rule", "Which account owns a job",
// "A job for another account") first and ends it with a stop line, so a builder that already has a configured account
// label reads only that part. Enrollment ("Ask once", "Sign each one in", "Write the profile") reads on. A shorter first
// read must not lose the cloud and local examples, the required account statement, or a destination the file named.
const SOURCE = ".agents/skills/routing/references/accounts.md";
const COPY = ".claude/skills/routing/references/accounts.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5), which an assigned-account reader had to read in full.
const BEFORE_BYTES = 5677;
const STOP = /^\*\*End of the assigned-account path\.\*\* Setting up accounts reads on\.$/m;

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);

test("AC-1913165-1: WHEN a builder already has a configured account label THEN the first read has the cloud and local examples and the account statement, without enrollment", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "accounts.md has the assigned-account stop line");
  // The opening routes the reader and says where the path stops.
  assert.match(first, /Already have a configured account label\? Read "The rule", "Which account owns a job" and "A job for another account", then stop at the end-of-path line\./);
  // The rule, whole.
  assert.match(first, /\*\*Never rotate accounts\.\*\* Never spread, balance or move work between subscription accounts\. Never fall back to another account\./);
  assert.match(first, /\*\*Each app has a home account,\*\* and its jobs run there\./);
  assert.match(first, /Never to a second Claude account\./);
  // Which account owns a job: every branch.
  assert.match(first, /An account owns a job when the project is in its `projects` and the job in its `jobs` \(`"\*"` matches any\)\. A project named outright beats `"\*"`\./);
  assert.match(first, /^- Nothing matches: the account this session runs on\.$/m);
  assert.match(first, /On Full, take the one listed first in `\[accounts\]`, record it as "AI pick, not reviewed" and put it in the FYI\.$/m);
  assert.match(first, /A cloud session runs on the account named in its brief\. Not sure\? Ask once\./);
  // A job for another account: cloud and local examples stay distinct, and the brief keeps the account statement.
  assert.match(first, /^Cloud: {2}CLAUDE_CONFIG_DIR=<config_dir> claude --cloud "<the brief>"$/m);
  assert.match(first, /^Local: {2}CLAUDE_CONFIG_DIR=<config_dir> claude "<the brief>"$/m);
  assert.match(first, /^The brief: This session runs on the <label> account\. <the job's normal brief: issue, branch, skills to use>\.$/m);
  assert.match(first, /Codex: local `CODEX_HOME=<config_dir> codex "<the brief>"`; cloud \(experimental\) `CODEX_HOME=<config_dir> codex cloud exec --env <env id> "<the brief>"`\./);
  assert.match(first, /Show the cloud line first when `\[sessions\] prefer = "cloud"`/);
  // No enrollment before the stop line.
  assert.doesNotMatch(first, /^## (?:Ask once|Sign each one in|Write the profile)$/m);
  assert.doesNotMatch(first, /claude auth login|codex login|Setup step for you/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES / 2, `the first read is under half of ${BEFORE_BYTES} B`);
});

test("AC-1913165-1: WHEN accounts are being set up instead THEN the rest keeps ask, sign-in and profile steps in order", () => {
  const at = (s) => {
    const i = rest.indexOf(s);
    assert.ok(i >= 0, `the rest still has ${s}`);
    return i;
  };
  const order = ["## Ask once", "## Sign each one in", "## Write the profile"].map(at);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "ask, then sign in, then write the profile");
  assert.match(rest, /CLAUDE_CONFIG_DIR=~\/\.claude-<key> claude auth login/);
  assert.match(rest, /CODEX_HOME=~\/\.codex-<key> codex login/);
  assert.match(rest, /No other accounts\? Leave `\[accounts\]` empty and stop\./);
  assert.match(rest, /\*"Accounts: <label> owns <projects\/jobs>; fixed\."\*/);
  // Each section appears once: the assigned-account sections only before the stop line.
  assert.doesNotMatch(rest, /^## (?:The rule|Which account owns a job|A job for another account)$/m);
});

test("AC-1913165-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "`/idea`", "`/join`", "`[accounts]`", "`routing`", "\"Where a job runs\"", "the `ask` skill", "`secrets` checklist",
    "`docs/profile.toml`", "`~/.onrails/profile.toml`", "`docs/decisions.md`", "`npx onrails accounts`", "`npx onrails doctor`",
    "code.claude.com/docs/en/authentication", "jsmigendevelopment/onRails", "core@onrails", "`claude setup-token`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `accounts.md still names ${d}`);
  assert.match(text, /^# Accounts: a fixed split by job or project$/m);
  // Every section is moved, not cut: the file is the old one plus the router and stop lines.
  assert.ok(Buffer.byteLength(text, "utf8") - BEFORE_BYTES < 400, "only the router and stop lines are added");
});
