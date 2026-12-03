// #1480 (part 1 of #1449): a change the gate can't read fails it, in every lane. A fake gh answers for the pull
// request; the Git evidence cases use real commits in a temp checkout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unixOnly } from "./helpers.mjs";
import { HEAD, committed, git, patched, patchedFile, rules, zeroCountChange } from "./pr-rules-fakes.mjs";

const unread = (name, why = "changed text with no patch to read") => `${name}: ${why}. A change that can't be read fails.\n`;
const bare = (name, patch, status = "modified") => [name, 2, 1, "", status, patch];

test("AC-1480-1: WHEN a changed .mjs or .md file has no patch THEN the gate exits 1 and names it, in every lane", unixOnly, () => {
  for (const labels of [[], ["lane:normal"], ["lane:risky"], ["lane:trivial"]]) {
    for (const name of ["src/run.mjs", "docs/notes.md"]) {
      const r = rules({ labels, files: [bare(name)] });
      assert.equal(r.status, 1, `${name} ${labels}: ${r.stdout}`);
      assert.equal(r.stderr, unread(name), `${name} ${labels}`);
      assert.equal(r.stdout, "", "no pass line beside a fail");
    }
  }
  const unlinked = rules({ body: "", branch: "tidy", labels: ["no-issue"], files: [bare("src/run.mjs")] });
  assert.equal(unlinked.status, 1, "the no-issue label doesn't excuse it");
  assert.equal(unlinked.stderr, unread("src/run.mjs"));
});

test("AC-1480-1: WHEN a patch is empty, blank or cut short THEN the gate fails, whatever the part it shows holds", unixOnly, () => {
  for (const [why, patch] of [
    ["empty", ""],
    ["blank", " \n"],
    ["cut short", "@@ -1 +1,2 @@\n-old\n+new"],
    ["cut short, showing an allow line", "@@ -1 +1,2 @@\n-old\n+// suspicious-code-allow dynamic-exec: reviewed"],
  ]) {
    const r = rules({ files: [bare("src/run.mjs", patch)] });
    assert.equal(r.status, 1, `${why}: ${r.stdout}`);
    assert.equal(r.stderr, unread("src/run.mjs"), why);
  }
});

/** The gate passed, and its lane line sends the unread file to pr-security. */
function assertRisky(r, name) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.ok(r.stdout.includes(`Lane: risky, needs \`pr-security\` (1): ${name}: changed text with no patch to read.\n`), r.stdout);
}

/** The gate on a real head that adds `name`, listed by GitHub as 0/0 with no patch, with its base and blob sha. */
function addition(name, content) {
  const at = committed(name, content);
  const rev = (spec) => git(at.dir, "rev-parse", spec).trim();
  return rules({
    ...at,
    api: {
      "repos/acme/app/pulls/9": { user: { login: "builder" }, body: "Closes #5", head: { ref: "fix/5-add", sha: at.sha }, base: { sha: rev(`${at.sha}^`) }, changed_files: 1, additions: 0, deletions: 0 },
      "repos/acme/app/pulls/9/files": [{ filename: name, status: "added", additions: 0, deletions: 0, sha: rev(`${at.sha}:${name}`) }],
      [`repos/acme/app/contents/${name}?ref=${at.sha}`]: { type: "file", size: content.length, encoding: "base64", content: Buffer.from(content).toString("base64") },
    },
  });
}

test("AC-1480-1: WHEN an added file is empty at the head THEN it passes in the risky lane", unixOnly, () => {
  for (const name of [".gitkeep", "img/empty.png"]) assertRisky(addition(name, ""), name);
});

test("AC-1480-1: WHEN an added 0/0 file with no patch holds bytes THEN the gate fails, binary or not", unixOnly, () => {
  for (const [name, content] of [["img/a.png", "\0PNG"], ["fonts/a.woff2", "\0wOF2"], ["img/text.png", "text\n"]]) {
    const r = addition(name, content);
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.equal(r.stderr, unread(name), name);
  }
});

