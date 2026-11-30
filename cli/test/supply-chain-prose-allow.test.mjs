// #869 (part of #838): the lane check reads the allow token in code, not in prose. The patch text is made up for a
// fake gh and never run; the link is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { patchedFile, rules } from "./pr-rules-fakes.mjs";

const LINK = "https://github.com/acme/app/pull/12";
const ALLOW = `// suspicious-code-allow dynamic-exec: runs a fixed script ${LINK}`;
const PROSE = "- The scanner reads a `suspicious-code-allow` comment as a review (#848).";
const lane = (name, lines, previous = "") => rules({ files: [patchedFile(name, lines, { previous })] }).stdout;
// A CHANGELOG-style edit: an older line names the token in prose, and a nearby line is added.
const changelogPair = [" ## [Unreleased]", "+- Fixed a thing.", " ", " " + PROSE];

test("AC-869-1: WHEN a CHANGELOG-style prose line names the token and a nearby line is edited THEN the lane stays standard", () => {
  for (const name of ["CHANGELOG.md", "docs/notes.md", "docs/plain.txt", "notes.txt", "Notes.MD", "docs/guide.mdx", "docs/guide.rst"]) {
    assert.doesNotMatch(lane(name, changelogPair), /^Lane: risky/m, name);
  }
  assert.match(lane("CHANGELOG.md", changelogPair), /^Lane: standard \(allow token in prose only\)/m, "and says why");
  assert.doesNotMatch(lane("CHANGELOG.md", [" a", "+b"]), /Lane:/, "no token, no line at all");
});

test("AC-869-2: WHEN the same pair is in a .mjs file THEN the lane stays risky", () => {
  const pair = [" // " + PROSE, "+run(b);"];
  for (const name of ["src/run.mjs", "src/run.js", "src/run.ts", "scripts/run.py", "bin/run.sh"]) {
    assert.match(lane(name, pair), /^Lane: risky\b/m, name);
    assert.doesNotMatch(lane(name, pair), /Lane: standard/, name);
  }
  assert.match(lane("src/run.mjs", ["+" + ALLOW]), /^Lane: risky\b.*adds a suspicious-code-allow line/m);
});

test("AC-869-3: WHEN the file has an unknown extension or none THEN the lane stays risky", () => {
  const pair = [" # suspicious-code-allow dynamic-exec: ok " + LINK, "+run b"];
  for (const name of ["tools/run.zzz", "tools/run", "Makefile", "docs/run.zzz", "docs/run.js", "docs/data.json", "notes.md.js", "md"]) {
    assert.match(lane(name, pair), /^Lane: risky\b/m, name);
  }
});

test("AC-869-4: WHEN the token is in another letter case in a code file THEN the lane check still reads it as an allow", () => {
  assert.match(lane("src/run.js", ["+// Suspicious-Code-ALLOW dynamic-exec: ok " + LINK]), /^Lane: risky\b/m);
  assert.match(lane("src/run.js", [" // SUSPICIOUS-CODE-ALLOW dynamic-exec: ok " + LINK, "+run(b);"]), /^Lane: risky\b/m);
  assert.match(lane("src/run.js", ["+run(b);", " // suspicious-code-allow dynamic-exec: ok " + LINK]), /^Lane: risky\b/m, "an edit above");
});

test("AC-869-5: WHEN the allowed-domains list changes THEN the lane stays risky, whatever its extension", () => {
  assert.match(lane("allowed-domains.txt", ["+example.com"]), /^Lane: risky\b.*allowed-domains/m);
  assert.match(lane("app/allowed-domains.txt", ["-example.com"]), /^Lane: risky\b/m);
  assert.match(lane("docs/allowed-domains.TXT", ["+example.com"]), /^Lane: risky\b/m);
});

test("AC-869-6: WHEN a code file is renamed to a prose name, or a prose file to code, THEN the code side is still read", () => {
  const removal = ["-" + ALLOW];
  assert.match(lane("notes.md", removal, "src/run.js"), /^Lane: risky\b/m, "a code file renamed to .md");
  assert.match(lane("src/run.js", ["+" + ALLOW], "notes.md"), /^Lane: risky\b/m, "a prose file renamed to code");
  assert.doesNotMatch(lane("notes.md", changelogPair, "OLD.md"), /^Lane: risky/m, "prose renamed to prose");
});

test("AC-869-8: WHEN the allowed-domains list is renamed to a prose name THEN the lane stays risky", () => {
  const out = lane("notes.md", ["-example.com", "+evil.com", " suspicious-code-allow"], "allowed-domains.txt");
  assert.match(out, /^Lane: risky\b.*allowed-domains/m);
  assert.doesNotMatch(out, /Lane: standard/);
});

test("AC-869-7: WHEN a prose file names the token and a code file's allow is added in the same pull request THEN the lane is risky", () => {
  const out = rules({ files: [patchedFile("CHANGELOG.md", changelogPair), patchedFile("src/run.js", ["+" + ALLOW])] }).stdout;
  assert.match(out, /^Lane: risky\b.*src\/run\.js/m);
  assert.doesNotMatch(out, /CHANGELOG/);
  assert.doesNotMatch(out, /Lane: standard/);
});
