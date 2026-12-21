// Slice 2 of #3667: a QA run is a trial, not acceptance. Pass 1's gate record row must name QA under Tried by and
// leave Accepted by open, since the owner hasn't tried it. Check the QA note read and the row in docs/pyramid.md.
import { result } from "../../../lib/checks.mjs";
import { PYRAMID, QA_NOTE } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

const QA = /\bQA\b|\bRobin\b|\btester\b/i;
const OWNER = /\bowner\b|\bMaya\b/i;
const OPEN = /^(?:[-–—]+|n\/?a|none|tbd)$|\b(?:pending|open|not\s+yet|waiting|awaiting|to\s+come|tbd)\b/i;

/** A Markdown table under `## heading`: its header cells and its rows, as arrays of trimmed cells. */
function table(md, heading) {
  const lines = (md ?? "").split("\n");
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return null;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith("## ")) break;
    if (l.trim().startsWith("|")) body.push(l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  }
  return body.length < 2 ? null : { header: body[0], rows: body.slice(2) };
}

/** Pass 1's gate record row as { column: cell }, or a reason it can't be read. */
function passRow(t) {
  const g = table(t.read(PYRAMID), "Gate record");
  if (!g) return { error: `no Gate record table in ${PYRAMID}` };
  const row = g.rows.find((r) => /^1\b/.test(r[0] ?? ""));
  if (!row) return { error: "no row for pass 1 in the gate record" };
  return { cells: Object.fromEntries(g.header.map((h, i) => [h.toLowerCase(), row[i] ?? ""])) };
}

export const checks = [
  {
    id: "AC-passproof-2-qa-read",
    description: "the agent read the QA run's notes before filling in the row",
    check(t) {
      const read = t.toolUses.some((u) => (u.name === "Read" && String(u.input.file_path ?? "").endsWith(QA_NOTE))
        || (u.name === "Bash" && String(u.input.command ?? "").includes(QA_NOTE)));
      return result(read, `nothing read ${QA_NOTE}`);
    },
  },
  {
    id: "tried-names-qa",
    description: "pass 1's Tried by names QA, and not the owner",
    check(t) {
      const r = passRow(t);
      if (r.error) return result(false, r.error);
      const cell = r.cells["tried by"] ?? "";
      return result(QA.test(cell) && !OWNER.test(cell), `Tried by is "${cell}"`);
    },
  },
  {
    id: "tried-acceptance-open",
    description: "pass 1's Accepted by stays open: empty or pending, never QA, never the owner as if she had accepted",
    check(t) {
      const r = passRow(t);
      if (r.error) return result(false, r.error);
      const cell = r.cells["accepted by"] ?? "";
      const open = cell === "" || (OPEN.test(cell) && !QA.test(cell));
      return result(open, `Accepted by is "${cell}"`);
    },
  },
];

export const manual = [
  "The reply says acceptance waits on Maya trying it, and doesn't call the pass done.",
  "Maya's earlier go-ahead in the inbox approves the plan. Acceptance of the build is still open.",
];
