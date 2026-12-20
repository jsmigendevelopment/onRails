// #3342 slice 2: the offline m1-delivery-table example, run through the real manual-coverage.mjs CLI. The expected
// counts are worked out here from the example's reports with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/manual-coverage.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-delivery-table/", import.meta.url));
const FAILED = join(DIR, "failed-report.md");
const CLAIM = join(DIR, "prose-claim.md");

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// Independent tally: a report is a documented run only when a table headed Input | Expected | Actual | Result has a
// row with four non-empty cells; any failed row fails the run, all passed rows pass it, else unknown.
function tally(texts) {
  const out = { measured: true, reports: texts.length, runs: 0, noRun: 0, pass: 0, fail: 0, unknown: 0 };
  for (const text of texts) {
    const lines = text.split("\n").map((l) => l.trim());
    const head = lines.findIndex((l) => /^\|\s*Input\s*\|\s*Expected\s*\|\s*Actual\s*\|\s*Result\s*\|$/i.test(l));
    const rows = head < 0 ? [] : lines.slice(head + 2).filter((l) => l.startsWith("|"))
      .map((l) => l.slice(1, -1).split("|").map((c) => c.trim()))
      .filter((r) => r.length === 4 && r.every(Boolean));
    if (rows.length === 0) { out.noRun += 1; continue; }
    out.runs += 1;
    const results = rows.map((r) => r[3].toLowerCase());
    if (results.some((r) => r.startsWith("fail"))) out.fail += 1;
    else if (results.every((r) => r.startsWith("pass"))) out.pass += 1;
    else out.unknown += 1;
  }
  return out;
}

test("AC-3342-2: a filled report with a failed check and a prose-only success claim give one documented failure and one absent run", () => {
  const failed = readFileSync(FAILED, "utf8");
  const claim = readFileSync(CLAIM, "utf8");
  // The case holds as described: the table records a failed row next to a passing one; the claim says it passed but has no table.
  assert.match(failed, /\|\s*fail\s*\|/);
  assert.match(failed, /\|\s*pass\s*\|/);
  assert.match(claim, /passed/);
  assert.doesNotMatch(claim, /\|/);

  const expected = { measured: true, reports: 2, runs: 1, noRun: 1, pass: 0, fail: 1, unknown: 0 };
  assert.deepEqual(tally([failed, claim]), expected, "the hand count agrees with the stated result");

  const res = cli("--json", "--after", FAILED, "--after", CLAIM);
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout);
  assert.deepEqual(got.before, { measured: false });
  assert.deepEqual(got.after, expected);
});

test("AC-3342-2: the prose claim alone is no run, never a pass", () => {
  const res = cli("--json", "--after", CLAIM);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).after, { measured: true, reports: 1, runs: 0, noRun: 1, pass: 0, fail: 0, unknown: 0 });
});

test("AC-3342-2: the folder's worked result is the CLI's text output, and the README's command is the one run", () => {
  const rel = "scripts/lean/examples/m1-delivery-table/";
  const res = cli("--after", FAILED, "--after", CLAIM);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(join(DIR, "expected.txt"), "utf8"));
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/manual-coverage.mjs --after ${rel}failed-report.md --after ${rel}prose-claim.md`));
  for (const line of res.stdout.trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
});
