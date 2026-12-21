// #3632 slice 2, AC-1: a closed issue alone never makes a retro action's fix "worked".
import { test } from "node:test";
import assert from "node:assert/strict";
import { followupLines, followups, recordFacts } from "../../.agents/skills/retro/scripts/retro-actions.mjs";
import { NOW, fact, repo, retro } from "./retro-followup-fixtures.mjs";

const rows = [["RA-20261210-1", "Flaky gate", "project: fix the flake", "loop", "next run", "act", "flake: 0", "#42", ""]];

test("AC-1: WHEN a carried action links to a closed issue without a fixing revision or recheck THEN it stays unverified and shows in the unknown follow-up group", () => {
  const dir = repo({ "docs/retros/2026-12-10-run.md": retro(rows) });
  const issues = [{ number: 42, state: "CLOSED" }];
  const { rows: got, rate } = followups({ dir, now: NOW, issues });
  assert.equal(got.length, 1);
  assert.equal(got[0].result, "unknown", "issue closure is not a verified fix");
  assert.deepEqual(rate, { verified: 0, rechecked: 0 });
  const lines = followupLines({ dir, now: NOW, issues });
  assert.match(lines[0], /1 linked · none rechecked yet, so no success rate/);
  assert.ok(lines.some((l) => /^unknown: 1 \(no fixing revision or recheck yet; issue closed is not verified\)/.test(l)), lines.join("\n"));
  assert.ok(lines.some((l) => /^ {2}RA-20261210-1 #42 · owner loop · issue closed \[/.test(l)), lines.join("\n"));
  assert.ok(!lines.some((l) => /^verified/.test(l)));
});

test("AC-1: WHEN a fact has no fixing commit THEN it is not kept, and the action stays unverified", () => {
  const dir = repo({ "docs/retros/2026-12-10-run.md": retro(rows) });
  assert.deepEqual(recordFacts(dir, [fact({ commit: "" }), fact({ commit: "closed" })]), { added: 0, repeated: 0, skipped: 2 });
  assert.equal(followups({ dir, now: NOW, issues: [{ number: 42, state: "CLOSED" }] }).rows[0].result, "unknown");
});

test("AC-1: WHEN the fixing commit and a passing recheck are recorded THEN the same action reads verified", () => {
  const dir = repo({ "docs/retros/2026-12-10-run.md": retro(rows) });
  assert.equal(recordFacts(dir, [fact({ id: "RA-20261210-1" })]).added, 1);
  const lines = followupLines({ dir, now: NOW, issues: [{ number: 42, state: "CLOSED" }] });
  assert.match(lines[0], /verified 1 of 1 rechecked/);
  assert.ok(lines.some((l) => /RA-20261210-1 #42 .* fix a1b2c3d4e5f6 · checked 2026-12-15 \(1 recheck\) · evidence docs\/insights/.test(l)), lines.join("\n"));
});
