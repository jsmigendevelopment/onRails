import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { capture } from "./agent-identity-fakes.mjs";
import { BASELINE, cases, fixture, REPO } from "./back-update-fixtures.mjs";
import { read, safeEnv, tmp } from "./helpers.mjs";

const { cases: baselineCases, commit: baselineCommit } = JSON.parse(readFileSync(BASELINE, "utf8"));
for (const { name, input, expected, requests, formatError, skip } of cases) {
  test(name, { skip }, () => {
    const baseline = baselineCases[name];
    assert.ok(baseline, `Missing main baseline for ${name}`);
    const actual = fixture(input);
    const lines = input.repeat ? expected : [expected];
    const bytes = (base64) => base64 === undefined ? undefined : Buffer.from(base64, "base64");
    assert.equal(actual.length, baseline.length);
    for (const [index, result] of actual.entries()) {
      assert.deepEqual(result.plan, baseline[index].plan, "plan exit code, stdout and stderr");
      assert.deepEqual(result.afterLine, bytes(baseline[index].afterLine), "cache bytes immediately after line");
      assert.deepEqual(result.afterPlan, bytes(baseline[index].afterPlan), "cache bytes after plan");
      assert.deepEqual(result.requests, bytes(baseline[index].requests), "requests made by line and plan");
      assert.equal(result.requests?.toString() ?? "", requests.map((url) => `${url}\n`).join(""));
      assert.deepEqual(result.line, { status: 0, stdout: lines[index] ? `${lines[index]}\n` : "", stderr: "" });
      assert.equal(result.formatErrors?.toString(), formatError ? "failed\n" : undefined);
    }
  });
}

test("#1136: comparison tests run without the baseline commit, even with the old regeneration variable set", () => {
  const baseline = readFileSync(BASELINE);
  const env = safeEnv({
    GIT_DIR: join(tmp("onrails-back-no-history-"), ".git"),
    ONRAILS_BACK_UPDATE_BASE: baselineCommit,
  });
  delete env.NODE_TEST_CONTEXT;
  const result = capture(process.execPath, ["--test-name-pattern", "fresh marked outage", fileURLToPath(import.meta.url)], REPO, env);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /fresh marked outage/);
  assert.deepEqual(readFileSync(BASELINE), baseline);
});
test("#1136: /back requests the report and latest.mjs stays under 300 lines", () => {
  assert.match(read(REPO, ".agents/skills/back/SKILL.md"), /node \.agents\/skills\/update\/scripts\/latest\.mjs line --report-unavailable`/);
  assert.ok(read(REPO, "scripts/latest.mjs").trimEnd().split("\n").length < 300);
});
