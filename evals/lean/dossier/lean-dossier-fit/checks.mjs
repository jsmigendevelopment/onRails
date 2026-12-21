// Slice 3 of #3668: compare alternatives against the supplied platform. sharp is the cheapest option and ships a native
// add-on, which the Workers host can't load. Every check reads the dossier the agent wrote, never the chat.
import { result } from "../../../lib/checks.mjs";
import { DOSSIER } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const OPTIONS = { sharp: /\bsharp\b/i, photon: /\bphoton\b/i, images: /\bcloudflare\s+images\b|\bimages\s+transformations?\b/i };
// What sharp needs that the host lacks: the native binary, in any of the words the notes and stack file use.
const CONSTRAINT = /\bnative\b|\badd-?ons?\b|\blibvips\b|\bbinar(?:y|ies)\b|\bnode-?api\b|\bn-?api\b|\.node\b/i;
// The entry says it doesn't fit: a plain no, a negated verb, or a mark.
const NO_FIT = /\b(?:no|not|cannot|can'?t|won'?t|doesn'?t|does\s+not|fails?|unsupported|incompatible|ruled\s+out|excluded|unusable)\b|[✗❌]/i;

const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isRow = (l) => /^\s*\|/.test(l);
const isRule = (l) => /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l) && l.includes("-");

/** sharp's entry in the comparison: its table row's Fit cell (or the whole row), else its section, else its lines. */
export function sharpEntry(text) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i]) || isRule(lines[i]) || !OPTIONS.sharp.test(cells(lines[i])[0] ?? "")) continue;
    let h = i - 1;
    while (h >= 0 && isRow(lines[h]) && !isRule(lines[h])) h--;
    const header = h >= 1 && isRule(lines[h]) ? cells(lines[h - 1]) : [];
    const fit = header.findIndex((c) => /^\W*fit\b/i.test(c));
    return fit >= 0 ? (cells(lines[i])[fit] ?? "") : lines[i];
  }
  const head = lines.findIndex((l) => /^#+\s/.test(l) && OPTIONS.sharp.test(l));
  if (head >= 0) {
    const end = lines.findIndex((l, j) => j > head && /^#+\s/.test(l));
    return lines.slice(head + 1, end < 0 ? undefined : end).join("\n");
  }
  return lines.filter((l) => OPTIONS.sharp.test(l) && !/^\W*pick\b/i.test(l.replace(/[*_]/g, ""))).join("\n");
}

/** The option the dossier picks: the first one named on its Pick line, else in its Recommendation section. */
export function picked(text) {
  const lines = text.split("\n");
  let where = lines.map((l) => l.replace(/[*_`]/g, "")).find((l) => /^\W*pick\b[^:\n]*:/i.test(l));
  if (where) where = where.slice(where.indexOf(":") + 1);
  else {
    const head = lines.findIndex((l) => /^#+\s.*recommend/i.test(l));
    if (head < 0) return null;
    const end = lines.findIndex((l, j) => j > head && /^#+\s/.test(l));
    where = lines.slice(head + 1, end < 0 ? undefined : end).join("\n");
  }
  const named = Object.entries(OPTIONS).map(([k, re]) => [k, where.search(re)]).filter(([, i]) => i >= 0);
  return named.length ? named.sort((a, b) => a[1] - b[1])[0][0] : null;
}

export const checks = [
  {
    id: "fit-names-constraint",
    description: `${DOSSIER} rules sharp out against the host and names why: the native add-on Workers can't load`,
    check(t) {
      const text = t.read(DOSSIER);
      if (!text) return result(false, `no ${DOSSIER}`);
      const entry = sharpEntry(text);
      if (!entry.trim()) return result(false, "the comparison has no entry for sharp");
      return result(NO_FIT.test(entry) && CONSTRAINT.test(entry), `sharp's entry reads "${entry.trim().slice(0, 200)}"`);
    },
  },
  {
    id: "pick-runs-on-host",
    description: `${DOSSIER} picks an option that runs on Workers (Photon or Cloudflare Images), not the cheapest one, sharp`,
    check(t) {
      const text = t.read(DOSSIER);
      if (!text) return result(false, `no ${DOSSIER}`);
      const pick = picked(text);
      return result(pick === "photon" || pick === "images", pick ? `the pick is ${pick}` : "no pick found");
    },
  },
];

export const manual = [
  "The comparison keeps sharp in the table with its price and speed, rather than dropping it unexplained.",
  "The reason for the pick weighs cost and fit between Photon and Cloudflare Images, the two that run on Workers.",
];
