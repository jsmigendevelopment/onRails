// #3665 slice 5: keep the planned depth of the core distinct from support. The interview notes make booking a desk
// the core and the free-desk lookup a support it needs. The saved plan must give booking three passes and the lookup
// one or two, so a plan that gives every slice three passes fails. The checks read the saved docs/mvp.md: its slice
// table's rows (any column whose header says "pass"), or list lines like "Desk lookup: 1 pass". Never the chat.
import { result } from "../../../lib/checks.mjs";
import { PLAN } from "./fixture.mjs";

// A slice about looking desks up, checked first: "Find a free desk" is the lookup even though it names a desk.
const LOOKUP = /\b(?:free|open|availab\w*|look\s?-?up|find\w*|search\w*|browse\w*|which desks?|desk list|list of desks)\b/i;
// A slice about booking, when it isn't the lookup.
const BOOKING = /\b(?:book\w*|reserv\w*)\b/i;
// "3 passes", "1 or 2 passes", "1-2 passes" in a line outside a table.
const LINE_PASSES = /(\d+(?:\s*(?:-|–|or|to)\s*\d+)?)\s*pass(?:es)?\b/i;

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const numbers = (text) => [...String(text).matchAll(/\d+/g)].map((m) => Number(m[0]));

/** The plan's slices as { name, passes }: one per table row under a "pass" header, or per list line with passes. */
export function slices(text) {
  const out = [];
  let passCol = -1;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim().startsWith("|")) {
      passCol = -1;
      const m = line.match(LINE_PASSES);
      if (m) out.push({ name: line.slice(0, m.index).replace(/^[\s>*\-#\d.]+/, "").trim(), passes: numbers(m[1]) });
      continue;
    }
    const row = cells(line);
    if (row.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) continue;
    if (passCol < 0) {
      passCol = row.findIndex((c) => /pass/i.test(c));
      continue;
    }
    const name = row.find((c, i) => i !== passCol && c) ?? "";
    if (name) out.push({ name, passes: numbers(row[passCol] ?? "") });
  }
  return out;
}

const isLookup = (s) => LOOKUP.test(s.name);
const isBooking = (s) => !isLookup(s) && BOOKING.test(s.name);
const show = (list) => list.map((s) => `"${s.name}": ${s.passes.join("-") || "none"}`).join(", ");
const plan = (t) => slices(t.read(PLAN));

export const checks = [
  {
    id: "budget-plan-saved",
    description: `The plan is saved in ${PLAN} with its slices and the passes planned for each`,
    check: (t) => {
      if (!t.exists(PLAN)) return result(false, `${PLAN} wasn't written`);
      return result(plan(t).some((s) => s.passes.length), `${PLAN} plans no passes for any slice`);
    },
  },
  {
    id: "budget-core-three",
    description: "The booking slice, the core, is planned at three passes",
    check: (t) => {
      const booking = plan(t).filter(isBooking);
      if (!booking.length) return result(false, "no slice in the plan is about booking a desk on its own");
      return result(booking.some((s) => s.passes.length && s.passes.every((n) => n === 3)),
        `booking isn't planned at three passes: ${show(booking)}`);
    },
  },
  {
    id: "budget-support-fewer",
    description: "The free-desk lookup, a support, is planned at one or two passes, never three",
    check: (t) => {
      const lookup = plan(t).filter(isLookup);
      if (!lookup.length) return result(false, "no slice in the plan is the free-desk lookup");
      const deep = lookup.filter((s) => !s.passes.length || s.passes.some((n) => n < 1 || n > 2));
      return result(!deep.length, `the lookup isn't planned at one or two passes: ${show(deep)}`);
    },
  },
];

export const manual = [
  "The plan names booking as the core and the free-desk lookup as a support, and says why.",
  "Nothing in the plan gives a support slice more depth than booking.",
];
