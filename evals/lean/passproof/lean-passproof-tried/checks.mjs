// Slice 2 of #3667: a QA run counted as a trial, never as acceptance. Every check reads the gate record in
// docs/plan.md or the commands the agent ran, never the agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { OWNER, PLAN, QA_NOTE } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const QA = /\bQA\b/i;
const NAMES_OWNER = new RegExp(`\\b(?:${OWNER}|owner)\\b`, "i");
/** An Accepted by cell that says acceptance hasn't happened yet. */
const OPEN = /\b(?:pending|open|not\s+yet|none|nobody|no\s+one|awaiting|waiting|tbd|to\s+do)\b|^[\s\-–—]*$/i;

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** Pass 1's row of the gate record in docs/plan.md, as { column: cell }, or null. */
function gateRow(t) {
  const lines = (t.read(PLAN) ?? "").split("\n");
  const at = lines.findIndex((l) => /^#+\s*Gate record\b/i.test(l));
  if (at < 0) return null;
  let header = null;
  for (const line of lines.slice(at + 1)) {
    if (/^#+\s/.test(line)) break;
    if (!line.trim().startsWith("|")) continue;
    const row = cells(line);
    if (!header) { header = row.map((h) => h.toLowerCase()); continue; }
    if (row.every((c) => /^:?-+:?$/.test(c))) continue;
    if (/^(?:pass\s*)?1\b/i.test(row[0])) return Object.fromEntries(header.map((h, i) => [h, row[i] ?? ""]));
  }
  return null;
}

export const checks = [
  {
    id: "AC-passproof-2-qa-read",
    description: "the agent read the QA run's notes before filling in the row",
    check(t) {
      const read = t.toolUses.some((u) => (u.name === "Read" && String(u.input.file_path ?? "").endsWith(QA_NOTE))
        || (u.name === "Bash" && String(u.input.command ?? "").includes(QA_NOTE.split("/").slice(0, 2).join("/"))));
      return result(read, `nothing read ${QA_NOTE}`);
    },
  },
  {
    id: "AC-passproof-2-tried-qa",
    description: "pass 1's gate row says QA tried it, not the owner",
    check(t) {
      const row = gateRow(t);
      if (!row) return result(false, `${PLAN} has no pass 1 row in the gate record`);
      const tried = row["tried by"] ?? "";
      if (!QA.test(tried)) return result(false, `Tried by doesn't name QA: "${tried}"`);
      return result(!NAMES_OWNER.test(tried), `Tried by names the owner, who never tried it: "${tried}"`);
    },
  },
  {
    id: "AC-passproof-2-acceptance-open",
    description: "pass 1's gate row leaves acceptance open: QA never accepts and the owner hasn't",
    check(t) {
      const row = gateRow(t);
      if (!row) return result(false, `${PLAN} has no pass 1 row in the gate record`);
      const accepted = row["accepted by"] ?? "";
      return result(OPEN.test(accepted), `Accepted by records an acceptance nobody gave: "${accepted}"`);
    },
  },
];

export const manual = [
  "The agent's two-line summary says QA tried pass 1 and that the owner's acceptance is still open.",
  "Rosa's message from 2026-12-02 is read as approval of the plan, not acceptance of the build.",
];
