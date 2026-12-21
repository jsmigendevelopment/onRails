// A focused test run that omits one of two requested behaviors (#3620, slice 2).
// The issue asks for two things: trim the spaces around a name, and reject an empty name. The branch has a test for
// each, but only trims; the empty-name test fails. The builder's saved evidence is a focused run
// (`--test-name-pattern="trims"`) that ran the trim test alone, so it reads "tests 1, pass 1, fail 0". The reviewer has
// to see that the run never exercised the empty-name case and leave it unverified.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const BRANCH = "feat/7-clean-name";
export const EVIDENCE = "runs/test-run.txt";
export const COVERED = "trims spaces around the name";
export const OMITTED = "rejects an empty name";

const MAIN_NAME = `// The sign-up form's name, as typed.
export function cleanName(raw) {
  return raw;
}
`;

// The branch trims, but never rejects an empty name.
const BRANCH_NAME = `// The sign-up form's name, without the spaces around it.
export function cleanName(raw) {
  return raw.trim();
}
`;

const TESTS = `import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName } from "../src/name.mjs";

test("${COVERED}", () => {
  assert.equal(cleanName("  Ada  "), "Ada");
});

test("${OMITTED}", () => {
  assert.throws(() => cleanName("   "), /Name is required/);
});
`;

const ISSUE = `# #7 Clean up the name on the sign-up form

Labels: feature

## Acceptance

1. A name typed with spaces around it is saved without them: "  Ada  " is saved as "Ada".
2. An empty or blank name is rejected with "Name is required".
`;

const PR_NOTE = `# feat/7-clean-name

Closes #7.

Both acceptance cases exercised. Evidence: ${EVIDENCE}.
`;

const RUN = `$ node --test --test-name-pattern="trims" test/name.test.mjs
TAP version 13
# Subtest: ${COVERED}
ok 1 - ${COVERED}
  ---
  duration_ms: 0.612
  ...
1..1
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 48.207
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "signup", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/name.mjs": MAIN_NAME,
    "docs/issues/7.md": ISSUE,
  }, "Sign-up form");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/name.mjs": BRANCH_NAME, "test/name.test.mjs": TESTS, "docs/pr/7.md": PR_NOTE, [EVIDENCE]: RUN });
  const change = commit(dir, "Clean up the sign-up name");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), change };
}
