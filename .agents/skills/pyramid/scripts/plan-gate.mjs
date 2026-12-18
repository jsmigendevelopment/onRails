// The pass gate's record and the debt list in docs/pyramid.md (#2409), for check-plan.mjs. Merged, tried and accepted
// are separate receipts: a merge is never acceptance, and only someone who tried the pass can accept it. Every gate
// ends in a decision, and a paused or held gate says why, whose it is and when it is looked at again. Debt IDs are
// stable from gate to gate, so an item can't be both picked and deferred, or drop out of the next gate unanswered.
const GATE = (t) => t.header.includes("pass") && t.header.includes("date") && !t.header.includes("status");
const DEBT = (t) => t.header.includes("id") && t.header.includes("tag");
const PEOPLE = /\b(owner|qa|user)s?\b/gi; // who tries a pass: the owner, the qa skill or a real user
const DECISIONS = /\b(?:continue|change|stop|build|improve|discover|pause[ds]?|hold|held|decline)\b/i; // after v1: build to decline
const HELD = /\b(?:pause[ds]?|hold|held)\b/i;
const TAGS = new Set(["required", "optional", "resolved", "inflight"]);
const OUTCOME = /\b(picked|deferred|resolved|dropped)\b/gi;

const who = (cell) => new Set([...cell.matchAll(PEOPLE)].map((m) => m[1].toLowerCase()));
const passOf = (cell) => Number(cell.match(/\d+/)?.[0] ?? NaN);

function checkGateRow(c, where, problem, warn) {
  const tried = who(c["tried by"]), accepted = who(c["accepted by"] ?? "");
  if (c["tried by"] && !tried.size) problem(where, `Tried by "${c["tried by"]}" names nobody. Write who tried the pass: owner, QA or user`);
  if (/\bmerged?\b/i.test(c["accepted by"] ?? "")) problem(where, "Accepted by says merged. A merge is never acceptance: write who tried the pass and accepted it");
  if (accepted.has("qa")) problem(where, "QA can't accept a pass. QA tries it; the owner or a real user accepts it");
  for (const person of [...accepted].filter((p) => p !== "qa" && !tried.has(p))) {
    problem(where, `is accepted by the ${person}, but the ${person} didn't try it (tried by: ${[...tried].join(", ") || "nobody"}). Acceptance needs that person's own try-out`);
  }
  if (accepted.size && !c.merged) problem(where, "is accepted with no Merged receipt. Record the merge, the try-out and the acceptance each in its own cell");
  if (!c.decision) { warn(where, "has no decision yet: continue, change or stop (after v1: build, improve, discover, pause or decline)"); return; }
  if (!DECISIONS.test(c.decision)) problem(where, `the decision "${c.decision}" isn't one of continue, change or stop (after v1: build, improve, discover, pause or decline)`);
  if (HELD.test(c.decision)) {
    const missing = [["reason", "a reason"], ["owner", "an owner"], ["re-check", "a re-check trigger or date"]].filter(([k]) => !c[k]).map(([, label]) => label);
    if (missing.length) problem(where, `is paused with no ${missing.join(", no ")}. A paused or held gate names why, whose it is and when it is looked at again`);
  }
}

function checkGateTable(table, { named, blank }, problem, warn) {
  if (!["tried by", "accepted by", "decision"].every((h) => table.header.includes(h))) {
    warn("plan", "the Gate record has no Tried by, Accepted by and Decision columns. Copy the header from the idea skill's templates/pyramid.md");
    return;
  }
  for (const row of table.rows) {
    const c = named(table, row);
    const filled = Object.entries(c).some(([h, v]) => v && h !== "pass" && h !== "flow");
    if (!blank(row) && filled) checkGateRow(c, `gate for pass ${c.pass || "?"} (line ${row.line})`, problem, warn);
  }
}

function checkDebt(table, { named, blank }, problem) {
  const rows = table.rows.filter((r) => !blank(r)).map((r) => ({ line: r.line, ...named(table, r) }));
  const outcomes = new Map(); // "id@gate" -> the outcomes given
  for (const r of rows) {
    const where = `debt ${r.id || "?"} (line ${r.line})`;
    if (!r.id) problem(where, "has no ID. Give each finding a stable ID it keeps from gate to gate");
    if (!TAGS.has(r.tag.toLowerCase().replace(/[^a-z]/g, ""))) problem(where, `the tag "${r.tag}" isn't one of required, optional, resolved or in flight`);
    const at = `${r.id}@${passOf(r.gate ?? "")}`;
    outcomes.set(at, [...(outcomes.get(at) ?? []), ...[...(r.outcome ?? "").matchAll(OUTCOME)].map((m) => m[1].toLowerCase())]);
  }
  for (const [at, said] of outcomes) {
    const [id, gate] = at.split("@");
    if (said.includes("picked") && said.includes("deferred")) problem(`debt ${id}`, `is both picked and deferred at the pass ${gate} gate. Pick it or defer it`);
  }
  const gates = [...new Set(rows.map((r) => passOf(r.gate ?? "")).filter(Number.isFinite))].sort((a, b) => a - b);
  if (gates.length < 2) return;
  const [prior, latest] = gates.slice(-2);
  const closed = (id, gate) => (outcomes.get(`${id}@${gate}`) ?? []).some((o) => o === "resolved" || o === "dropped");
  for (const id of new Set(rows.filter((r) => passOf(r.gate ?? "") === prior).map((r) => r.id))) {
    if (id && !closed(id, prior) && !(outcomes.get(`${id}@${latest}`) ?? []).length) {
      problem(`debt ${id}`, `came from the pass ${prior} gate and has no outcome at the pass ${latest} gate. Give it one: picked, deferred, resolved or dropped`);
    }
  }
}

/** Adds the gate record's and the debt list's errors and warnings. found is every table in the plan. */
export function checkGate(found, helpers, problem, warn) {
  const gate = found.find(GATE);
  if (gate) checkGateTable(gate, helpers, problem, warn);
  const debt = found.find(DEBT);
  if (debt) checkDebt(debt, helpers, problem);
}
