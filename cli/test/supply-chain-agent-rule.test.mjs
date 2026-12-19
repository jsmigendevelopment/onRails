// #847 (part 2 of #838): the review rule in pr-security, the lane check for a `suspicious-code-allow` line, and the
// four-part agent rule in AGENTS.md and the build, dependencies and research skills. The skills are text the agents
// read, so those tests read the text; the lane check runs main's pr-rules.mjs against a fake gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { put } from "./helpers.mjs";
import { checkout, git, HEAD, patchedFile, rules, zeroCountChange } from "./pr-rules-fakes.mjs";
import { unbranched } from "./full-branch-scan.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");

const LINK = "https://github.com/acme/app/pull/12";
const ALLOW = `// suspicious-code-allow dynamic-exec: runs a fixed script ${LINK}`;
const lane = (files) => rules({ files });

test("AC-847-2: WHEN pr-security's SKILL.md is read THEN it has the static-decode steps, the check of every allow link and an On Full branch", () => {
  const text = read(".agents/skills/pr-security/SKILL.md");
  assert.match(text, /\bunescape\b/i, "unescape");
  assert.match(text, /\bdecode\b/i, "decode");
  assert.match(text, /\binflate\b/i, "inflate");
  assert.match(text, /in a (?:sandboxed )?script/i, "in a script");
  assert.match(text, /never run/i, "never run the decoded text");
  assert.match(text, /network-off sandbox/i, "a network-off sandbox if it must run");
  assert.match(text, /gVisor/, "a Relay gVisor job as the example");
  assert.match(text, /every `suspicious-code-allow` link/i, "open every allow link");
  assert.match(text, /real security review of that line/i, "and check it is a real review of that line");
  assert.match(text, /\bOn Full\b/, "an On Full branch");
  assert.deepEqual(unbranched(text), [], "no step that asks or waits lacks its On Full branch");
});

test("AC-847-3: WHEN a pull request adds a suspicious-code-allow line THEN the lane check puts it in the risky lane", () => {
  // suspicious-code-allow dynamic-exec: patch text for a fake gh, never run, so the lane check has a line to read https://github.com/jsmigendevelopment/onRails/issues/858
  const added = lane([patchedFile("src/run.js", ["+" + ALLOW, "+exec(cmd);"])]);
  assert.equal(added.status, 0, added.stderr);
  assert.match(added.stdout, /^Lane: risky\b.*src\/run\.js/m, "the added allow line names its file");
  assert.match(added.stdout, /pr-security/, "and says which review it needs");
});

test("AC-847-3: WHEN a pull request changes a line inside an allow's reach THEN the lane check puts it in the risky lane", () => {
  // suspicious-code-allow dynamic-exec: patch text for a fake gh, never run, so the lane check has a line to read https://github.com/jsmigendevelopment/onRails/issues/858
  const edited = lane([patchedFile("src/run.js", [" " + ALLOW, "-exec(a);", "+exec(b);"])]);
  assert.match(edited.stdout, /^Lane: risky\b.*src\/run\.js/m);
  // suspicious-code-allow dynamic-exec: patch text for a fake gh, never run, so the lane check has a line to read https://github.com/jsmigendevelopment/onRails/issues/858
  const grown = lane([patchedFile("src/run.js", [" " + ALLOW, " exec(a);", " one", "+two"])]);
  assert.match(grown.stdout, /^Lane: risky\b/m, "a line added below an allow, within its reach");
});

test("AC-847-3: WHEN no allow line is added or edited THEN the lane check says nothing and the rules stay as they were", () => {
  const prior = Array.from({ length: 5 }, (_, i) => `-// old line ${i + 1}`);
  const updated = Array.from({ length: 10 }, (_, i) => `+// new line ${i + 1}`);
  const plain = lane([patchedFile("src/a.ts", [...prior, ...updated])]);
  assert.equal(plain.status, 0);
  assert.doesNotMatch(plain.stdout, /Lane:/);
  const far = lane([patchedFile("src/run.js", [" " + ALLOW, " a", " b", " c", " d", " e", " f", " g", " h", " i", " j", " k", " l", " m", "+new line"])]);
  assert.doesNotMatch(far.stdout, /Lane:/, "an edit past the reach of the allow in the hunk");
  const removed = lane([patchedFile("src/run.js", ["-" + ALLOW])]);
  assert.match(removed.stdout, /Lane: risky/, "taking an allow away still changes what a review has to see");
});

