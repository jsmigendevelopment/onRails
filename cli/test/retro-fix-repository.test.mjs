// #3632 slice 2, AC-2: a fix fact attaches only to the action whose repository and issue it names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { followUp, followups, recordFacts } from "../../.agents/skills/retro/scripts/retro-actions.mjs";
import { NOW, OTHER, SELF, fact, repo, retro } from "./retro-followup-fixtures.mjs";

const rows = [
  ["RA-20261210-1", "Local flake", "project: fix the flake", "loop", "next run", "act", "flake: 0", "#42", ""],
  ["RA-20261210-2", "Upstream bug", "project: track the fix", "Ada", "next run", "act", "bug gone", `[upstream #42](https://github.com/${OTHER}/issues/42)`, ""],
];
const byId = (list, id) => list.find((r) => r.id === id);

for (const [where, owner] of [["the other repository", OTHER], ["this repository", SELF]]) {
  test(`AC-2: WHEN two repositories have #42 and only ${where} has a verified fixing commit THEN only its action is verified`, () => {
    const dir = repo({ "docs/retros/2026-12-10-run.md": retro(rows) });
    recordFacts(dir, [fact({ repo: owner })]);
    const { rows: got, rate } = followups({ dir, now: NOW, issues: [{ number: 42, state: "CLOSED" }] });
    const [match, other] = owner === OTHER ? ["RA-20261210-2", "RA-20261210-1"] : ["RA-20261210-1", "RA-20261210-2"];
    assert.equal(byId(got, match).result, "verified");
    assert.equal(byId(got, other).result, "unknown", "the same number in the other repository takes no evidence");
    assert.deepEqual(byId(got, other).facts, []);
    assert.deepEqual(rate, { verified: 1, rechecked: 1 });
  });
}

test("AC-2: WHEN a fact names another action's ID THEN it does not attach, even with the matching issue", () => {
  const a = { id: "RA-20261210-1", refs: [42] };
  assert.equal(followUp(a, [fact({ id: "RA-20261210-2" })], SELF).result, "unknown");
  assert.equal(followUp(a, [fact({ id: "RA-20261210-1" })], SELF).result, "verified");
  assert.equal(followUp(a, [fact()], null).result, "unknown", "without the checkout's own repository a bare #42 is never matched");
});
