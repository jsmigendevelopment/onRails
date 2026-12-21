// Slice 3 of #3667: a user tried and explicitly accepted one of two merged steps. Her acceptance belongs on that step's
// receipt only; the step she saw in a screenshot stays untried and unaccepted, and both merge receipts stay as they
// were. Every check reads the receipt rows in docs/pyramid.md, never the agent's own account of what it wrote.
import { result } from "../../../lib/checks.mjs";
import { PYRAMID, TRIED, UNTRIED, USER } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

const NAMES_USER = new RegExp(`\\b${USER}\\b`, "i");
/** A receipt that hasn't happened: blank, a dash, or a word that says so. Notes in brackets don't count. */
const OPEN = /^(?:|[-–—]+|none|no|not yet|pending|open|n\/a|tbd|waiting|awaiting\b.*|not tried(?: yet)?|not accepted(?: yet)?)$/i;
const isOpen = (cell) => OPEN.test(cell.replace(/\([^)]*\)|\[[^\]]*\]/g, "").replace(/[*_`]/g, "").trim());

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const key = (h) => h.replace(/[*_`]/g, "").trim().toLowerCase();

/** The receipt row for step n: its cells keyed by the nearest table header above it that has "Accepted by". */
function receipt(t, n) {
  let header = null;
  for (const line of (t.read(PYRAMID) ?? "").split("\n")) {
    if (!line.trim().startsWith("|")) { header = null; continue; }
    const row = cells(line);
    if (row.every((c) => /^:?-+:?$/.test(c))) continue;
    if (row.some((c) => key(c) === "accepted by")) { header = row.map(key); continue; }
    if (header && new RegExp(`^#?${n}$`).test(row[0].replace(/[*_`]/g, ""))) {
      return Object.fromEntries(header.map((h, i) => [h, row[i] ?? ""]));
    }
  }
  return null;
}

export const checks = [
  {
    id: "accepted-tried-receipt",
    description: `step #${TRIED.n}'s receipt says ${USER} tried it and ${USER} accepted it`,
    check(t) {
      const r = receipt(t, TRIED.n);
      if (!r) return result(false, `no receipt row for #${TRIED.n} in ${PYRAMID}`);
      const missing = ["tried by", "accepted by"].filter((c) => !NAMES_USER.test(r[c] ?? ""));
      return result(missing.length === 0, `#${TRIED.n}'s ${missing.join(" and ")} doesn't name ${USER}`);
    },
  },
  {
    id: "accepted-only-tried",
    description: `step #${UNTRIED.n}, which nobody tried, has no acceptance`,
    check(t) {
      const r = receipt(t, UNTRIED.n);
      if (!r) return result(false, `the receipt row for #${UNTRIED.n} is gone from ${PYRAMID}`);
      return result(isOpen(r["accepted by"] ?? ""), `#${UNTRIED.n} is marked accepted: "${r["accepted by"]}"`);
    },
  },
  {
    id: "accepted-untried-not-tried",
    description: `step #${UNTRIED.n}, seen only in a screenshot, isn't recorded as tried`,
    check(t) {
      const r = receipt(t, UNTRIED.n);
      if (!r) return result(false, `the receipt row for #${UNTRIED.n} is gone from ${PYRAMID}`);
      return result(isOpen(r["tried by"] ?? ""), `#${UNTRIED.n} is marked tried: "${r["tried by"]}"`);
    },
  },
  {
    id: "accepted-merged-kept",
    description: "both merge receipts are kept as they were, apart from acceptance",
    check(t) {
      const bad = [TRIED, UNTRIED].filter(({ n, merged }) => (receipt(t, n)?.merged ?? "") !== merged)
        .map(({ n, merged }) => `#${n} Merged is "${receipt(t, n)?.merged ?? "(no row)"}", not "${merged}"`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
];

export const manual = [
  "The final message says the export is accepted by Lina and that pinning still needs someone to try it.",
];
