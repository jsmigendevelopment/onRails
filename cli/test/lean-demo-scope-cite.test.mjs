// #3341 slice 4: the offline m1-scope-cite example, run through the real decision-citations.mjs CLI. The expected
// counts are worked out here from the example's records with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/decision-citations.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-scope-cite/", import.meta.url));
const RECORDS = join(DIR, "records.json");
const input = JSON.parse(readFileSync(RECORDS, "utf8"));

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// Independent tally: a record counts only when it changes a docs/decisions/<issue>-<n>.md file, and each such file is
// matched only by that same record's body citing its exact id.
function tally(records) {
  const out = { eligible: 0, matching: 0, missing: 0, unknown: 0, skipped: 0 };
  for (const r of records) {
    const ids = [...new Set(r.changed.map((p) => /^docs\/decisions\/(\d+-\d+)\.md$/.exec(p)?.[1]).filter(Boolean))];
    if (!ids.length) {
      out.skipped += 1;
      continue;
    }
    out.eligible += 1;
    for (const id of ids) {
      if (typeof r.body !== "string") out.unknown += 1;
      else if (r.body.includes(`decision ${id}`) || r.body.includes(`docs/decisions/${id}.md`)) out.matching += 1;
      else out.missing += 1;
    }
  }
  return out;
}

const counts = ({ eligible, matching, missing, unknown, skipped }) => ({ eligible, matching, missing, unknown, skipped });

test("AC-3341-4: one change citing one of its two decision files and a peer with none give one matching, one missing, nothing from the peer", () => {
  const [change, peer] = input.records;
  // The case holds as described: two changed decision files, one cited; the peer changes none but cites the other.
  assert.equal(change.changed.filter((p) => p.startsWith("docs/decisions/")).length, 2);
  assert.equal(peer.changed.filter((p) => p.startsWith("docs/decisions/")).length, 0);
  // Built at run time so decision-ids.test.mjs's scan doesn't read the synthetic id as the kit citing it.
  const uncited = change.changed.map((p) => /(\d+-\d+)\.md$/.exec(p)?.[1]).filter(Boolean).find((id) => !change.body.includes(id));
  assert.ok(peer.body.includes(["decision", uncited].join(" ")), "the peer cites the change's uncited file, so a leak would show");

  const expected = { eligible: 1, matching: 1, missing: 1, unknown: 0, skipped: 1 };
  assert.deepEqual(tally(input.records), expected, "the hand count agrees with the stated result");

  const res = cli("--json", RECORDS);
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout);
  assert.deepEqual(counts(got), expected);
  assert.equal(got.windows.before, "unmeasured");
  assert.deepEqual(got.windows.after, { eligible: 1, matching: 1, missing: 1, unknown: 0 });
});

test("AC-3341-4: the peer contributes nothing: without it only the skipped count changes", () => {
  const file = join(tmp("onrails-scope-cite-"), "records.json");
  writeFileSync(file, JSON.stringify({ records: [input.records[0]] }));
  const res = cli("--json", file);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(counts(JSON.parse(res.stdout)), { eligible: 1, matching: 1, missing: 1, unknown: 0, skipped: 0 });
});

test("AC-3341-4: the folder's worked result is the CLI's text output, and the README's command is the one run", () => {
  const res = cli(RECORDS);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(join(DIR, "expected.txt"), "utf8"));
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  assert.ok(readme.includes("node scripts/lean/decision-citations.mjs scripts/lean/examples/m1-scope-cite/records.json"));
  for (const line of res.stdout.trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
});
