import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3931 slice 3: a job whose account label is already configured reads routing/references/accounts.md only up to its
// end-of-path line. That path must still carry who owns the job and how a job for another account is handed off,
// with fewer bytes than before and without account setup. Both skill trees hold the same file.
const SOURCE = ".agents/skills/routing/references/accounts.md";
const COPY = ".claude/skills/routing/references/accounts.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The assigned-account path (start of file to the end of the stop line) on aimain ca1dc10d, before this slice.
const BEFORE_PATH_BYTES = 2541;
const STOP = "**End of the assigned-account path.** Setting up accounts reads on.";

/** The assigned-account reading path: the file up to and including the stop line, or null without one. */
function assignedPath(text) {
  const i = text.indexOf(STOP);
  return i === -1 ? null : text.slice(0, i + STOP.length);
}

// What a reader with a configured label must still find on the path: ownership, then the handoff.
const OWNERSHIP = [
  /\*\*Never rotate accounts\.\*\* Never spread, balance or move work between subscription accounts\. Never fall back to another account\./,
  /\*\*Each app has a home account,\*\* and its jobs run there\./,
  /Never to a second Claude account\./,
  /An account owns a job when the project is in its `projects` and the job in its `jobs` \(`"\*"` matches any\)\. A project named outright beats `"\*"`\./,
  /^- Nothing matches: the account this session runs on\.$/m,
  /Two match equally: below Full, ask the person \(a ⏳ decision\)\. On Full, take the one listed first in `\[accounts\]`, record it as "AI pick, not reviewed" and put it in the FYI\./,
  /A cloud session runs on the account named in its brief\. Not sure\? Ask once\./,
];
const HANDOFF = [
  /^## A job for another account$/m,
  /Don't run it here\. Write a ready-to-paste prompt for that account's session/,
  /keep going with this account's work/,
  /^For <label> \(<tool>\) · <job> · <project>$/m,
  /^Cloud: {2}CLAUDE_CONFIG_DIR=<config_dir> claude --cloud "<the brief>"$/m,
  /^Local: {2}CLAUDE_CONFIG_DIR=<config_dir> claude "<the brief>"$/m,
  /^The brief: This session runs on the <label> account\. <the job's normal brief: issue, branch, skills to use>\.$/m,
  /Codex: local `CODEX_HOME=<config_dir> codex "<the brief>"`; cloud \(experimental\) `CODEX_HOME=<config_dir> codex cloud exec --env <env id> "<the brief>"`\./,
  /`claude --cloud` starts on the account that folder is signed in to, for the current repo\./,
];
const SETUP = /^## (?:Ask once|Sign each one in|Write the profile)$|claude auth login|codex login|Setup step for you/m;

/** Every reason the text fails the assigned-account path; empty when it passes. */
function problems(text) {
  const path = assignedPath(text);
  if (path === null) return ["no end-of-path line"];
  const out = [];
  if (!/Already have a configured account label\? Read "The rule", "Which account owns a job" and "A job for another account", then stop at the end-of-path line\./.test(path)) out.push("no router line");
  for (const re of [...OWNERSHIP, ...HANDOFF]) if (!re.test(path)) out.push(`missing ${re}`);
  if (SETUP.test(path)) out.push("account setup on the path");
  // The handoff comes after ownership, and the prompt keeps naming the owning account.
  if (path.indexOf("## Which account owns a job") > path.indexOf("## A job for another account")) out.push("handoff before ownership");
  return out;
}

const text = read(SOURCE);

test("AC-12281007-3: WHEN a job has a configured label THEN both copies reach ownership and handoff rules without account setup, in fewer bytes", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const [name, t] of [[SOURCE, text], [COPY, read(COPY)]]) {
    assert.deepEqual(problems(t), [], `${name}: the assigned path is complete`);
    const now = Buffer.byteLength(assignedPath(t), "utf8");
    assert.ok(now < BEFORE_PATH_BYTES, `${name}: the path is ${now} B, under the ${BEFORE_PATH_BYTES} B before`);
    process.stdout.write(`${name}: assigned path ${BEFORE_PATH_BYTES} B -> ${now} B (${now - BEFORE_PATH_BYTES} B)\n`);
  }
});

test("AC-12281007-3: WHEN accounts are set up instead THEN the moved overview and every setup step still follow the stop line", () => {
  const rest = text.slice(assignedPath(text).length);
  assert.match(rest, /The person sets which projects and jobs each account owns, and the split stays fixed\./);
  const order = ["## Ask once", "## Sign each one in", "## Write the profile"].map((h) => rest.indexOf(h));
  assert.ok(order.every((i) => i >= 0), "every setup heading is after the stop line");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "ask, sign in, then write the profile");
  assert.match(rest, /CLAUDE_CONFIG_DIR=~\/\.claude-<key> claude auth login/);
  assert.match(rest, /CODEX_HOME=~\/\.codex-<key> codex login/);
});

test("AC-12281007-3 catches: losing account ownership on handoff", () => {
  const broken = {
    "the brief no longer names the owning account": text.replace("The brief: This session runs on the <label> account. ", "The brief: "),
    "the handoff runs the job here": text.replace("Don't run it here. Write a ready-to-paste prompt for that account's session", "Run it here, or write a prompt for that account's session"),
    "this account's own work is dropped": text.replace(", and keep going with this account's work:", ":"),
    "ownership is cut from the path": text.replace(/## Which account owns a job[\s\S]*?(?=\n## )/, ""),
    "the stop line is gone": text.replace(STOP, ""),
    "setup moved onto the path": text.replace(STOP, "## Ask once\n\n" + STOP),
  };
  for (const [why, t] of Object.entries(broken)) {
    assert.notEqual(t, text, `${why}: the mutation applies`);
    assert.notDeepEqual(problems(t), [], `${why} is caught`);
  }
});
