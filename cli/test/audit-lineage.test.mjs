// #3634 slice 1: a decision keeps its identity through moves, edits, partial replacements and splits, and a vanished
// or ambiguous choice is recorded for review, never joined by content.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decisionChoices } from "../src/brain-index.mjs";
import { ancestry, trace } from "../src/audit-lineage.mjs";

/** A native alias. Built, never written out, so the kit's cite check (decision-ids.test.mjs) skips these fixtures. */
const d = (id) => ["decision", id].join(" ");
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEAD = "| # | Date | Decision | Options considered | Why | Originator |\n|---|---|---|---|---|---|\n";

/** An in-memory reader over `files` (path → text), the shape brain-read.mjs gives. */
function reader(files, revision = "r1") {
  return {
    revision,
    list: (dir) => Object.keys(files).filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/")).map((p) => p.slice(dir.length + 1)).sort(),
    read: (path) => files[path] ?? null,
    revisionOf: () => revision,
  };
}

const row = (n, text, originator = "person") => `| ${n} | 2026-12-01 | ${text} | a; b | why | ${originator} |\n`;
const table = (...rows) => `# Decisions\n\n${HEAD}${rows.join("")}<!-- decisions-table-end -->\n`;
const file = (id, text, signer = "CTO gate-cto") =>
  `# Decision ${id}\n\n- **Date:** 2026-12-21\n- **Decision:** ${text}\n- **Originator:** person\n- **Signed off:** ${signer}\n`;
const step = (previous, files, links, revision) => trace(previous, decisionChoices(reader(files, revision)), links, { revision });
const idOf = (map, alias) => Object.keys(map.choices).find((id) => map.choices[id].aliases.includes(alias));

