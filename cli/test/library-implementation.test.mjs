// Tests for the research library template's implementation/ check (check-implementation.mjs, run by check-library.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { libraryInit } from "../src/library-init.mjs";
import { exists, logger, put, safeEnv, tmp } from "./helpers.mjs";

const HEADER = "| Dossier | Question | Decision | Date | Status | Re-check | Author model · effort |\n|---|---|---|---|---|---|---|\n";
const indexRow = (slug, status) => `| [${slug}](${slug}.md) | q? | none yet | 2026-12-01 | ${status} | 2027-03-01 | m · high |\n`;
const APP_HEAD = "# app\n\nRepo: me/app\n\n| Rank | Topic | Recommendation | Owner time saved (h/month) | Status | Issue |\n|---|---|---|---|---|---|\n";
const appRow = (target, status = "todo") => `| 1 | [t](${target}) | do it | 2 | ${status} | |\n`;
const WITH_PICK = "# T\n\n## Recommendation\n\n**Pick:** option A\n\n## Other\n";

// A library from init, plus dossiers: { slug: [status, body] }. Provenance is out of scope here, so dossiers stay `draft`
// in the index only when asked; reviewed ones need a fact-check, which check-research errors on. We read only implementation errors.
function library(dossiers) {
  const dir = join(tmp("onrails-impl-"), "lib");
  assert.equal(libraryInit(dir, { log: logger() }), 0);
  let rows = "";
  for (const [slug, [status, body]] of Object.entries(dossiers)) {
    put(dir, `research/${slug}.md`, body);
    rows += indexRow(slug, status);
  }
  put(dir, "research/README.md", `# Research\n\n${HEADER}${rows}`);
  return dir;
}
const run = (dir) => {
  const r = spawnSync(process.execPath, [join(dir, "scripts", "check-library.mjs")], { encoding: "utf8", env: safeEnv() });
  return { status: r.status, err: r.stderr.split("\n").filter((l) => /implementation|recommendation|research\/README/.test(l)).join("\n") };
};

test("AC-2270-1: a current or stale dossier with a Pick and no row fails, and the check names it", () => {
  for (const status of ["current", "stale"]) {
    const dir = library({ "pick-a-host": [status, WITH_PICK] });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.err, /research\/pick-a-host\.md: has a recommendation and no row/);
  }
});

test("AC-2270-2: a row in any app file that links the dossier satisfies the check, whatever its status", () => {
  for (const status of ["todo", "filed", "done", "decided"]) {
    const dir = library({ "pick-a-host": ["current", WITH_PICK] });
    put(dir, "implementation/other.md", APP_HEAD);
    put(dir, "implementation/app.md", APP_HEAD + appRow("../research/pick-a-host.md", status));
    assert.equal(run(dir).err, "", status);
  }
});

test("AC-2270-3: draft, superseded and no-Pick dossiers need no row", () => {
  const dir = library({
    "a-draft": ["draft", WITH_PICK],
    "an-old-one": ["superseded by x", WITH_PICK],
    "no-pick": ["current", "# T\n\n## Recommendation\n\nNothing yet.\n"],
    "pick-elsewhere": ["current", "# T\n\n## Recommendation\n\nnone\n\n## Notes\n\n**Pick:** x\n"],
  });
  assert.equal(run(dir).err, "");
});

test("AC-2270-4: an app file with no Repo line, or a row linking a missing dossier, fails and names the file", () => {
  const dir = library({});
  put(dir, "implementation/norepo.md", APP_HEAD.replace("Repo: me/app\n", "") + appRow("../research/x.md"));
  put(dir, "implementation/ghost.md", APP_HEAD + appRow("../research/ghost.md"));
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.match(r.err, /implementation\/norepo\.md: needs a line "Repo: <owner>\/<name>"/);
  assert.match(r.err, /implementation\/ghost\.md:\d+: research\/ghost\.md not found/);
});

test("AC-2270-5: an unreadable or unknown-shaped implementation file fails and names it", () => {
  const dir = library({});
  put(dir, "implementation/notes.txt", "x");
  put(dir, "implementation/odd.md", "# odd\n\nRepo: me/odd\n\nno table here\n");
  put(dir, "implementation/badstatus.md", APP_HEAD + appRow("../research/x.md", "maybe"));
  put(dir, "implementation/folder.md/inner.md", "x");
  const err = run(dir).err;
  assert.match(err, /implementation\/notes\.txt: only \.md files/);
  assert.match(err, /implementation\/odd\.md: needs a table with the columns/);
  assert.match(err, /implementation\/badstatus\.md:\d+: Status must be one of/);
  assert.match(err, /implementation\/folder\.md: only \.md files/);
  const none = library({});
  put(none, "research/README.md", "# Research\n\nno table\n");
  assert.match(run(none).err, /research\/README\.md: no index table/);
  const gone = library({});
  put(gone, "implementation/README.md", "x");
  assert.equal(run(gone).err, "");
});

test("AC-2270-6: init makes implementation/README.md, and check-library.mjs passes on the new library", () => {
  const dir = join(tmp("onrails-impl-"), "lib");
  assert.equal(libraryInit(dir, { log: logger() }), 0);
  assert.ok(exists(dir, "implementation/README.md"));
  assert.ok(exists(dir, "scripts/check-implementation.mjs"));
  const r = spawnSync(process.execPath, [join(dir, "scripts", "check-library.mjs")], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
});

test("a library with no implementation/ folder still passes (a library from before #2270)", () => {
  const dir = library({});
  rmSync(join(dir, "implementation"), { recursive: true });
  assert.equal(run(dir).status, 0);
});
