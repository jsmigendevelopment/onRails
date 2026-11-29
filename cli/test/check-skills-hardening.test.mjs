// #817: check-skills.yml runs with the least privilege its jobs need, and its checkouts don't keep the token.
// (Pinning every `uses:` to a commit SHA is the rest of #817 and is not pinned here yet.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = readFileSync(join(ROOT, ".github", "workflows", "check-skills.yml"), "utf8");

test("AC-817-1: WHEN check-skills.yml is read THEN it has one top-level `permissions: contents: read` block and no job widens it", () => {
  const blocks = [...workflow.matchAll(/^permissions:\n( {2}.+\n)+/gm)];
  assert.equal(blocks.length, 1, "exactly one top-level permissions block");
  assert.equal(blocks[0][0], "permissions:\n  contents: read\n", "read-only contents, nothing else");
  assert.match(workflow, /^permissions:\n {2}contents: read\njobs:/m, "it sits before the jobs");
  assert.doesNotMatch(workflow, /^ +permissions:/m, "no job sets its own permissions");
  assert.doesNotMatch(workflow, /secrets\.|id-token|write/, "no secret, OIDC token or write grant");
});

test("AC-817-2: WHEN check-skills.yml is read THEN every actions/checkout step sets `persist-credentials: false`", () => {
  const steps = workflow.split(/^ {6}- /m).filter((step) => /^uses: actions\/checkout@/.test(step));
  assert.equal(steps.length, 2, "both jobs check out the repo");
  for (const step of steps) assert.match(step, /\n {8}with:\n {10}persist-credentials: false\n/, `checkout keeps the token:\n${step}`);
});
