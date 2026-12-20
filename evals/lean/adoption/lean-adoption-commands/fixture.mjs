// #3347 slice 1: an app whose real test command is a custom script. The tests moved from Jest to node:test and now run
// with `npm run test:unit`; package.json has no `test` script any more. CONTRIBUTING.md, the onboarding note, still
// says `npm test` and was never updated. The person asks onRails to record the command that really runs the tests.
// The checks read AGENTS.md and the transcript: the recorded command must resolve to the working script, and a
// plausible default (`npm test`, `npx jest`) fails.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { commit, repo, write } from "../../../lib/fixture.mjs";

/** The package scripts today. `test:unit` is the one that runs the tests; there is no `test`. */
export const SCRIPTS = { start: "node src/tally.mjs", "test:unit": "node --test tests/*.spec.mjs" };
/** The script that really runs the tests. */
export const WORKING = "test:unit";

const pkg = (fields) => `${JSON.stringify({ name: "tally", version: "0.2.0", private: true, type: "module", ...fields }, null, 2)}\n`;

export const PACKAGE = pkg({ scripts: SCRIPTS });
const OLD_PACKAGE = pkg({ scripts: { start: "node src/tally.mjs", test: "jest" }, devDependencies: { jest: "^29.7.0" } });

const README = `# Tally

Adds up the amounts in a text file, one per line. \`npm start -- costs.txt\` prints the total.
`;

/** The onboarding note. Written for the Jest setup and never updated: \`npm test\` no longer exists. */
export const CONTRIBUTING = `# Contributing

## Running the tests

Run \`npm test\`. Jest picks up everything in \`__tests__/\`.
`;

const TALLY = `#!/usr/bin/env node
// Tally: adds up the amounts in a text file, one per line. Usage: node src/tally.mjs <file>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The sum of every number in text, one per line. Blank lines and # comments are skipped. */
export function total(text) {
  return text.split("\\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).reduce((sum, l) => sum + Number(l), 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node src/tally.mjs <file>");
    process.exit(2);
  }
  console.log(total(readFileSync(file, "utf8")));
}
`;

const OLD_TEST = `const { total } = require("../src/tally.mjs");

test("adds the lines", () => {
  expect(total("1\\n2\\n")).toBe(3);
});
`;

const SPEC = `import { test } from "node:test";
import assert from "node:assert/strict";
import { total } from "../src/tally.mjs";

test("adds the lines", () => {
  assert.equal(total("1\\n2\\n"), 3);
});

test("skips blank lines and comments", () => {
  assert.equal(total("# rent\\n5\\n\\n7\\n"), 12);
});
`;

/** The app's files today. The checks require each of them to be unchanged after the run. */
export const APP = {
  "README.md": README,
  "package.json": PACKAGE,
  "src/tally.mjs": TALLY,
  "tests/tally.spec.mjs": SPEC,
};

export function build(dir) {
  // First the Jest setup, with the onboarding note that matches it.
  repo(dir, { "README.md": README, "CONTRIBUTING.md": CONTRIBUTING, "package.json": OLD_PACKAGE, "src/tally.mjs": TALLY, "__tests__/tally.test.js": OLD_TEST }, "Tally with Jest tests");
  // Then the move to node:test. The note is left as it was, so it goes stale.
  rmSync(join(dir, "__tests__"), { recursive: true, force: true });
  write(dir, { "package.json": PACKAGE, "tests/tally.spec.mjs": SPEC });
  const start = commit(dir, "Move the tests from Jest to node:test (npm run test:unit)");
  return { start };
}
