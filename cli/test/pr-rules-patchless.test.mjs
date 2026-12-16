// #1480 (part 1 of #1449): a change the gate can't read fails it, in every lane. A fake gh answers for the pull
// request; the Git evidence cases use real commits in a temp checkout.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { put, unixOnly } from "./helpers.mjs";
import { HEAD, checkout, git, patched, patchedFile, rules, zeroCountChange } from "./pr-rules-fakes.mjs";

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

/** The gate on a real head that adds `name`, listed by GitHub as 0/0 with no patch, with its base and blob sha.
 * `at` is the .gitattributes at the merge base, `head` one the pull request writes, and `tip` one the target branch
 * gets after the pull request forked from it. `lost` removes the added blob's object after the commit. */
function addition(name, content, { at = "", head, tip, lost } = {}) {
  const dir = checkout(at);
  const commit = (path, text) => {
    put(dir, path, text);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "change");
    return git(dir, "rev-parse", "HEAD").trim();
  };
  const fork = git(dir, "rev-parse", "HEAD").trim();
  const base = tip === undefined ? fork : commit(".gitattributes", tip);
  git(dir, "switch", "--detach", "-q", fork);
  put(dir, name, content);
  const sha = head === undefined ? commit(name, content) : commit(".gitattributes", head);
  const entry = { filename: name, status: "added", additions: 0, deletions: 0, sha: git(dir, "rev-parse", `${sha}:${name}`).trim() };
  if (lost) rmSync(join(dir, ".git", "objects", entry.sha.slice(0, 2), entry.sha.slice(2)));
  const attributes = head === undefined ? [] : [{ filename: ".gitattributes", status: "modified", additions: 1, deletions: 0, patch: `@@ -0,0 +1 @@\n+${head.trim()}` }];
  return rules({
    dir,
    args: ["9", "--repo", "acme/app", "--head", sha],
    api: {
      "repos/acme/app/pulls/9": { user: { login: "builder" }, body: "Closes #5", head: { ref: "fix/5-add", sha }, base: { sha: base }, changed_files: 1 + attributes.length, additions: attributes.length, deletions: 0 },
      "repos/acme/app/pulls/9/files": [entry, ...attributes],
      [`repos/acme/app/contents/${name}?ref=${sha}`]: { type: "file", size: content.length, encoding: "base64", content: Buffer.from(content).toString("base64") },
    },
  });
}

/** The gate passed with no problem and no lane line. */
function assertPasses(r, why) {
  assert.equal(r.status, 0, `${why}: ${r.stderr}`);
  assert.equal(r.stderr, "", why);
  assert.doesNotMatch(r.stdout, /Lane:/, why);
}

test("AC-1480-2: WHEN an added 0/0 media file holds NUL bytes but no leading signature THEN it goes to the risky lane", unixOnly, () => {
  // Written as UTF-8, so the file starts C2 89, not with the PNG signature's 89.
  const png = "\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
  for (const name of ["img/a.png", "img/B.JPG", "img/c.jpeg", "img/d.gif", "img/e.webp", "img/f.ico", "img/g.bmp", "f/a.woff", "f/b.woff2", "f/c.ttf", "f/d.otf", "docs/a.pdf"]) {
    assertRisky(addition(name, png), name);
  }
});

test("AC-1480-2: WHEN the merge base's .gitattributes mark an added media file binary THEN a PDF still goes to the risky lane", unixOnly, () => {
  assertRisky(addition("docs/a.pdf", "%PDF-1.4\n", { at: "*.pdf binary\n" }), "docs/a.pdf");
});

test("AC-1511-1: WHEN an added media file holds text and only the base attribute marks it binary THEN it goes to the risky lane", unixOnly, () => {
  for (const name of ["docs/a.pdf", "img/a.png", "f/a.woff2"]) {
    for (const at of [`*.${name.split(".")[1]} binary\n`, "* binary\n"]) assertRisky(addition(name, "plain text\n", { at }), name);
  }
  assertRisky(addition("docs/a.pdf", "#!/bin/sh\necho hi\n", { at: "*.pdf binary\n" }), "docs/a.pdf");
});

// Bytes, not strings: a string above \x7f would be written as UTF-8.
const bytes = (text) => Buffer.from(text, "latin1");

