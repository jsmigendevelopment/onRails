// #878: unread PR file entries must keep the lane check's existing protections.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HEAD, committed, rules, zeroCountChange } from "./pr-rules-fakes.mjs";

const RISKY = /^Lane: risky\b/m;
const ALLOW = "// Suspicious-Code-Allow dynamic-exec: reviewed";

const entry = (...file) => () => rules({ files: [file] });
const proseOrCode = (filename, patch) => entry(filename, 1, 1, "", "modified", patch);
const identical = (previous, filename) => () => zeroCountChange({ previous, filename, status: "renamed" });
const binaryRename = (previous) => () => zeroCountChange({ previous, filename: "img/b.png", status: "renamed", before: "\0PNG" });
const mode = () => zeroCountChange({ filename: "src/a.ts", status: "modified" });
const truncate = () => zeroCountChange({ filename: "src/a.ts", status: "modified", after: "" });
const zeroByteAddition = () => {
  const at = committed("src/empty.ts");
  return rules({
    ...at,
    files: [["src/empty.ts", 0, 0, "", "added"]],
    api: { [`repos/acme/app/contents/src/empty.ts?ref=${at.sha}`]: { type: "file", size: 0 } },
  });
};

// Each row ends in [baseRisky, newlyRisky], then true when the change can't be read, so the gate fails (#1480). The
// base column records the result of 0d35eb18 (PR #944's merge base), so the test also works in shallow checkouts.
const cases = [
  ["allow added", "src/a.ts", entry("src/a.ts", 1, 0, "", "modified", `@@ -0,0 +1 @@\n+${ALLOW}`), true, false],
  ["allow removed", "src/a.ts", entry("src/a.ts", 0, 1, "", "modified", `@@ -1 +0,0 @@\n-${ALLOW}`), true, false],
  ["edit above an allow", "src/a.ts", proseOrCode("src/a.ts", `@@ -1,2 +1,2 @@\n-old\n+new\n ${ALLOW}`), true, false],
  ["edit below an allow", "src/a.ts", proseOrCode("src/a.ts", `@@ -1,2 +1,2 @@\n ${ALLOW}\n-old\n+new`), true, false],
  ["domain list edited", "app/allowed-domains.txt", proseOrCode("app/allowed-domains.txt", "@@ -1 +1 @@\n-old.example.com\n+new.example.com"), true, false],
  ["domain list renamed and edited", "app/allowed-domains.txt", entry("app/allowed-domains.txt", 1, 0, "app/domains.txt", "renamed", "@@ -0,0 +1 @@\n+new.example.com"), true, false],
  ["readable patch without an allow", "src/a.ts", proseOrCode("src/a.ts", "@@ -1 +1 @@\n-old\n+new"), false, false],
  ["readable prose with an allow token", "docs/a.md", proseOrCode("docs/a.md", `@@ -1 +1 @@\n-old\n+${ALLOW}`), false, false],
  ["code with an omitted patch", "src/a.ts", entry("src/a.ts", 1, 0, "", "modified"), false, true, true],
  ["prose with an omitted patch", "docs/a.md", entry("docs/a.md", 1, 0, "", "modified"), false, true, true],
  ["edited domain list with an omitted patch", "app/allowed-domains.txt", entry("app/allowed-domains.txt", 1, 0, "", "modified"), false, true, true],
  ["text with an empty patch", "src/a.ts", entry("src/a.ts", 1, 0, "", "modified", ""), false, true, true],
  ["text with a whitespace-only patch", "src/a.ts", entry("src/a.ts", 1, 0, "", "modified", " \t\r\n"), false, true, true],
  ["reported text edit with patch data but no hunk", "src/a.ts", entry("src/a.ts", 1, 0, "", "modified", "Binary files differ"), false, true, true],
  ["reported text edit with only a hunk header", "src/a.ts", entry("src/a.ts", 1, 0, "", "modified", "@@ -0,0 +1 @@\n"), false, true, true],
  ["patchless 0/0 text removal", "src/a.ts", entry("src/a.ts", 0, 0, "", "removed"), false, true],
  ["patchless 0/0 text truncation", "src/a.ts", truncate, false, true, true],
  ["patchless addition of an empty text file", "src/empty.ts", zeroByteAddition, false, true],
  ["patchless 0/0 text mode change with matching blobs", "src/a.ts", mode, false, false],
  ["patchless text rename without a verifiable base", "src/b.ts", () => rules({
    files: [["src/b.ts", 0, 0, "src/a.ts"]],
    api: { [`repos/acme/app/contents/src/b.ts?ref=${HEAD}`]: { type: "file", size: 0 } },
  }), false, true, true],
  ["patchless text rename with matching blobs", "src/b.ts", identical("src/a.ts", "src/b.ts"), false, false],
  ["identical-blob rename into the domain allowlist", "app/allowed-domains.txt", identical("app/domains.txt", "app/allowed-domains.txt"), false, true],
  ["identical-blob rename out of the domain allowlist", "app/domains.txt", identical("app/allowed-domains.txt", "app/domains.txt"), false, true],
  ["identical-blob rename into scanned code", "docs/notes.js", identical("docs/notes.md", "docs/notes.js"), false, true, true],
  ["identical-blob rename out of scanned code", "docs/notes.md", identical("docs/notes.js", "docs/notes.md"), false, true, true],
  ["confirmed binary rename", "img/b.png", binaryRename("img/a.png"), false, false],
  ["confirmed binary rename from a prose extension", "img/b.png", binaryRename("img/a.txt"), false, false],
];

