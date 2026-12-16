// #1623: a renamed media file whose blob changed, with no patch, passes unread only when its new blob starts with its
// own signature, as an added or modified one does (#1511, #1540). A pure rename keeps passing. Real commits, fake gh.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { put, unixOnly } from "./helpers.mjs";
import { checkout, git, rules } from "./pr-rules-fakes.mjs";

// Bytes, not strings: a string above \x7f would be written as UTF-8.
const bytes = (text) => Buffer.from(text, "latin1");
const PNG = "\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
// 200 bytes GitHub could match across the rename.
const KEPT = Array.from({ length: 200 }, (_, i) => String.fromCharCode(i)).join("");
// Built here, so this file holds none of the scanner's patterns itself.
const SCRIPT = ["requ", "ire(x)/*\0"].join("");

/** The gate on a real head that renames `from` to `to` and writes `after` there, listed by GitHub as 0/0 with no patch. */
function renamed(from, to, before, after = before) {
  const dir = checkout();
  put(dir, from, before);
  git(dir, "add", from);
  git(dir, "commit", "-qm", "original file");
  const base = git(dir, "rev-parse", "HEAD").trim();
  mkdirSync(dirname(join(dir, to)), { recursive: true });
  git(dir, "mv", from, to);
  put(dir, to, after);
  git(dir, "add", to);
  git(dir, "commit", "-qm", "rename file");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const sha = git(dir, "rev-parse", `${head}:${to}`).trim();
  return rules({
    dir, args: ["9", "--repo", "acme/app", "--head", head],
    api: {
      "repos/acme/app/pulls/9": {
        user: { login: "builder" }, body: "Closes #5", head: { ref: "fix/5-rename", sha: head }, base: { sha: base },
        changed_files: 1, additions: 0, deletions: 0,
      },
      "repos/acme/app/pulls/9/files": [{ filename: to, previous_filename: from, status: "renamed", additions: 0, deletions: 0, sha }],
      [`repos/acme/app/contents/${to}?ref=${head}`]: { type: "file", size: after.length, encoding: "base64", content: Buffer.from(after).toString("base64") },
    },
  });
}

function assertRisky(r, name) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.ok(r.stdout.includes(`Lane: risky, needs \`pr-security\` (1): ${name}: changed text with no patch to read.\n`), r.stdout);
}

function assertPasses(r, why) {
  assert.equal(r.status, 0, `${why}: ${r.stderr}`);
  assert.equal(r.stderr, "", why);
  assert.doesNotMatch(r.stdout, /Lane:/, why);
}

test("AC-1623-1: WHEN a PR renames an existing .png and changes it to binary content with no leading signature THEN it goes to the risky lane", unixOnly, () => {
  // The issue's probe: a real PNG header and 200 bytes, renamed and turned into a script that keeps those bytes.
  assertRisky(renamed("img/a.png", "img/b.png", bytes(PNG + KEPT), bytes(`${SCRIPT}${KEPT}*/`)), "img/b.png");
  for (const [from, to, before, after] of [
    ["img/a.png", "img/c.png", PNG + KEPT, `\0new PNG${KEPT}`],
    ["img/a.jpg", "img/b.JPG", "\xff\xd8\xff\xe0\0\x10JFIF\0" + KEPT, `\x89PNG\r\n\x1a\n\0${KEPT}`],
    ["img/a.ico", "img/b.ico", "\0\0\x01\0\x01\0\x10\x10" + KEPT, `\0\x01\0\0${KEPT}`],
    ["f/a.ttf", "f/b.ttf", "\0\x01\0\0\0\x0c\0\x80" + KEPT, `\0\0\x01\0${KEPT}`],
    ["img/a.gif", "img/b.gif", `GIF89a\0\0${KEPT}`, `GIF89a\0\x01${KEPT}`],
  ]) {
    assertRisky(renamed(from, to, bytes(before), bytes(after)), to);
  }
});

test("AC-1623-2: WHEN a PR renames an existing .png and changes it to another real PNG THEN it passes with no lane", unixOnly, () => {
  for (const [from, to, before, after] of [
    ["img/a.png", "img/b.png", PNG + KEPT, `${PNG}\x01${KEPT}`],
    ["img/a.jpg", "pics/b.jpeg", "\xff\xd8\xff\xe0\0\x10JFIF\0" + KEPT, "\xff\xd8\xff\xe1\0\x18Exif\0\0" + KEPT],
    ["img/a.ico", "img/b.ICO", "\0\0\x01\0\x01\0\x10\x10" + KEPT, "\0\0\x01\0\x02\0\x20\x20" + KEPT],
    ["f/a.ttf", "f/b.ttf", "\0\x01\0\0\0\x0c\0\x80" + KEPT, "\0\x01\0\0\0\x0d\0\x80" + KEPT],
  ]) {
    assertPasses(renamed(from, to, bytes(before), bytes(after)), to);
  }
});

test("AC-1623-3: guard: WHEN a PR renames a media file without changing its blob THEN it passes as today", unixOnly, () => {
  for (const [from, to, content] of [
    ["img/a.png", "img/b.png", "\0PNG"], ["img/a.png", "img/b.png", PNG + KEPT], ["img/a.gif", "pics/a.gif", `GIF89a\0${KEPT}`],
  ]) {
    assertPasses(renamed(from, to, bytes(content)), `${from} ${to}`);
  }
});