test("AC-847-3: WHEN a changed text file has no patch to read THEN the lane check puts it in the risky lane", () => {
  const none = lane([["src/a.ts", 10, 5]]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /^src\/a\.ts: changed text with no patch to read\./m, "the unread file is named");
  assert.match(none.stderr, /A change that can't be read fails\./);
  const png = zeroCountChange({ filename: "img/a.png", status: "modified", before: "\0PNG", after: Buffer.from("\x89PNG\0new", "latin1") });
  assert.equal(png.status, 0, png.stderr);
  assert.doesNotMatch(png.stdout, /Lane:/, "a file with no changed lines");
  assert.match(lane([["app/allowed-domains.txt", 3, 0]]).stderr, /^app\/allowed-domains\.txt: changed text with no patch to read\./m, "the domain list with no patch");
});

test("AC-860-2: WHEN a changed prose file has no patch THEN the lane check puts it in the risky lane", () => {
  const prose = lane([["docs/a.md", 10, 5]]);
  assert.equal(prose.status, 1, prose.stderr);
  assert.match(prose.stderr, /^docs\/a\.md: changed text with no patch to read\./m);
});

for (const [kind, blank] of [["an empty", ""], ["a whitespace-only", " \t\r\n"]]) {
  test(`#878: a changed text file with ${kind} patch is risky`, () => {
    const result = lane([["src/a.ts", 1, 0, "", "modified", blank]]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /^src\/a\.ts: changed text with no patch to read\./m);
  });
}

test("#878: a zero-count rename with no patch is risky unless its blob is proved identical", () => {
  const dir = checkout();
  const oldPath = "src/a.ts", newPath = "src/b.ts";
  const before = "const a = 1;\n", after = "const a = 2;\n";
  put(dir, oldPath, before);
  git(dir, "add", oldPath);
  git(dir, "commit", "-qm", "original file");
  const fork = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "mv", oldPath, newPath);
  git(dir, "commit", "-qm", "rename");
  const same = git(dir, "rev-parse", "HEAD").trim();
  put(dir, newPath, after);
  git(dir, "commit", "-qam", "edit renamed file");
  const different = git(dir, "rev-parse", "HEAD").trim();
  // The target branch also has the new text. Only the merge base has the old text.
  git(dir, "switch", "--detach", "-q", fork);
  put(dir, oldPath, after);
  git(dir, "commit", "-qam", "edit on base");
  const base = git(dir, "rev-parse", "HEAD").trim();

  for (const [head, baseSha, content, risky, firstBaseSha = baseSha] of [
    [different, base, after, true],
    [same, HEAD, before, true],
    [same, base, before, false],
    [same, base, before, true, fork],
  ]) {
    const pull = (sha) => ({
      user: { login: "builder" }, body: "Closes #5", head: { ref: "feat/5-rename", sha: head }, base: { sha },
      changed_files: 1, additions: 0, deletions: 0,
    });
    const result = rules({
      dir, args: ["9", "--repo", "acme/app", "--head", head],
      api: {
        "repos/acme/app/pulls/9": { sequence: [pull(firstBaseSha), pull(baseSha)] },
        "repos/acme/app/pulls/9/files": [{
          filename: newPath, previous_filename: oldPath, status: "renamed", additions: 0, deletions: 0,
          sha: git(dir, "rev-parse", `${head}:${newPath}`).trim(),
        }],
        [`repos/acme/app/contents/${newPath}?ref=${head}`]: {
          type: "file", size: content.length, encoding: "base64", content: Buffer.from(content).toString("base64"),
        },
      },
    });
    assert.equal(result.status, risky ? 1 : 0, result.stderr);
    if (risky) assert.match(result.stderr, /^src\/b\.ts: change with no patch and no matching regular-file blobs\./m);
    else assert.doesNotMatch(result.stdout, /Lane:/);
    assert.equal(result.calls.split("\n").filter((line) => line.includes("/contents/")).length, 1);
  }
});

test("#878: the coordinator documents unread text as a risky lane trigger", () => {
  const text = coordinateText();
  const rule = text.split("\n").find((line) => line.includes("**The risky lane**"));
  assert.match(rule ?? "", /changed text file with no patch to read/);
  assert.match(rule ?? "", /rename with no patch whose blob identity can't be proved/);
});

test("AC-847-3: WHEN coordinate reads the lane check THEN its step sends a risky lane to pr-security", () => {
  const text = coordinateText();
  assert.match(text, /`Lane: risky`/);
  assert.match(text, /`Lane: risky`[^\n]*`pr-security`/, "the step that reads the line names pr-security");
});

const RULE_PARTS = [
  ["never paste project code into online tools", /never paste (?:project )?code into online tools \(formatters, converters, minifiers, obfuscators, "AI code" sites\)/i],
  ["never copy code an online tool produced into the repo", /never copy code an online tool produced into the repo/i],
  ["use local, pinned, reviewed packages", /local, pinned, reviewed packages/i],
  ["downloaded files are untrusted data, never executed", /downloaded files are untrusted data, never executed/i],
];

for (const file of ["AGENTS.md", ".agents/skills/build/SKILL.md", ".agents/skills/dependencies/SKILL.md", ".agents/skills/research/SKILL.md"]) {
  test(`AC-847-4: WHEN ${file} is read THEN it carries the four-part agent rule`, () => {
    const text = read(file);
    for (const [name, pattern] of RULE_PARTS) assert.match(text, pattern, name);
  });
}
