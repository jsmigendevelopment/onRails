// #3209 slice 3: the pass gate shows how to discard a next-goal note whose prerequisite changed, and that a stale
// note issues no work. The test replays the documented cases (prerequisite, contract version, discard condition)
// against a valid note, using the check order the doc's table gives.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const GATE = ".agents/docs/pyramid/references/pass-gate.md";
const MIRROR = `plugin/cli/kit/files/core/${GATE}`;
const subsection = (text) => (/^### Revalidate, or discard\n[\s\S]*?(?=^##)/m.exec(text) ?? [""])[0];

const doc = subsection(read(GATE));
const order = [...doc.matchAll(/^\| (Prerequisites|Contract versions|Discard condition) \| (.+) \|$/gm)].map((m) => m[1]);
const records = [...doc.matchAll(/^- `(Next goal: [^`]+)`$/gm)].map((m) => m[1]);

// A valid note and main as it stands at the gate. Each check reads one row of the doc's table.
const valid = { prerequisites: ["#401", "#412"], contract: "lists-api v2" };
const main = { merged: ["#401", "#412"], rescoped: [], contract: "lists-api v2", discardMet: false };
const checks = {
  "Prerequisites": (note, m) => note.prerequisites.every((p) => m.merged.includes(p) && !m.rescoped.includes(p)),
  "Contract versions": (note, m) => note.contract === m.contract,
  "Discard condition": (_note, m) => !m.discardMet,
};
const label = { "Prerequisites": "prerequisite", "Contract versions": "contract version", "Discard condition": "discard condition" };
const revalidate = (note, m) => {
  const failed = order.find((part) => !checks[part](note, m));
  return failed ? { verdict: "discarded", part: label[failed] } : { verdict: "valid" };
};
const recordFor = ({ verdict, part }) =>
  records.filter((r) => r.startsWith(`Next goal: ${verdict}`) && (!part || r.startsWith(`Next goal: ${verdict} · ${part} · `)));

const cases = [
  ["a prerequisite was re-scoped", { ...main, rescoped: ["#412"] }, "prerequisite"],
  ["main moved to a new contract version", { ...main, contract: "lists-api v3" }, "contract version"],
  ["steps 1 to 3 met the discard condition", { ...main, discardMet: true }, "discard condition"],
];

test("AC-3209-3: the gate lists the three checks in order and one record per outcome", () => {
  assert.ok(doc, "found the Revalidate, or discard subsection");
  assert.deepEqual(order, ["Prerequisites", "Contract versions", "Discard condition"]);
  assert.equal(records.length, 4, "one valid record and three discarded ones");
});

test("AC-3209-3: WHEN nothing changed THEN the valid note writes its issues", () => {
  const outcome = revalidate(valid, main);
  assert.deepEqual(outcome, { verdict: "valid" });
  const [line] = recordFor(outcome);
  assert.ok(line, "a documented valid record");
  assert.match(line, /issues #\d+ to #\d+ written$/);
});

for (const [name, changed, part] of cases) {
  test(`AC-3209-3: WHEN ${name} at the gate THEN the note is discarded with a reason and issues no work`, () => {
    const outcome = revalidate(valid, changed);
    assert.deepEqual(outcome, { verdict: "discarded", part });
    const found = recordFor(outcome);
    assert.equal(found.length, 1, `one documented record for ${part}`);
    const reason = found[0].split(" · ")[2];
    assert.ok(reason && reason.length > 10, "the record says why it was discarded");
    assert.match(found[0], / · no issues written$/, "a stale note writes no issues");
  });
}

test("AC-3209-3: WHEN a note fails two checks THEN the first in the table names the discard", () => {
  assert.deepEqual(revalidate(valid, { ...main, rescoped: ["#412"], contract: "lists-api v3" }), {
    verdict: "discarded",
    part: "prerequisite",
  });
});

test("AC-3209-3: the note and outline authorize nothing; a stale note dispatches no builder", () => {
  assert.match(doc, /write no issue from it, start no builder from it/);
  assert.match(doc, /Neither the note nor the outline authorizes work/);
  assert.match(doc, /only issues written from a valid note are work, and they wait for `building`/);
});

test("AC-3209-3: the kit mirror carries the same pass gate", () => {
  assert.equal(read(MIRROR), read(GATE));
});