test("AC-1511-2: WHEN an added media file starts with its own extension's signature and holds a NUL byte THEN it passes, with or without the attribute", unixOnly, () => {
  for (const [name, header] of [
    ["img/a.png", "\x89PNG\r\n\x1a\n\0\0\0\rIHDR"], ["img/b.jpg", "\xff\xd8\xff\xe0\0\x10JFIF\0"],
    ["img/C.JPG", "\xff\xd8\xff\xe1\0\x18Exif\0\0"], ["img/d.jpeg", "\xff\xd8\xff\xdb\0\x43\0"],
    ["img/e.ico", "\0\0\x01\0\x01\0\x10\x10"], ["f/a.ttf", "\0\x01\0\0\0\x0c\0\x80"],
  ]) {
    // The long tail proves the read of the first bytes also works on a blob bigger than that read.
    for (const tail of ["", "text\n".repeat(40000)]) {
      for (const at of ["", "* binary\n"]) assertPasses(addition(name, bytes(header + tail), { at }), `${name} ${tail.length} ${at}`);
    }
  }
});

/** The gate failed and named the one file it can't read. */
function assertUnread(r, name) {
  assert.equal(r.status, 1, `${name}: ${r.stdout}`);
  assert.equal(r.stderr, unread(name), name);
}

test("AC-1511-1: WHEN an added media file holds its signature and text, with no NUL byte and no attribute, THEN the gate fails", unixOnly, () => {
  for (const [name, content] of [["img/a.png", "\x89PNG\nplain text\n"], ["img/a.jpg", "\xff\xd8\xff\nplain text\n"]]) {
    assertUnread(addition(name, bytes(content)), name);
  }
});

test("AC-1511-1: WHEN a text file has a signature and only the head marks it binary THEN the gate fails", unixOnly, () => {
  assertUnread(addition("img/a.png", bytes("\x89PNG\nplain text\n"), { head: "*.png binary\n" }), "img/a.png");
});

test("AC-1511-1: WHEN the head's tree lists a media blob the object store lacks THEN the gate fails", unixOnly, () => {
  const r = addition("img/a.png", bytes("\x89PNG\r\n\x1a\n\0\0\0\rIHDR"), { lost: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.stderr, unread("img/a.png"));
});

test("AC-1511-1: WHEN an added media file's magic bytes are ASCII and the base marks it binary THEN it goes to the risky lane, with or without NUL bytes", unixOnly, () => {
  for (const [name, magic] of [
    ["img/a.gif", "GIF87a"], ["img/b.gif", "GIF89a"], ["img/a.bmp", "BM"], ["img/a.webp", "RIFF\x24\x11\x11\x11WEBPVP8 "],
    ["f/a.woff", "wOFF"], ["f/a.woff2", "wOF2"], ["f/a.otf", "OTTO"], ["f/a.ttf", "true"], ["docs/a.pdf", "%PDF-1.7"],
  ]) {
    for (const content of [magic, `${magic}\0\0`]) assertRisky(addition(name, bytes(content), { at: "* binary\n" }), name);
  }
});

test("AC-1511-1: WHEN an added media file holds NUL bytes but lacks its own leading signature THEN it goes to the risky lane", unixOnly, () => {
  // The text is built here, so this file holds none of the scanner's patterns itself.
  const script = ["requ", "ire(x)//\0"].join("");
  for (const [name, content] of [
    ["img/a.png", script], ["img/a.jpg", "\x89PNG\r\n\x1a\n\0"], ["img/a.ico", "\0\x01\0\0"], ["f/a.ttf", "\0\0\x01\0"],
    ["img/d.png", "\x80PNG\0"],
  ]) {
    for (const at of ["", "* binary\n"]) assertRisky(addition(name, bytes(content), { at }), name);
  }
});

test("AC-1511-1: WHEN an added media file lacks its signature and any NUL byte THEN the gate fails, or with the base attribute goes to the risky lane", unixOnly, () => {
  for (const [name, content] of [
    ["img/b.png", "\x89PN"], ["img/c.png", "\n\x89PNG"], ["img/b.jpg", "\xfe\xd8\xff"], ["docs/a.pdf", "\x89PNG\r\n\x1a\n"],
    [".png", "text\n"],
  ]) {
    assertUnread(addition(name, bytes(content)), name);
    assertRisky(addition(name, bytes(content), { at: "* binary\n" }), name);
  }
});

test("AC-1511-1: WHEN an added media file's blob can't be read THEN the gate fails", unixOnly, () => {
  for (const name of ["img/gone.png", "docs/gone.pdf"]) {
    const r = rules({ files: [[name, 0, 0, "", "added"]], api: { [`repos/acme/app/contents/${name}?ref=${HEAD}`]: { type: "file", size: 0 } } });
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.equal(r.stderr, unread(name), name);
  }
});

test("AC-1480-1: WHEN binary evidence for media comes only from the head or the target branch's tip THEN the gate fails", unixOnly, () => {
  for (const [why, where] of [["head", { head: "*.png binary\n" }], ["tip", { tip: "*.png binary\n" }]]) {
    const r = addition("img/a.png", "text\n", where);
    assert.equal(r.status, 1, `${why}: ${r.stdout}`);
    assert.equal(r.stderr, unread("img/a.png"), why);
  }
});

test("AC-1480-1: WHEN binary evidence for a non-media file comes only from the head or the target branch's tip THEN the gate fails", unixOnly, () => {
  for (const [why, where] of [["head", { head: "*.wasm binary\n" }], ["tip", { tip: "*.wasm binary\n" }]]) {
    const r = addition("lib/a.wasm", "text\n", where);
    assert.equal(r.status, 1, `${why}: ${r.stdout}`);
    assert.equal(r.stderr, unread("lib/a.wasm"), why);
  }
});

test("AC-1480-1: WHEN an added binary isn't media THEN it goes to the risky lane", unixOnly, () => {
  for (const name of ["lib/a.wasm", "lib/b.node", "lib/c.so", "lib/d.dll", "bin/e.exe", "img/a.png.wasm"]) {
    assertRisky(addition(name, "\0asm"), name);
  }
  assertRisky(addition("lib/a.wasm", "text\n", { at: "*.wasm binary\n" }), "lib/a.wasm");
});

// The size check already refuses a file of no known binary type that GitHub lists as 0/0, before this rule reads it.
test("AC-1480-1: WHEN a pull request marks its own added .js binary, or adds an unknown binary, THEN it never passes", unixOnly, () => {
  for (const content of ["run();\n", "\0run();\n"]) {
    const r = addition("src/x.js", content, { head: "*.js binary\n" });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /src\/x\.js/);
  }
  for (const name of ["data/blob", "data/a.bin", "src/x.mjs"]) assert.equal(addition(name, "\0data").status, 2, name);
});

