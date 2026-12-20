// #3342 slice 1: the offline m1-delivery-qa example, run through the real qa-coverage.mjs CLI. The expected counts are
// worked out here from the example's notices and QA records with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/qa-coverage.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-delivery-qa/", import.meta.url));
const NOTICES = join(DIR, "notices.json");
const QA = join(DIR, "qa.json");
const notices = JSON.parse(readFileSync(NOTICES, "utf8")).notices;
const records = JSON.parse(readFileSync(QA, "utf8")).records;

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// This file's own reading of a QA line: "QA: pass @ <sha>" or "QA: fail @ <sha>".
const parse = (line) => {
  const [result, sha] = line.replace(/^QA: /, "").split(" @ ");
  return { result, sha };
};

// Independent tally: a notice is credited only when some run passed at its exact sha and none failed there.
function tally(list, lines) {
  const runs = lines.map(parse);
  let withProof = 0;
  for (const n of list) {
    const here = runs.filter((r) => r.sha === n.sha).map((r) => r.result);
    if (here.includes("pass") && !here.includes("fail")) withProof += 1;
  }
  return { notices: list.length, withProof, withoutProof: list.length - withProof };
}

const counts = ({ notices: n, withProof, withoutProof }) => ({ notices: n, withProof, withoutProof });

test("AC-3342-1: two notices at successive revisions, only the first with a matching pass, credit exactly one", () => {
  const [first, second] = notices;
  // The case holds as described: one issue, two different revisions, and the only run passed at the first.
  assert.equal(notices.length, 2);
  assert.equal(first.issue, second.issue);
  assert.notEqual(first.sha, second.sha);
  assert.deepEqual(records.map(parse), [{ result: "pass", sha: first.sha }]);

  const expected = { notices: 2, withProof: 1, withoutProof: 1 };
  assert.deepEqual(tally(notices, records), expected, "the hand count agrees with the stated result");

  const res = cli("--json", NOTICES, QA);
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout);
  assert.deepEqual(counts(got.windows.after), expected);
  assert.equal(got.windows.after.share, 0.5);
  assert.equal(got.windows.before.measured, false);
  assert.equal(got.windows.before.share, null);
  assert.deepEqual(got.credited, [{ issue: first.issue, sha: first.sha, window: "after" }]);
  assert.deepEqual(got.gaps, [{ issue: second.issue, sha: second.sha, window: "after", reason: "no QA record at this revision" }]);
});

test("AC-3342-1: a pass recorded at the second revision credits both, so the revision is what decides", () => {
  const file = join(tmp("onrails-delivery-qa-"), "qa.json");
  writeFileSync(file, JSON.stringify({ records: [...records, `QA: pass @ ${notices[1].sha}`] }));
  const res = cli("--json", NOTICES, file);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(counts(JSON.parse(res.stdout).windows.after), { notices: 2, withProof: 2, withoutProof: 0 });
});

test("AC-3342-1: the folder's worked result is the CLI's text output, and the README's command is the one run", () => {
  const res = cli(NOTICES, QA);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(join(DIR, "expected.txt"), "utf8"));
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  assert.ok(
    readme.includes(
      "node scripts/lean/qa-coverage.mjs scripts/lean/examples/m1-delivery-qa/notices.json scripts/lean/examples/m1-delivery-qa/qa.json",
    ),
  );
  for (const line of res.stdout.trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
});