test("AC-1480-1: WHEN an added 0/0 file's blob can't be read THEN the gate fails, whatever GitHub says its size is", unixOnly, () => {
  const name = "src/gone.mjs";
  const r = rules({ files: [[name, 0, 0, "", "added"]], api: { [`repos/acme/app/contents/${name}?ref=${HEAD}`]: { type: "file", size: 0 } } });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stderr, unread(name));
});

test("AC-1480-1: WHEN a removed text file has no patch THEN it passes in the risky lane", unixOnly, () => {
  assertRisky(rules({ files: [["src/run.mjs", 0, 0, "", "removed"]] }), "src/run.mjs");
  assertRisky(rules({ files: [["docs/big.md", 0, 9000, "", "removed"]], labels: ["size-exception"], body: "Closes #5\n\nSize exception: removes one file" }), "docs/big.md");
});

test("AC-1480-2: WHEN a removed binary file has no patch THEN it passes in the risky lane", unixOnly, () => {
  assertRisky(rules({ files: [["img/a.png", 0, 0, "", "removed"]] }), "img/a.png");
});

test("AC-1480-1: WHEN an added or renamed file reports lines with no patch, or a removed one a broken patch, THEN the gate fails", unixOnly, () => {
  for (const [why, patch, status] of [["added", undefined, "added"], ["removed, broken patch", "Binary files differ", "removed"]]) {
    const r = rules({ files: [bare("src/run.mjs", patch, status)] });
    assert.equal(r.status, 1, `${why}: ${r.stdout}`);
    assert.equal(r.stderr, unread("src/run.mjs"), why);
  }
  const renamed = rules({ files: [["src/b.mjs", 2, 1, "src/a.mjs"]] });
  assert.equal(renamed.status, 1, renamed.stdout);
  assert.equal(renamed.stderr, unread("src/b.mjs"));
});

test("AC-1480-1: WHEN several files are unread THEN each is named, and a readable file beside them is not", unixOnly, () => {
  const [readable] = patched([["src/ok.mjs", 1, 0]]);
  const r = rules({ files: [bare("src/run.mjs"), readable, bare("docs/notes.md")] });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stderr, unread("src/run.mjs") + unread("docs/notes.md"));
});

test("AC-1480-1: control: WHEN every patch is complete THEN the gate passes", unixOnly, () => {
  const r = rules({ files: [patchedFile("src/run.mjs", ["-old", "+new"]), patchedFile("docs/notes.md", ["+new"])] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
});

test("AC-1480-1: WHEN a text file is only named like a binary one and Git shows no binary contents THEN the gate fails", unixOnly, () => {
  const r = zeroCountChange({ filename: "img/banner.png", status: "modified", before: "old text\n", after: "new text\n" });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stderr, unread("img/banner.png", "change with no patch and no matching regular-file blobs"));
});

test("AC-1480-2: WHEN a binary file has Git evidence of binary contents THEN it passes with no lane line, as before", unixOnly, () => {
  for (const change of [
    { filename: "img/a.png", status: "modified", before: "\0PNG", after: "\0new PNG" },
    { filename: "img/b.png", previous: "img/a.png", status: "renamed", before: "\0PNG" },
  ]) {
    const r = zeroCountChange(change);
    assert.equal(r.status, 0, `${change.status}: ${r.stderr}`);
    assert.equal(r.stderr, "");
    assert.doesNotMatch(r.stdout, /Lane:/, change.status);
  }
});

test("AC-1480-2: WHEN a patchless text change keeps the same blob THEN a mode change or a rename still passes", unixOnly, () => {
  for (const change of [
    { filename: "src/a.mjs", status: "modified" },
    { filename: "src/b.mjs", previous: "src/a.mjs", status: "renamed" },
  ]) {
    const r = zeroCountChange(change);
    assert.equal(r.status, 0, `${change.status}: ${r.stderr}`);
    assert.equal(r.stderr, "");
    assert.doesNotMatch(r.stdout, /Lane:/, change.status);
  }
});
