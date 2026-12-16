// #2275: /back reports research issues filed versus merged. Cases are written out, not computed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/back/scripts/research-count.mjs", import.meta.url));
const BACK = readFileSync(fileURLToPath(new URL("../../.agents/skills/back/SKILL.md", import.meta.url)), "utf8");
const dir = tmp("onrails-research-count-");

const issue = (number, ...labels) => ({ number, labels: labels.map((name) => ({ name })) });
const pr = (number, headRefName, mergedAt) => ({ number, headRefName, mergedAt });
const MERGED = "2026-12-15T06:40:00Z";

/** Writes the three lists (raw strings are written as they are) and runs the script on them. */
function run(open, closed, prs) {
  const files = [open, closed, prs].map((content, i) => {
    const file = join(dir, `list-${i}.json`);
    if (content === undefined) rmSync(file, { force: true });
    else writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
    return file;
  });
  const r = spawnSync(process.execPath, [SCRIPT, ...files.flatMap((f) => ["--github", f])], { encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

test("AC-2275-1: WHEN 5 issues are labelled research and 2 closed ones are named by merged feat/ or fix/ branches THEN it prints 5 filed, 2 merged", () => {
  const open = [issue(1, "research"), issue(2, "research", "p1"), issue(3, "bug")];
  const closed = [issue(4, "research"), issue(5, "research"), issue(6, "research"), issue(7)];
  const prs = [pr(40, "feat/4-x", MERGED), pr(41, "fix/5-y", MERGED), pr(42, "feat/1-z", MERGED)];
  assert.deepEqual(run(open, closed, prs), { code: 0, out: "Research: 5 filed, 2 merged", err: "" });
});

test("AC-2275-2: WHEN a research issue closed and no merged pull request's branch names it THEN it counts as filed, not merged", () => {
  const prs = [pr(40, "feat/4-x", null), pr(41, "chore/4-x", MERGED), pr(42, "feat/44-x", MERGED)];
  assert.equal(run([], [issue(4, "research")], prs).out, "Research: 1 filed, 0 merged");
});

test("AC-2275-3: WHEN no issue has the research label THEN it prints 0 filed, 0 merged", () => {
  assert.equal(run([issue(1, "bug")], [issue(2)], [pr(40, "feat/2-x", MERGED)]).out, "Research: 0 filed, 0 merged");
});

test("AC-2275-4: WHEN the closed list holds 100 issues THEN the line ends (last 100 closed)", () => {
  const closed = Array.from({ length: 100 }, (_, i) => issue(100 + i, i === 0 ? "research" : "bug"));
  assert.equal(run([], closed, []).out, "Research: 1 filed, 0 merged (last 100 closed)");
});

test("AC-2275-5: WHEN a file is missing, isn't JSON, isn't a list, or holds another shape THEN it exits 2 with a reason", () => {
  const good = [issue(1, "research")];
  const bad = [
    run(undefined, good, []),
    run("{oops", good, []),
    run({ number: 1 }, good, []),
    run([{ number: 1 }], good, []),
    run(good, [{ number: "1", labels: [] }], []),
    run(good, good, [{ number: 1, headRefName: 5 }]),
  ];
  for (const r of bad) {
    assert.equal(r.code, 2);
    assert.match(r.err, /^research-count: .+/);
    assert.equal(r.out, "");
  }
});

test("AC-2275-6: WHEN /back writes its report THEN step 5 runs research-count.mjs on the saved lists and puts the line under FYI", () => {
  const line = BACK.split("\n").find((l) => l.includes("research-count.mjs"));
  assert.ok(line, "step 5 names research-count.mjs");
  for (const part of ["<C>/issues.json", "<C>/closed.json", "<C>/prs-all.json", "FYI"]) assert.ok(line.includes(part), part);
  assert.ok(BACK.indexOf("since-merge.mjs") < BACK.indexOf("research-count.mjs"), "the since-merge line stays first");
});
