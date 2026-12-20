// #3342 slice 3: the offline m1-delivery-lane example, run through the real specialist-coverage.mjs CLI. The expected
// counts are worked out here from the example's PRs with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/specialist-coverage.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-delivery-lane/", import.meta.url));
const PRS = join(DIR, "prs.json");
const input = JSON.parse(readFileSync(PRS, "utf8"));

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// The sha a comment's first line records a security verdict at, by this file's own reading of pr-security's line.
const verdictAt = (body) => {
  const [first] = body.split("\n");
  for (const prefix of ["Security review: approve @ ", "Security review: request changes @ "]) {
    if (first.startsWith(prefix)) return first.slice(prefix.length).trim();
  }
  return null;
};

// Independent tally: only lane:risky changes count; a change is covered only when a verdict names its exact head.
function tally(prs) {
  const out = { risky: 0, covered: 0, stale: 0, none: 0 };
  for (const pr of prs) {
    if (!pr.labels.includes("lane:risky")) continue;
    out.risky += 1;
    const shas = (pr.comments ?? []).map((c) => verdictAt(c.body)).filter(Boolean);
    if (shas.includes(pr.head)) out.covered += 1;
    else if (shas.length) out.stale += 1;
    else out.none += 1;
  }
  return out;
}

const counts = ({ risky, covered, stale, none }) => ({ risky, covered, stale, none });

test("AC-3342-3: two risky changes with verdicts, one at a previous head, credit only the verdict at the current head", () => {
  const [current, previous] = input.prs;
  // The case holds as described: both risky, both with a verdict; one at its head, one at another sha.
  for (const pr of input.prs) assert.ok(pr.labels.includes("lane:risky"));
  assert.equal(verdictAt(current.comments[0].body), current.head);
  const old = verdictAt(previous.comments[0].body);
  assert.ok(old && old !== previous.head, "the second verdict names a sha other than the current head");

  const expected = { risky: 2, covered: 1, stale: 1, none: 0 };
  assert.deepEqual(tally(input.prs), expected, "the hand count agrees with the stated result");

  const res = cli("--json", PRS);
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout);
  assert.deepEqual(counts(got.counts), expected);
  assert.equal(got.counts.notRisky, 0);
  assert.deepEqual(got.stale, [previous.number]);
  assert.deepEqual(got.none, []);
  assert.equal(got.windows.before, "unmeasured");
  assert.deepEqual(got.windows.after, expected);
});

test("AC-3342-3: moving the stale verdict to the current head turns it covered, so the head is what decides", () => {
  const prs = structuredClone(input.prs);
  prs[1].comments[0].body = prs[1].comments[0].body.replace(verdictAt(prs[1].comments[0].body), prs[1].head);
  const file = join(tmp("onrails-delivery-lane-"), "prs.json");
  writeFileSync(file, JSON.stringify({ prs }));
  const res = cli("--json", file);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(counts(JSON.parse(res.stdout).counts), { risky: 2, covered: 2, stale: 0, none: 0 });
});

test("AC-3342-3: the folder's worked result is the CLI's text output, and the README's command is the one run", () => {
  const res = cli(PRS);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(join(DIR, "expected.txt"), "utf8"));
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  assert.ok(readme.includes("node scripts/lean/specialist-coverage.mjs scripts/lean/examples/m1-delivery-lane/prs.json"));
  for (const line of res.stdout.trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
});
