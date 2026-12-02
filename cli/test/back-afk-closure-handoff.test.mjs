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