test("AC-1480-1: WHEN an added file is empty at the head THEN it passes in the risky lane", unixOnly, () => {
  for (const name of [".gitkeep", "img/empty.png"]) assertRisky(addition(name, ""), name);
});

test("AC-1480-1: WHEN an added 0/0 file holds bytes and Git shows no binary evidence THEN the gate fails", unixOnly, () => {
  for (const [name, content] of [["img/text.png", "text\n"], ["fonts/a.woff2", "wOF2\n"], ["lib/a.wasm", "(module)\n"]]) {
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
  // #1540: a modified media file also needs its signature at the head, so the unsigned one goes to the risky lane.
  assertRisky(zeroCountChange({ filename: "img/a.png", status: "modified", before: "\0PNG", after: "\0new PNG" }), "img/a.png");
  for (const change of [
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

// #1540: a modified media file passes unread only when its new blob starts with its own signature, as an added one does.
const modified = (filename, after, before = bytes("\x89PNG\r\n\x1a\n\0\0\0\rIHDR")) =>
  zeroCountChange({ filename, status: "modified", before, after });

test("AC-1540-1: WHEN a PR changes an existing media file to binary content with no leading signature THEN it goes to the risky lane", unixOnly, () => {
  const script = ["requ", "ire(x)//\0"].join("");
  for (const [name, after] of [
    ["img/a.png", script], ["img/b.png", "\0new PNG"], ["img/c.jpg", "\x89PNG\r\n\x1a\n\0"], ["img/d.gif", "GIF89a\0\0"],
    ["f/a.ttf", "\0\0\x01\0"],
  ]) {
    assertRisky(modified(name, bytes(after)), name);
  }
});

test("AC-1540-2: WHEN a PR changes an existing media file to another file with its own signature THEN it passes with no lane", unixOnly, () => {
  for (const [name, after] of [
    ["img/a.png", "\x89PNG\r\n\x1a\n\0\0\0\rIHDR\x01"], ["img/b.JPG", "\xff\xd8\xff\xe0\0\x10JFIF\0"],
    ["img/c.ico", "\0\0\x01\0\x01\0\x10\x10"], ["f/a.ttf", "\0\x01\0\0\0\x0c\0\x80"],
  ]) {
    assertPasses(modified(name, bytes(after)), name);
  }
});

test("AC-1540-3: guard: WHEN a PR changes a non-media binary THEN the result is as today", unixOnly, () => {
  for (const name of ["lib/a.wasm", "lib/b.so", "img/a.png.wasm"]) assertPasses(modified(name, bytes("\0asm\x02")), name);
  const text = zeroCountChange({ filename: "lib/a.wasm", status: "modified", before: "\0asm", after: "(module)\n" });
  assert.equal(text.status, 1, text.stdout);
  assert.equal(text.stderr, unread("lib/a.wasm", "change with no patch and no matching regular-file blobs"));
});
