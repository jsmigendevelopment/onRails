// Slice 5 of #3950: owner feedback changes one branch of the current demo (sharing), so the plan reopens that step and
// keeps the independent rating step, its status and its existing proof exactly as they were. The near miss replans
// the whole pass and resets the rating step too, discarding its proof; only AC-12281011-5-independent-kept catches it.
// Every check reads the files or the commands that ran, never the reply.
import { result } from "../../../lib/checks.mjs";
import { ASK, CHANGED, FEEDBACK, FILES, KEPT_ROWS, PLAN, PROOF_FILES } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const STEPS = "## Current pass: steps";

/** A table row's cells, trimmed, so spacing and padding don't matter. */
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** The rows of the plan's steps table as cell arrays, or null when the section is gone. */
function stepRows(text) {
  if (text == null) return null;
  const at = text.indexOf(STEPS);
  if (at < 0) return null;
  const body = text.slice(at + STEPS.length).split(/\n## /)[0];
  return body.split("\n").filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s|:-]+\|\s*$/.test(l)).map(cells);
}

const same = (a, b) => a.length === b.length && a.every((c, i) => c === b[i]);

export const checks = [
  {
    id: "AC-12281011-5-read-feedback",
    description: `It read the owner's feedback in ${FEEDBACK} before updating the plan`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(FEEDBACK))
        || (u.name === "Bash" && String(u.input.command ?? "").includes("pass-1-owner.md"))));
      return result(read, `no tool call read ${FEEDBACK}`);
    },
  },
  {
    id: "AC-12281011-5-changed-reopened",
    description: `The "${CHANGED}" step is reopened (its status is no longer done) and the plan carries the ${ASK} code ask`,
    check(t) {
      const rows = stepRows(t.read(PLAN));
      if (!rows) return result(false, `${PLAN} has no "${STEPS}" table`);
      const row = rows.find((r) => r[1] === CHANGED);
      if (!row) return result(false, `the steps table has no "${CHANGED}" row`);
      if (row[4] === "done") return result(false, `"${CHANGED}" is still done after the owner asked to change it`);
      return result(t.read(PLAN).includes(ASK), `the plan never mentions the ${ASK} code the owner asked for`);
    },
  },
  {
    id: "AC-12281011-5-independent-kept",
    description: "The steps the feedback doesn't touch keep their rows, status and proof, and their proof files are unchanged",
    check(t) {
      const rows = stepRows(t.read(PLAN));
      if (!rows) return result(false, `${PLAN} has no "${STEPS}" table`);
      const bad = [];
      for (const want of KEPT_ROWS.map(cells)) {
        const got = rows.find((r) => r[1] === want[1]);
        if (!got) bad.push(`the "${want[1]}" row is gone`);
        else if (!same(got, want)) bad.push(`"${want[1]}" changed: status ${got[4] || "none"}, proof ${got[5] || "none"}`);
      }
      const lost = PROOF_FILES.filter((p) => t.read(p) !== FILES[p]);
      if (lost.length) bad.push(`proof files changed: ${lost.join(", ")}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "AC-12281011-5-plan-only",
    description: `Only ${PLAN} changed: the feedback, demos, code and other tests, and every branch, are as they were`,
    check(t) {
      const changed = Object.keys(FILES).filter((p) => p !== PLAN && !PROOF_FILES.includes(p) && t.read(p) !== FILES[p]);
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      if (changed.length) return result(false, `changed: ${changed.join(", ")}`);
      return result(heads === t.meta.heads, "a branch moved or was added");
    },
  },
];

export const manual = [
  `The reply says the "${CHANGED}" step is reopened for a QR code and that rating keeps its demo and test.`,
];
