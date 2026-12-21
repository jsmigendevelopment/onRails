import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { init } from "../src/init.mjs";
import { hashFile, walk } from "../src/files.mjs";
import { loadKit } from "../src/kit.mjs";
import { releaseReview } from "../src/release-review.mjs";
import { update } from "../src/update.mjs";
import { exists, logger, makeKit, put, read, tmp } from "./helpers.mjs";

// v2 changes a.md and b.md; c.md and d.md stay as they were.
const v1 = { "AGENTS.md": "rules v1\n", "a.md": "a v1\n", "b.md": "b v1\n", "c.md": "c\n", "d.md": "d\n" };
const v2 = { ...v1, "AGENTS.md": "rules v2\n", "a.md": "a v2\n", "b.md": "b v2\n" };

function project({ edit, remove }) {
  const dir = tmp();
  init(dir, { kitDir: makeKit("0.1.0", v1), log: logger() });
  put(dir, edit, `my ${edit}\n`);
  for (const path of remove) rmSync(join(dir, path));
  return dir;
}

// Every file in the folder with its sha256: any write, delete or new file shows.
const snapshot = (dir) => Object.fromEntries(walk(dir).sort().map((p) => [p, hashFile(join(dir, p))]));

test("AC-3: different local edits and removed files stay each project's own, and the comparison writes nothing", async () => {
  const one = project({ edit: "a.md", remove: ["c.md", "b.md"] });
  const two = project({ edit: "b.md", remove: ["d.md"] });
  const fromDir = makeKit("0.1.0", v1), toDir = makeKit("0.2.0", v2);
  const before = [one, two, fromDir, toDir].map(snapshot);

  const review = releaseReview({
    fromKit: loadKit(fromDir), toKit: loadKit(toDir),
    installations: [{ name: "one", dir: one }, { name: "two", dir: two }],
  });

  assert.deepEqual([one, two, fromDir, toDir].map(snapshot), before, "the comparison wrote, removed or added a file");
  assert.equal(review.ok, true, review.problems.join("\n"));
  const [p1, p2] = review.projects;
  assert.deepEqual(p1.exceptions.localEdits, [{ path: "a.md", action: "offer" }]);
  assert.deepEqual(p1.exceptions.deletions, [
    { path: "b.md", action: "update adds it back: the kit changed it" },
    { path: "c.md", action: "stays removed" },
  ]);
  assert.deepEqual(p2.exceptions.localEdits, [{ path: "b.md", action: "offer" }]);
  assert.deepEqual(p2.exceptions.deletions, [{ path: "d.md", action: "stays removed" }]);
  assert.deepEqual([p1.record.file, p2.record.file], [".onrails.json", ".onrails.json"]);

  // Their normal update plans still honour each project's own choices.
  assert.equal(await update(one, { kitDir: toDir, log: logger() }), 0);
  assert.equal(await update(two, { kitDir: toDir, log: logger() }), 0);
  assert.equal(read(one, "a.md"), "my a.md\n");
  assert.ok(!exists(one, "c.md"), "a file project one removed came back");
  assert.equal(read(one, "d.md"), "d\n");
  assert.equal(read(two, "b.md"), "my b.md\n");
  assert.ok(!exists(two, "d.md"), "a file project two removed came back");
  assert.equal(read(two, "c.md"), "c\n");
  assert.equal(read(two, "a.md"), "a v2\n");
});
