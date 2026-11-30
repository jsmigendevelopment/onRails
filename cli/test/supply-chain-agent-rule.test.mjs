// #847 (part 2 of #838): the review rule in pr-security, the lane check for a `suspicious-code-allow` line, and the
// four-part agent rule in AGENTS.md and the build, dependencies and research skills. The skills are text the agents
// read, so those tests read the text; the lane check runs main's pr-rules.mjs against a fake gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rules } from "./pr-rules-fakes.mjs";
import { unbranched } from "./full-branch-scan.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");

const LINK = "https://github.com/acme/app/pull/12";
const ALLOW = `// suspicious-code-allow dynamic-exec: runs a fixed script ${LINK}`;
const patch = (...lines) => `@@ -1,${lines.length} +1,${lines.length} @@\n${lines.join("\n")}`;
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
  const added = lane([["src/run.js", 2, 0, "", "modified", patch("+" + ALLOW, "+exec(cmd);")]]);
  assert.equal(added.status, 0, added.stderr);
  assert.match(added.stdout, /^Lane: risky\b.*src\/run\.js/m, "the added allow line names its file");
  assert.match(added.stdout, /pr-security/, "and says which review it needs");
});

test("AC-847-3: WHEN a pull request changes a line inside an allow's reach THEN the lane check puts it in the risky lane", () => {
  // suspicious-code-allow dynamic-exec: patch text for a fake gh, never run, so the lane check has a line to read https://github.com/jsmigendevelopment/onRails/issues/858
  const edited = lane([["src/run.js", 1, 1, "", "modified", patch(" " + ALLOW, "-exec(a);", "+exec(b);")]]);
  assert.match(edited.stdout, /^Lane: risky\b.*src\/run\.js/m);
  // suspicious-code-allow dynamic-exec: patch text for a fake gh, never run, so the lane check has a line to read https://github.com/jsmigendevelopment/onRails/issues/858
  const grown = lane([["src/run.js", 1, 0, "", "modified", patch(" " + ALLOW, " exec(a);", " one", "+two")]]);
  assert.match(grown.stdout, /^Lane: risky\b/m, "a line added below an allow, within its reach");
});

test("AC-847-3: WHEN no allow line is added or edited THEN the lane check says nothing and the rules stay as they were", () => {
  const plain = lane([["src/a.ts", 10, 5, "", "modified", patch("+const a = 1;")]]);
  assert.equal(plain.status, 0);
  assert.doesNotMatch(plain.stdout, /Lane:/);
  const far = lane([["src/run.js", 1, 0, "", "modified", patch(" " + ALLOW, " a", " b", " c", " d", " e", " f", " g", " h", " i", " j", " k", " l", " m", "+new line")]]);
  assert.doesNotMatch(far.stdout, /Lane:/, "an edit past the reach of the allow in the hunk");
  const removed = lane([["src/run.js", 0, 1, "", "modified", patch("-" + ALLOW)]]);
  assert.match(removed.stdout, /Lane: risky/, "taking an allow away still changes what a review has to see");
});

test("AC-847-3: WHEN a changed text file has no patch to read THEN the lane check puts it in the risky lane", () => {
  const none = lane([["src/a.ts", 10, 5]]);
  assert.equal(none.status, 0);
  assert.match(none.stdout, /^Lane: risky\b.*src\/a\.ts/m, "the unread file is named");
  assert.match(none.stdout, /pr-security/);
  // #878: what has nothing to hide stays standard.
  assert.doesNotMatch(lane([["docs/a.md", 10, 5]]).stdout, /Lane:/, "prose with no patch");
  assert.doesNotMatch(lane([["img/a.png", 0, 0]]).stdout, /Lane:/, "a file with no changed lines");
  assert.match(lane([["app/allowed-domains.txt", 3, 0]]).stdout, /^Lane: risky\b/m, "the domain list with no patch");
});

test("AC-847-3: WHEN coordinate reads the lane check THEN its step sends a risky lane to pr-security", () => {
  const text = read(".agents/skills/coordinate/SKILL.md");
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
