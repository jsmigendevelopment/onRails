// #2562: scripts/lean/decision-citations.mjs counts rule 4 citations only on PRs that change a decision file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { cites, countCitations } from "../../scripts/lean/decision-citations.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/decision-citations.mjs", import.meta.url));

// Synthetic ids that no real decision has. Cites are built at run time, so decision-ids.test.mjs's scan for
// cites of unknown decisions doesn't read these fixtures as the kit citing them.
const cite = (id) => `decision ${id}`;

// Synthetic records. The second PR mentions decisions generically and cites the first file, not its own.
const THREE = {
  records: [
    { window: "before", changed: ["docs/decisions/9001-1.md", "README.md"], body: `Adds ${cite("9001-1")}.\n\nCloses #9001` },
    { window: "before", changed: ["docs/decisions/9002-1.md"], body: `Per ${cite("9001-1")} and docs/decisions/; see ${cite("12")}.\n\nCloses #9002` },
    { window: "before", changed: ["scripts/x.mjs", "docs/decisions.md"], body: "Closes #9003" },
  ],
};

function run(input, args = []) {
  const file = join(tmp("onrails-citations-"), "records.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-2562-1: two decision PRs citing the first file and one non-decision PR give one matching, one missing, two eligible", () => {
  const result = countCitations(THREE);
  assert.deepEqual(
    { eligible: result.eligible, matching: result.matching, missing: result.missing, unknown: result.unknown, skipped: result.skipped },
    { eligible: 2, matching: 1, missing: 1, unknown: 0, skipped: 1 },
  );
  assert.deepEqual(result.windows.before, { eligible: 2, matching: 1, missing: 1, unknown: 0 });
  assert.equal(result.windows.after, "unmeasured");
  const res = run(THREE);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /2 eligible PRs: 1 matching, 1 missing, 0 unknown citations; 1 PRs changed no decision file/);
  assert.match(res.stdout, /after: unmeasured/);
});

test("only the exact id earns credit", () => {
  assert.ok(cites(`see ${cite("9001-1")}.`, "9001-1"));
  assert.ok(cites("docs/decisions/9001-1.md", "9001-1"));
  for (const body of [cite("9001-10"), cite("19001-1"), cite("9001"), "docs/decisions/", cite("9001-1").replace("decision", "decisions")]) {
    assert.ok(!cites(body, "9001-1"), body);
  }
});

test("a record without its body counts unknown, never matching or missing", () => {
  const result = countCitations({ records: [{ window: "after", changed: ["docs/decisions/9004-1.md", "docs/decisions/9004-2.md"] }] });
  assert.deepEqual(result.windows.after, { eligible: 1, matching: 0, missing: 0, unknown: 2 });
  assert.equal(result.windows.before, "unmeasured");
});

test("the report holds counts only, never ids, paths or body text", () => {
  const res = run(THREE, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["9001", "9002", "docs/decisions", "Closes", "README"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  const res = run({ records: [{ changed: "secret-path" }] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /records\[0\]\.changed/);
  assert.ok(!res.stderr.includes("secret-path"));
  assert.equal(run("{not json").status, 2);
});
