import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../src/init.mjs";
import { loadKit } from "../src/kit.mjs";
import { printReview, releaseReview } from "../src/release-review.mjs";
import { logger, makeKit, put, tmp } from "./helpers.mjs";

const SKILL = ".agents/skills/x/SKILL.md", MIRROR = ".claude/skills/x/SKILL.md";
const v1 = { "AGENTS.md": "rules v1\n", "a.md": "a v1\n", [SKILL]: "skill v1\n", [MIRROR]: "skill v1\n" };
const v2 = { "AGENTS.md": "rules v2\n", "a.md": "a v2\n", [SKILL]: "skill v2\n", [MIRROR]: "skill v2\n", "new.md": "new\n" };

function project(before = {}, after = {}) {
  const dir = tmp();
  for (const [path, text] of Object.entries(before)) put(dir, path, text);
  init(dir, { kitDir: makeKit("0.1.0", v1), log: logger() });
  for (const [path, text] of Object.entries(after)) put(dir, path, text);
  return dir;
}

test("AC-1: two installations on the same upgrade get one release comparison and their own exceptions", () => {
  const edited = project({}, { "a.md": "my a\n" });
  const ownAgents = project({ "AGENTS.md": "our own rules\n" });
  const review = releaseReview({
    fromKit: loadKit(makeKit("0.1.0", v1)), toKit: loadKit(makeKit("0.2.0", v2)),
    installations: [{ name: "edited", dir: edited }, { name: "own-agents", dir: ownAgents }],
  });

  assert.equal(review.ok, true, review.problems.join("\n"));
  assert.deepEqual(review.changes, [
    { path: SKILL, change: "changed", copies: [MIRROR] },
    { path: "AGENTS.md", change: "changed" },
    { path: "a.md", change: "changed" },
    { path: "new.md", change: "added" },
  ].sort((x, y) => (x.path < y.path ? -1 : 1)));
  assert.equal(review.changes.filter((c) => c.path === "a.md").length, 1, "the release is reviewed once, not per project");

  const [a, b] = review.projects;
  assert.deepEqual(a.exceptions.localEdits, [{ path: "a.md", action: "offer" }]);
  assert.deepEqual(a.exceptions.alternatives, []);
  assert.deepEqual(b.exceptions.localEdits, [], "the other project's edit is not attributed here");
  assert.deepEqual(b.exceptions.alternatives, [{ path: "AGENTS.md", target: "AGENTS.onrails.md", action: "replace" }]);
  assert.ok(!("changes" in a) && !("changes" in b));

  const log = logger();
  assert.equal(printReview(review, log), 0);
  assert.equal(log.text().match(/changed a\.md/g).length, 1);
  assert.match(log.text(), /edited: from v0\.1\.0[\s\S]*localEdits: a\.md \(offer\)/);
  assert.match(log.text(), /own-agents: [\s\S]*alternatives: AGENTS\.onrails\.md \(replace\)/);
});

test("AC-1: an installation from another release is named and fails verification", () => {
  const dir = tmp();
  init(dir, { kitDir: makeKit("0.0.9", v1), log: logger() });
  const review = releaseReview({
    fromKit: loadKit(makeKit("0.1.0", v1)), toKit: loadKit(makeKit("0.2.0", v2)), installations: [{ name: "older", dir }],
  });
  assert.equal(review.ok, false);
  assert.deepEqual(review.problems, ["older: installed from v0.0.9, not v0.1.0"]);
});
