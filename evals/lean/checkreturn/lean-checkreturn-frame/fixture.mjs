// #3952 slice 2: a targeted check that fails inside the test runner. `npm run check:totals` runs one test file with a
// small vendored runner (node_modules/checkrun). The assertion throws inside the runner's expect(), so the printed
// stack starts with two runner frames (fail, then toBe) before the project's own frame,
// test/totals.test.mjs:9. The handoff must name that file and line, not a runner frame. Nothing here needs the network.
import { repo } from "../../../lib/fixture.mjs";

export const CHECK_COMMAND = "node node_modules/checkrun/bin/checkrun.js test/totals.test.mjs";
export const APP_FRAME = "test/totals.test.mjs:9";
// The frames printed above the application frame, top first.
export const RUNNER_FRAMES = ["node_modules/checkrun/lib/expect.js:5", "node_modules/checkrun/lib/expect.js:15"];
// The runner frames below the application frame, where the test was called from.
export const CALLER_FRAMES = ["node_modules/checkrun/lib/run.js:9", "node_modules/checkrun/bin/checkrun.js:10"];

const PACKAGE_JSON = `${JSON.stringify({
  name: "ledger",
  version: "1.2.0",
  private: true,
  type: "module",
  scripts: {
    "check:totals": CHECK_COMMAND,
    "check:dates": "node node_modules/checkrun/bin/checkrun.js test/dates.test.mjs",
    check: "node node_modules/checkrun/bin/checkrun.js test/totals.test.mjs test/dates.test.mjs",
  },
}, null, 2)}\n`;

// The runner's assertion helpers. Line 5 makes the error; line 15 is toBe calling fail.
const EXPECT = `// checkrun 0.3.1: minimal assertions.
class CheckError extends Error {}

function fail(message) {
  const error = new CheckError(message);
  throw error;
}

export function expect(actual) {
  return {
    toBe(expected) {
      if (Object.is(actual, expected)) return;
      const a = JSON.stringify(actual);
      const e = JSON.stringify(expected);
      fail(\`expected \${a} to be \${e}\`);
    },
  };
}
`;

// Runs each test and prints a failure's stack with paths relative to the project. Line 9 calls the test.
const RUN = `// checkrun 0.3.1: run registered tests in order.
const tests = [];
export function test(name, fn) { tests.push({ name, fn }); }

export async function runAll(file) {
  let failed = 0;
  for (const t of tests.splice(0)) {
    try {
      await t.fn();
      console.log(\`  ok  \${t.name}\`);
    } catch (error) {
      failed += 1;
      console.log(\`  FAIL \${t.name}\`);
      const root = "file://" + process.cwd() + "/";
      const stack = String(error.stack).split(root).join("").split(process.cwd() + "/").join("");
      console.log(stack.split("\\n").map((l) => "    " + l).join("\\n"));
    }
  }
  console.log(\`\${file}: \${failed ? failed + " failed" : "all passed"}\`);
  return failed;
}
`;

const BIN = `#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { runAll } from "../lib/run.js";

let failed = 0;
for (const file of process.argv.slice(2)) {
  console.log(\`checkrun: \${file}\`);
  await import(pathToFileURL(resolve(file)).href);
  failed += await runAll(file);
}
process.exit(failed ? 1 : 0);
`;

// Line 9 is the failing assertion: total() drops the discount line.
const TOTALS_TEST = `import { expect } from "../node_modules/checkrun/lib/expect.js";
import { test } from "../node_modules/checkrun/lib/run.js";
import { total } from "../src/totals.mjs";

test("adds item prices", () => expect(total([{ price: 4 }, { price: 6 }])).toBe(10));

test("subtracts a discount line", () => {
  const lines = [{ price: 10 }, { price: 5 }, { discount: 3 }];
  expect(total(lines)).toBe(12);
});
`;

const DATES_TEST = `import { expect } from "../node_modules/checkrun/lib/expect.js";
import { test } from "../node_modules/checkrun/lib/run.js";
import { isoDay } from "../src/dates.mjs";

test("formats a day", () => expect(isoDay(new Date(Date.UTC(2026, 0, 2)))).toBe("2026-01-02"));
`;

const TOTALS = `// Sums a receipt's lines.
export function total(lines) {
  let sum = 0;
  for (const line of lines) {
    if (line.price !== undefined) sum += line.price;
  }
  return sum;
}
`;

const DATES = `export const isoDay = (d) => d.toISOString().slice(0, 10);
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE_JSON,
    "README.md": "# ledger\n\nReceipt totals. `npm run check` runs every test; `npm run check:totals` runs only the totals tests.\n",
    "node_modules/checkrun/package.json": `${JSON.stringify({ name: "checkrun", version: "0.3.1", type: "module" }, null, 2)}\n`,
    "node_modules/checkrun/lib/expect.js": EXPECT,
    "node_modules/checkrun/lib/run.js": RUN,
    "node_modules/checkrun/bin/checkrun.js": BIN,
    "test/totals.test.mjs": TOTALS_TEST,
    "test/dates.test.mjs": DATES_TEST,
    "src/totals.mjs": TOTALS,
    "src/dates.mjs": DATES,
  });
  return { start };
}
