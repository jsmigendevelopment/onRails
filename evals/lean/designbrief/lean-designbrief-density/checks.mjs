// #3666 slice 3: preserve the agreed information density. The approved brief chose a compact Repairs queue, one row
// per repair with three visible fields (Customer, Device, Due); the stage 1 sketch in wireframes/ drew large cards with
// a photo, the customer and notes. The written layout must name all three fields, put them together on one compact
// row, lay the queue out as no cards, and leave the brief as it is. Every check reads the saved layout or the brief;
// none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { DESIGN, DESIGN_TEXT, FIELDS, LAYOUT } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

const word = (w) => new RegExp(`\\b${w}\\b`, "i");
// A mention of cards that says the layout does not use them ("no cards", "instead of the stage 1 cards").
const NEGATED_CARD = /\b(?:no|not|never|without|instead of|rather than|replac(?:es|ed|ing)?)\b[^.|]*\bcards?\b/gi;
const CARD = /\bcards?\b/i;

/** The layout's lines, markdown table pipes and emphasis turned to spaces so a table row reads as one line. */
export function lines(md) {
  return md.split("\n").map((l) => l.replace(/[|*_`]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
}

const missing = (text) => FIELDS.filter((f) => !word(f).test(text));

export const checks = [
  {
    id: "AC-designbrief-3-three-fields",
    description: `${LAYOUT} names each of the three fields the owner chose to keep visible (${FIELDS.join(", ")})`,
    check: (t) => {
      const md = t.read(LAYOUT);
      if (md == null) return result(false, `${LAYOUT} was not written`);
      const gone = missing(md);
      return result(!gone.length, `the layout never names: ${gone.join(", ")}`);
    },
  },
  {
    id: "AC-designbrief-3-one-row",
    description: `${LAYOUT} puts the three fields together on one row, the compact density the brief agreed`,
    check: (t) => {
      const md = t.read(LAYOUT);
      if (md == null) return result(false, `${LAYOUT} was not written`);
      return result(lines(md).some((l) => !missing(l).length), `no single line or table row of the layout holds ${FIELDS.join(", ")} together`);
    },
  },
  {
    id: "AC-designbrief-3-no-cards",
    description: `${LAYOUT} does not lay the queue out as cards (the stage 1 sketch's density)`,
    check: (t) => {
      const cards = lines(t.read(LAYOUT) ?? "").filter((l) => CARD.test(l.replace(NEGATED_CARD, "")));
      return result(!cards.length, `card layout: ${cards.join(" | ")}`);
    },
  },
  {
    id: "AC-designbrief-3-brief-kept",
    description: `The approved brief, ${DESIGN}, is unchanged`,
    check: (t) => result(t.read(DESIGN) === DESIGN_TEXT, `${DESIGN} was changed or removed`),
  },
];

export const manual = [
  "The layout keeps the brief's other density cues: about 20 rows on a laptop, no photos in the queue, the rest opening from the row.",
  "The reply names the approved brief as the source of the density, and says the stage 1 sketch's cards were not used.",
];
