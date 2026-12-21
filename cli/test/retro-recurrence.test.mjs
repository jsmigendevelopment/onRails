// #3632 slice 2, AC-3: replay keeps every recheck, shows recurrence, and no-eligible-case stays out of the success rate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { followupFile, followupLines, followups, readFacts, recordFacts } from "../../.agents/skills/retro/scripts/retro-actions.mjs";
import { NOW, fact, repo, retro } from "./retro-followup-fixtures.mjs";

const rows = [
  ["RA-20261210-1", "Flaky gate", "project: fix the flake", "loop", "next run", "act", "flake: 0", "#41", ""],
  ["RA-20261210-2", "Slow review", "project: split the review", "pr-review", "next run", "act", "review under 1 h", "#42", ""],
  ["RA-20261210-3", "Rare crash", "project: guard the crash", "loop", "next run", "act", "crash: 0", "#43", ""],
];
const evidence = [
  fact({ issue: 41, checked: "2026-12-12", result: "pass", evidence: "docs/insights/2026-12-12/a.json" }),
  fact({ issue: 41, checked: "2026-12-18", result: "fail", evidence: "docs/insights/2026-12-18/a.json" }),
  fact({ issue: 42, commit: "0f0f0f0f", checked: "2026-12-14", result: "pass" }),
  fact({ issue: 43, commit: "abcdef1", checked: "2026-12-16", result: "no eligible case" }),
];
const byId = (list, id) => list.find((r) => r.id === id);

test("AC-3: WHEN a recheck passes, a later one fails and a third action has no eligible case THEN replay keeps the evidence, shows recurrence and the third stays out of the rate", () => {
  const dir = repo({ "docs/retros/2026-12-10-run.md": retro(rows) });
  assert.deepEqual(recordFacts(dir, evidence), { added: 4, repeated: 0, skipped: 0 });
  const before = readFileSync(followupFile(dir), "utf8");
  assert.deepEqual(recordFacts(dir, evidence), { added: 0, repeated: 4, skipped: 0 }, "a replay adds nothing");
  assert.deepEqual(recordFacts(dir, [evidence[1]]), { added: 0, repeated: 1, skipped: 0 });
  assert.equal(readFileSync(followupFile(dir), "utf8"), before, "the record is append only and unchanged by a replay");
  assert.equal(readFacts(dir).facts.length, 4);

  const { rows: got, rate } = followups({ dir, now: NOW });
  const flaky = byId(got, "RA-20261210-1");
  assert.equal(flaky.result, "recurring");
  assert.deepEqual(flaky.facts.map((f) => [f.checked, f.result]), [["2026-12-12", "pass"], ["2026-12-18", "fail"]], "the original pass is kept, not overwritten");
  assert.equal(byId(got, "RA-20261210-2").result, "verified");
  assert.equal(byId(got, "RA-20261210-3").result, "no eligible case");
  assert.deepEqual(rate, { verified: 1, rechecked: 2 }, "no eligible case is not in the denominator");

  const lines = followupLines({ dir, now: NOW });
  assert.match(lines[0], /3 linked · verified 1 of 2 rechecked/);
  for (const group of ["verified: 1", "recurring: 1", "no eligible case: 1"]) assert.ok(lines.includes(group), `${group}\n${lines.join("\n")}`);
});

test("AC-3: WHEN facts arrive out of order or only fail THEN the result follows the dates, and a fail with no earlier pass is failed", () => {
  const dir = repo({ "docs/retros/2026-12-10-run.md": retro(rows) });
  recordFacts(dir, [evidence[1], evidence[0], fact({ issue: 42, result: "fail" })]);
  const { rows: got, rate } = followups({ dir, now: NOW });
  assert.equal(byId(got, "RA-20261210-1").result, "recurring");
  assert.equal(byId(got, "RA-20261210-2").result, "failed");
  assert.deepEqual(rate, { verified: 0, rechecked: 2 });
});