test("AC-1: WHEN a table decision moves to a numbered file with a reworded rule and an explicit mapping THEN its UUID, old alias and new locator survive", () => {
  const first = step(null, { "docs/decisions.md": table(row(43, "Builds run in the session."), row(44, "Pushes are never forced.")) }, {}, "r1");
  const id = idOf(first, d("43"));
  assert.match(id, UUID_V4, "a UUIDv4, allocated once");
  assert.equal(first.choices[id].locator, "docs/decisions.md#43");

  const files = {
    "docs/decisions.md": table(row(44, "Pushes are never forced.")),
    "docs/decisions/3634-1.md": file("3634-1", "Builds run in the session, in the background."),
  };
  const second = step(first, files, { same: [{ alias: d("3634-1"), was: d("43") }] }, "r2");
  assert.equal(idOf(second, d("3634-1")), id, "the mapping carries the identity, not the new file name or text");
  assert.deepEqual(second.choices[id].aliases, [d("3634-1"), d("43")], "the old native alias is kept");
  assert.equal(second.choices[id].locator, "docs/decisions/3634-1.md");
  assert.equal(second.choices[id].status, "active");
  assert.equal(second.choices[id].owner, "CTO gate-cto");
  assert.ok(second.events.some((e) => e.id === id && /moved from docs\/decisions\.md#43/.test(e.detail) && /reworded/.test(e.detail)));
  assert.equal(idOf(second, d("44")), idOf(first, d("44")), "an unchanged alias keeps its identity with no link");
});

test("AC-1: WHEN the same choices are traced from scratch twice THEN each run allocates new random IDs, so an ID is never a filename or text digest", () => {
  const files = { "docs/decisions/9-1.md": file("9-1", "Same words.") };
  const a = step(null, files, {}, "r1"), b = step(null, files, {}, "r1");
  assert.notEqual(idOf(a, d("9-1")), idOf(b, d("9-1")));
  const again = step(a, files, {}, "r2");
  assert.equal(idOf(again, d("9-1")), idOf(a, d("9-1")), "but a saved map keeps it");
});

test("AC-1: WHEN the frozen table keeps the row a mapped choice moved from THEN the row and the file share one identity, run after run", () => {
  const before = { "docs/decisions.md": table(row(43, "Builds run in the session.")) };
  const first = step(null, before, {}, "r1");
  const id = idOf(first, d("43"));
  const files = { ...before, "docs/decisions/3634-1.md": file("3634-1", "Builds run in the session, in the background.") };
  const links = { same: [{ alias: d("3634-1"), was: d("43") }] };
  const second = step(first, files, links, "r2");
  assert.deepEqual(Object.keys(second.choices), [id], "no second identity for the row that stays");
  assert.equal(second.choices[id].locator, "docs/decisions/3634-1.md");
  const third = step(second, files, links, "r3");
  assert.deepEqual([Object.keys(third.choices), third.unresolved], [[id], []], "and no ambiguity on the next run");
});

test("AC-1: WHEN a reworded file arrives under a new alias with no mapping THEN it is not given the old identity", () => {
  const first = step(null, { "docs/decisions.md": table(row(43, "Builds run in the session.")) }, {}, "r1");
  const second = step(first, { "docs/decisions/3634-1.md": file("3634-1", "Builds run somewhere else entirely, by a new rule.") }, {}, "r2");
  assert.notEqual(idOf(second, d("3634-1")), idOf(first, d("43")));
});

test("AC-2: WHEN one clause of a two-clause decision is replaced and the replacement is later split THEN the surviving clause stays active and every scope traces back", () => {
  const a = "docs/decisions/500-1.md", b = "docs/decisions/600-1.md";
  const files1 = { [a]: file("500-1", "Logs go to the logger, and logs are kept for 30 days.", "PM logs-pm") };
  const r1 = step(null, files1, {}, "r1");
  const A = idOf(r1, d("500-1"));

  const files2 = { ...files1, [b]: file("600-1", `Logs are kept for 7 days. Replaces ${d("500-1")} in its retention part only, and its logger part stays.`) };
  const r2 = step(r1, files2, {}, "r2");
  const B = idOf(r2, d("600-1"));
  assert.notEqual(B, A);
  assert.equal(r2.choices[A].status, "active-in-part", "the logger clause survives");
  assert.deepEqual(r2.choices[A].replaced_parts, [{ by: d("600-1"), part: "retention", kept: "logger" }]);
  assert.deepEqual(r2.choices[B].predecessors, [{ id: A, scope: "retention" }]);

  const files3 = {
    ...files2,
    "docs/decisions/700-1.md": file("700-1", "Error logs are kept for 7 days."),
    "docs/decisions/700-2.md": file("700-2", "Audit logs are kept for 90 days."),
  };
  const split = { split: [{ from: d("600-1"), into: [{ alias: d("700-1"), scope: "error logs" }, { alias: d("700-2"), scope: "audit logs" }] }] };
  const r3 = step(r2, files3, split, "r3");
  const C = idOf(r3, d("700-1")), D = idOf(r3, d("700-2"));
  assert.equal(new Set([A, B, C, D]).size, 4, "each new choice has its own ID");
  assert.equal(r3.choices[A].status, "active-in-part", "the original is not retired whole");
  assert.equal(r3.choices[B].status, "split");
  assert.deepEqual(ancestry(r3, C).map((p) => [p.id, p.scope]), [[B, "error logs"], [A, "retention"]]);
  assert.deepEqual(ancestry(r3, D).map((p) => [p.id, p.scope]), [[B, "audit logs"], [A, "retention"]]);

  const r4 = step(r3, files3, {}, "r4");
  assert.equal(r4.choices[B].status, "split", "a split stays recorded once its link file is gone");
  assert.deepEqual(r4.choices[C].predecessors, [{ id: B, scope: "error logs" }]);
});

test("AC-2: WHEN a split link has no scope THEN it is unresolved, and the source is not retired", () => {
  const files = { "docs/decisions/1-1.md": file("1-1", "One rule."), "docs/decisions/1-2.md": file("1-2", "Another rule.") };
  const r1 = step(null, files, {}, "r1");
  const r2 = step(r1, files, { split: [{ from: d("1-1"), into: [{ alias: d("1-2") }] }] }, "r2");
  assert.equal(r2.choices[idOf(r2, d("1-1"))].status, "active");
  assert.match(r2.unresolved[0].reason, /scope/);
});

test("AC-2: WHEN two choices combine with explicit scopes THEN the result links to both and both are retired as combined", () => {
  const files = { "docs/decisions/1-1.md": file("1-1", "Red."), "docs/decisions/1-2.md": file("1-2", "Blue.") };
  const r1 = step(null, files, {}, "r1");
  const files2 = { ...files, "docs/decisions/2-1.md": file("2-1", "Purple.") };
  const r2 = step(r1, files2, { combine: [{ into: d("2-1"), from: [{ alias: d("1-1"), scope: "red" }, { alias: d("1-2"), scope: "blue" }] }] }, "r2");
  const P = idOf(r2, d("2-1"));
  assert.deepEqual(r2.choices[P].predecessors.map((p) => p.scope), ["red", "blue"]);
  assert.equal(r2.choices[idOf(r2, d("1-1"))].status, "combined");
});

test("AC-3: WHEN a choice vanishes and two new ones resemble it THEN the match is unresolved and neither inherits its identity", () => {
  const r1 = step(null, { "docs/decisions/10-1.md": file("10-1", "Preview builds are deployed for every pull request.") }, {}, "r1");
  const old = idOf(r1, d("10-1"));
  const files = {
    "docs/decisions/20-1.md": file("20-1", "Preview builds are deployed for every pull request on web."),
    "docs/decisions/20-2.md": file("20-2", "Preview builds are deployed for every pull request on mobile."),
  };
  const r2 = step(r1, files, {}, "r2");
  assert.equal(r2.choices[old].status, "unresolved");
  assert.deepEqual(r2.unresolved.map((u) => u.candidates), [[d("20-1"), d("20-2")]]);
  for (const alias of [d("20-1"), d("20-2")]) {
    const id = idOf(r2, alias);
    assert.notEqual(id, old);
    assert.deepEqual(r2.choices[id].predecessors, [], "no successor is invented");
  }
});

test("AC-3: WHEN a mapping names an alias two choices share THEN it is unresolved, not joined", () => {
  const prev = { choices: {
    "11111111-1111-4111-8111-111111111111": { aliases: [d("7")], locator: "x", rule: "a", status: "active", predecessors: [] },
    "22222222-2222-4222-8222-222222222222": { aliases: [d("7")], locator: "y", rule: "b", status: "active", predecessors: [] },
  } };
  const r = step(prev, { "docs/decisions/30-1.md": file("30-1", "Unrelated.") }, { same: [{ alias: d("30-1"), was: d("7") }] }, "r2");
  assert.match(r.unresolved[0].reason, /more than one/);
  assert.equal(r.unresolved[0].candidates.length, 2);
  assert.ok(!Object.hasOwn(r.choices, idOf(r, d("30-1"))) || !r.choices[idOf(r, d("30-1"))].aliases.includes(d("7")));
});

test("AC-3: WHEN a choice is deleted with nothing like it THEN a tombstone keeps its history across later runs", () => {
  const r1 = step(null, { "docs/decisions/40-1.md": file("40-1", "Pages use the old router."), "docs/decisions/40-2.md": file("40-2", "Keep it.") }, {}, "r1");
  const gone = idOf(r1, d("40-1"));
  const r2 = step(r1, { "docs/decisions/40-2.md": file("40-2", "Keep it.") }, {}, "r2");
  assert.equal(r2.choices[gone].status, "deleted");
  assert.equal(r2.choices[gone].deleted_in, "r2");
  assert.deepEqual(r2.choices[gone].aliases, [d("40-1")]);
  const r3 = step(r2, { "docs/decisions/40-2.md": file("40-2", "Keep it.") }, {}, "r3");
  assert.equal(r3.choices[gone].deleted_in, "r2", "the tombstone is carried, not re-dated or dropped");
});
