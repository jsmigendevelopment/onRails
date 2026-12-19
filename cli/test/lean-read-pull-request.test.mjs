import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// #3035 slice 2: updating an open pull request's description reads the intro, "The body" and step 3 only. The
// creation steps stay whole for the first open, and the local-only path stays explicit.
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const MASTER = ".agents/skills/build/references/pull-request.md";
const MIRROR = ".claude/skills/build/references/pull-request.md";
// pull-request.md on aimain f5881ead8b01, before the cut: the whole file was read for any task.
const BEFORE_BYTES = 2518;

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** The file in its parts: the intro (up to the first heading after the title), "The body", "Open it" and its steps. */
function parts(text) {
  const bodyAt = text.indexOf("\n## The body\n");
  const openAt = text.indexOf("\n## Open it\n");
  assert.ok(bodyAt > 0 && openAt > bodyAt, "the file has ## The body, then ## Open it");
  const intro = text.slice(0, bodyAt + 1);
  const body = text.slice(bodyAt + 1, openAt + 1);
  const open = text.slice(openAt + 1);
  const steps = open.split("\n").filter((l) => /^\d+\. /.test(l));
  return { intro, body, open, steps };
}

test("AC-pullrequest-1: WHEN updating an existing description THEN the reader finds the body record and evidence order without replaying creation instructions and the local-only path remains explicit", () => {
  const text = read(MASTER);
  const { intro, body, steps } = parts(text);

  // The local-only path and the Hands-on stop stay in the intro, before any step.
  assert.match(intro, /Local mode \(step 13\) opens no pull request and skips this file\./);
  assert.match(intro, /Hands-on without the person's go stops at step 12's push\./);
  // The update route: the intro names exactly what to read, and where to stop.
  assert.match(intro, /\*\*Updating an open pull request's description\?\*\* Read "The body" and step 3, then stop\./);
  assert.match(intro, /A new push also reruns step 5\./);

  // The evidence order, in order, in "The body".
  const order = [
    "`Closes #<n>` and the issue's try line.",
    "Per AC ID, its test file or the `agent` steps to try.",
    "Deleted or relaxed a test? One line per test file: `Authorized by: <file> · guard: <what it no longer checks> · issue: \"<the issue's own words>\"`, only if the issue has such words (#2419).",
    "Step 12's output: the `Counterexample tried:` line, the `Checks:` lines from `evidence.mjs run`, a risky-lane PR's self-attack attempts and any `Size exception: <reason>` line.",
    "Step 2's run line, last. On an update, keep the one already there.",
  ];
  let at = -1;
  for (const item of order) {
    const next = body.indexOf(`- ${item}\n`);
    assert.ok(next > at, `"The body" lists, in order: ${item}`);
    at = next;
  }
  assert.match(body, /^In this order, short and factual: reviewers judge the diff\.$/m);
  // "The body" replays no creation instruction.
  for (const creation of ["gh pr create", "insights.mjs", "missing-records.mjs", "deploy:preview", "board.mjs", "body-record.mjs"]) {
    assert.ok(!body.includes(creation), `"The body" holds no ${creation}`);
  }

  // Step 3, the body record, is whole and covers every edit of the description.
  const three = steps.find((l) => l.startsWith("3. "));
  assert.ok(three?.startsWith("3. **Post the description's body record,** right after `gh pr create`, and again after every edit of the description."), three);
  for (const piece of [
    "Save the PR with `gh api repos/<owner>/<repo>/pulls/<n> > <saved.json>`.",
    "run `node .agents/skills/ask/scripts/body-record.mjs line --json <saved.json> <n> --expect <the file you gave --body-file>`.",
    "Exit 0: post its one line as a comment on the PR.",
    "Exit 1: the live description isn't the text you wrote. Post nothing, and say so in your report.",
  ]) assert.ok(three.includes(piece), `step 3 keeps: ${piece}`);

  // The first open keeps all six steps, in order, with their commands and destinations.
  assert.deepEqual(steps.map((l) => l.split(" ")[0]), ["1.", "2.", "3.", "4.", "5.", "6."]);
  assert.match(steps[0], /^1\. \*\*Open the pull request as a draft\*\* \(`gh pr create --draft`, or a normal one if GitHub refuses drafts\), with the body above\.$/);
  assert.match(steps[1], /`node \.agents\/skills\/coordinate\/scripts\/insights\.mjs line job job=build issue=<n> outcome=pr-opened model=<model> effort=<effort> tool=<tool> started=<started>`/);
  assert.match(steps[1], /Its last line is the run line: job, model, effort and time so far \(#129\)\.$/);
  assert.match(steps[3], /missing-records\.mjs <n> --repo <owner>\/<repo> --sha <your pushed head>`[^\n]*never a check's pass\.$/);
  assert.match(steps[4], /`pnpm deploy:preview <n>` once the pull request is open, and again after each push/);
  assert.match(steps[4], /Climb "Try before you block" in `ask`/);
  assert.match(steps[5], /`node \.agents\/skills\/coordinate\/scripts\/board\.mjs event pr-opened issue=<n> pr=<n> title="\.\.\."`, and go back to build step 13\.$/);

  // The entry point still links this file, and the mirror matches the master.
  assert.ok(read(".agents/skills/build/SKILL.md").includes("[`references/pull-request.md`](references/pull-request.md)"));
  assert.equal(read(MIRROR), text, `${MIRROR} matches ${MASTER}`);
});

test("AC-pullrequest-2: WHEN the update task is replayed THEN the sections it reads are fewer UTF-8 bytes than the whole file was", () => {
  const text = read(MASTER);
  const { intro, body, steps } = parts(text);
  const three = steps.find((l) => l.startsWith("3. "));
  const update = bytes(intro) + bytes(body) + bytes(`${three}\n`);
  assert.ok(update < BEFORE_BYTES, `the update path reads ${update} B, under the ${BEFORE_BYTES} B whole file before the cut`);
  assert.ok(update < bytes(text), `the update path reads less than the whole file now (${bytes(text)} B)`);
});
