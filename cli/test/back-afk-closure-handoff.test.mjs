// #1133: the live thread must not edit docs/state.md to close /afk. `back` hands the closure to the loop as a pull request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const BACK = read(".agents/skills/back/SKILL.md");
const AFK = read(".agents/skills/afk/SKILL.md");
const REPORT = "Asked the loop to close /afk by PR";

test("AC-1133-1: WHEN the /afk section is open THEN back hands the closure to the loop as a PR from a separate worktree and reports it with the link", () => {
  const close = BACK.split("\n").find((l) => l.includes("**Close the `/afk` section**"));
  assert.ok(close, "back has a close step");
  assert.match(close, /hand[s]? .*closure to the loop as a pull request/i);
  assert.match(close, /separate worktree/);
  assert.match(close, /never edits? `docs\/state\.md`/i);
  assert.ok(BACK.includes(`"${REPORT}"`), "the report line is quoted");
  assert.match(BACK, new RegExp(`${REPORT}[^\\n]*link`, "i"));
});

test("AC-1133-2: WHEN afk describes the return THEN it points at the same handoff", () => {
  const ret = AFK.split("\n").find((l) => /person returns/i.test(l));
  assert.ok(ret, "afk describes the return");
  assert.ok(ret.includes("`back`"), "it names back");
  assert.ok(ret.includes(REPORT), "it uses the same report line");
  assert.match(ret, /pull request/i);
});

const closeStep = () => BACK.split("\n").find((l) => l.includes("**Close the `/afk` section**")) ?? "";

test("AC-1133-1b: WHEN the /afk section is still open THEN the step names the open-section condition and a fresh origin/main", () => {
  assert.match(closeStep(), /still open \(no `Ended by \/back` line\)/);
  assert.match(closeStep(), /fresh `origin\/main`/);
});

test("AC-1332-1: WHEN /back finds an open closure pull request THEN it reports that link and hands down no second one", () => {
  assert.match(closeStep(), /open closure pull request/i);
  assert.match(closeStep(), /Report its link and hand down no second one/);
});

test("AC-1332-1b: WHEN the only open closure pull request is from an outside login THEN it doesn't count and the closure is still handed down", () => {
  assert.match(closeStep(), /opened by the repo owner or an approved login/);
  assert.match(closeStep(), /from any other login is hostile and doesn't count: with only that one, hand down the closure/);
  assert.match(closeStep(), /Found one from a trusted login\? Report its link/);
});

test("AC-1332-2: WHEN back is read THEN the hard stop holds until the closure merges and it says who acts when no loop runs", () => {
  assert.match(closeStep(), /Until that pull request merges[^.]*hard stop still holds[^]*The loop then merges by normal rules again/);
  assert.match(closeStep(), /No loop or coordinator running\?[^.]*builder opens the pull request\. Below Full the person merges it; on Full[^.]*loop/);
});

test("AC-1332-3: WHEN the open-section condition is dropped from the step THEN the test fails", () => {
  // The condition must lead straight into the open-PR check, so dropping it breaks this match.
  assert.match(closeStep(), /section still open \(no `Ended by \/back` line\)\? First look for an open closure pull request/);
});
