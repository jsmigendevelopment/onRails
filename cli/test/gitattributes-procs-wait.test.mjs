// #1873: main's .gitattributes marks the procs-wait.mjs and procs-match.mjs copies generated before PR #1869 adds
// them, because pr-size.mjs reads .gitattributes from main and a pull request can't mark its own copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const LINES = readFileSync(join(REPO, ".gitattributes"), "utf8").split("\n");

// The two blocks PR #1869 changes at 3423104e: each new pair sits between procs-hooks.mjs and procs-path.mjs.
const BLOCKS = [".agents/skills/ask/scripts/", "cli/src/"].map((folder) =>
  ["procs-hooks", "procs-wait", "procs-match", "procs-path"].map((name) => `${folder}${name}.mjs linguist-generated`),
);

test("AC-1873-1: WHEN .gitattributes is read THEN it holds PR #1869's lines for the procs-wait.mjs and procs-match.mjs copies", () => {
  for (const block of BLOCKS) {
    for (const line of block) assert.equal(LINES.filter((l) => l === line).length, 1, `${line} appears once`);
    const start = LINES.indexOf(block[0]);
    assert.deepEqual(LINES.slice(start, start + block.length), block, "the new lines sit where PR #1869 puts them");
  }
});