for (const [description, filename, run, baseRisky, newlyRisky, unread] of cases) {
  test(`AC-860-2 old vs new: ${description}`, () => {
    const result = run();
    if (unread) return void assertUnread(result, filename);
    assert.equal(result.status, 0, result.stderr);
    const lane = result.stdout.split("\n").find((line) => RISKY.test(line));
    assert.equal(Boolean(lane), baseRisky || newlyRisky, result.stdout);
    if (lane) assert.ok(lane.includes(filename), lane);
  });
}

/** The gate failed and named the file as unread. */
function assertUnread(result, filename) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const line = result.stderr.split("\n").find((l) => l.startsWith(`${filename}: `));
  assert.match(line ?? "", /A change that can't be read fails\.$/, result.stderr);
}

function assertRisky(result, filename) {
  assert.equal(result.status, 0, result.stderr);
  const lane = result.stdout.split("\n").find((line) => RISKY.test(line));
  assert.ok(lane?.includes(filename), result.stdout);
  return lane;
}

test("AC-953-1: patchless files named as binaries need Git content evidence", () => {
  const filename = "img/banner.png";
  const text = zeroCountChange({ filename, status: "modified", after: "new text\n", attributes: "*.png binary\n" });
  assertUnread(text, filename);
  assert.equal(text.stderr, `${filename}: change with no patch and no matching regular-file blobs. A change that can't be read fails.\n`);
  assertUnread(entry(filename, 0, 0, "", "added")(), filename);
  assertUnread(zeroCountChange({ filename, status: "modified", before: "old text", after: "\0PNG" }), filename);

  const binary = zeroCountChange({ filename, status: "modified", before: "\0PNG", after: Buffer.from("\x89PNG\0new", "latin1") });
  assert.equal(binary.status, 0, binary.stderr);
  assert.doesNotMatch(binary.stdout, /Lane:/);
  assert.match(binary.stdout, /, 0 changed lines\./);
});

test("AC-953-2: a hunk body must account for the reported additions and deletions", () => {
  const filename = "src/short.ts";
  assertUnread(entry(filename, 2, 2, "", "modified", "@@ -1,2 +1,2 @@\n-old\n+new")(), filename);
  assertUnread(entry(filename, 2, 1, "", "modified", "@@ -1 +1 @@\n-old\n+new")(), filename);
  const withAllow = entry(filename, 2, 1, "", "modified", `@@ -1 +1,2 @@\n-old\n+${ALLOW}`)();
  assertUnread(withAllow, filename);
  assert.equal(withAllow.stderr, `${filename}: changed text with no patch to read. A change that can't be read fails.\n`);
  const complete = "@@ -1 +1 @@\n-old\n+new\n@@ -20 +20 @@\n-last\n\\ No newline at end of file\n+end\n\\ No newline at end of file";
  const result = entry(filename, 2, 2, "", "modified", complete)();
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, RISKY);
});

test("AC-953-3: patchless renames need the same scan role at both paths", () => {
  assertUnread(identical("vendor/tool.ts", "src/tool.ts")(), "src/tool.ts");
  assertUnread(identical("src/tool.ts", "vendor/tool.ts")(), "vendor/tool.ts");
  assertUnread(identical("assets/tool.png", "src/tool.ts")(), "src/tool.ts");

  const nested = identical("src/vendor/tool.ts", "src/tool.ts")();
  assert.equal(nested.status, 0, nested.stderr);
  assert.doesNotMatch(nested.stdout, /Lane:/);
});

test("AC-953-4: a matching blob cannot exempt a change from symlink to regular file", () => {
  const filename = "src/tool";
  assertUnread(zeroCountChange({ filename, status: "modified", before: "target", symlink: true }), filename);
});

test("AC-953-4: a recorded rename still reports added allow lines in its patch", () => {
  const filename = "src/domains.js";
  const rename = entry(filename, 1, 0, "allowed-domains.txt", "renamed", `@@ -1 +1,2 @@\n example.com\n+${ALLOW}`)();
  const lane = assertRisky(rename, filename);
  assert.match(lane, /changes the path of an allowed-domains list/);
  assert.match(lane, /adds a suspicious-code-allow line/);
});
