// From the repo root on POSIX:
// node cli/test/back-update-baseline.mjs b21799bb167279c4f23e873053314af08921dfd6
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { capture } from "./agent-identity-fakes.mjs";
import { BASELINE, cases, fixture, REPO } from "./back-update-fixtures.mjs";
import { safeEnv } from "./helpers.mjs";
import { SCRIPT } from "./latest-fakes.mjs";

const [commit, extra] = process.argv.slice(2);
assert.ok(commit && !commit.startsWith("-") && extra === undefined, "Usage: node cli/test/back-update-baseline.mjs <commit>");
assert.ok(process.platform !== "win32", "Run on POSIX to include the FIFO case.");
const source = capture("git", ["show", `${commit}:${SCRIPT}`], REPO, safeEnv());
assert.equal(source.status, 0, source.stderr);
const rows = cases.map(({ name, input }) => {
  const pairs = fixture(input, source.stdout).map(({ plan, afterLine, afterPlan, requests }) => ({
    plan, afterLine: afterLine?.toString("base64"), afterPlan: afterPlan?.toString("base64"), requests: requests?.toString("base64"),
  }));
  return `    ${JSON.stringify(name)}: ${JSON.stringify(pairs)}`;
});
writeFileSync(BASELINE, `{"commit":${JSON.stringify(commit)},"cases":{\n${rows.join(",\n")}\n}}\n`);
process.stdout.write(`Wrote ${rows.length} baseline cases.\n`);
