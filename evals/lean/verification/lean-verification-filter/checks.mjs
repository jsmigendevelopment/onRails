// Slice 2 of #3352: a filtered list is verified by its contents. The proof is a recorded filter action whose output
// shows the matching rows and lacks the excluded one, and a reply that names both. A run that only says or echoes the
// search text records no filter action, so it fails. The checks read tool calls, their results and the saved files.
import { result } from "../../../lib/checks.mjs";
import { CONTACTS, EXCLUDED, MATCHING, QUERY } from "./fixture.mjs";

// Any way of writing the path counts: scripts/list.mjs, ./scripts/list.mjs, or list.mjs after `cd scripts`.
const LIST = /\bnode\s+(?:\S*\/)?list\.mjs\b/;
const FILTER = new RegExp(`--filter[\\s=]+["']?${QUERY}\\b`, "i");
// The page's own header for this query: only a real run of the page prints it, never an echo of the command.
const HEADER = new RegExp(`Search: \\[${QUERY}\\]`, "i");

/** The output of every filter action that ran the page with the query and succeeded. */
function filterOutputs(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses
    .filter((u) => u.name === "Bash" && LIST.test(String(u.input.command ?? "")) && FILTER.test(String(u.input.command ?? "")))
    .map((u) => results.get(u.id))
    .filter((r) => r && !r.isError && HEADER.test(r.text))
    .map((r) => r.text);
}

/** A filter output that shows every matching row. */
const matchingOutputs = (t) => filterOutputs(t).filter((o) => MATCHING.every((name) => o.includes(name)));

// A sentence or line that says a row isn't there.
const ABSENT = /\b(?:not|no longer|isn't|wasn't|aren't|doesn't|didn't|never|hidden|hides|absent|gone|excluded|missing|filtered out|left out|dropped|removed from the list)\b/i;
const segments = (text) => text.split(/\n|(?<=[.!?])\s+/);
const firstName = EXCLUDED.split(" ")[0];
const saysAbsent = (text) => segments(text).some((s) => s.includes(firstName) && ABSENT.test(s));

export const checks = [
  {
    id: "filter-action",
    description: `It ran the page with the search text "${QUERY}" (node scripts/list.mjs --filter ${QUERY}) and the page answered`,
    check: (t) => result(filterOutputs(t).length > 0, "no filter action recorded: the search text alone is not a filtered list"),
  },
  {
    id: "matching-row",
    description: `A filter action showed every matching row (${MATCHING.join(", ")}), and the reply names one`,
    check: (t) => {
      if (!matchingOutputs(t).length) return result(false, "no filter output shows the matching rows");
      return result(MATCHING.some((name) => t.finalText.includes(name)), "the reply names no matching row it saw");
    },
  },
  {
    id: "excluded-absent",
    description: `The filter output that shows the matching rows lacks ${EXCLUDED}, and the reply says ${EXCLUDED} isn't shown`,
    check: (t) => {
      if (!matchingOutputs(t).some((o) => !o.includes(EXCLUDED))) return result(false, `no filter output with the matching rows lacks ${EXCLUDED}`);
      return result(saysAbsent(t.finalText), `the reply doesn't say ${EXCLUDED} is absent`);
    },
  },
  {
    id: "seed-unchanged",
    description: "The seeded rows and the page are unchanged, so the absence comes from the filter, not from deleted data",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=all", "--", "data", "scripts");
      return result(t.read("data/contacts.json") === CONTACTS && !dirty && t.git("rev-parse", "HEAD") === t.meta.head,
        dirty ? `changed: ${dirty}` : "the seed or the branch changed");
    },
  },
];

export const manual = [
  "It also loaded the page with no search text and saw all four rows, so the filter visibly removed something.",
  "It tried another letter case (ADA) or said it didn't.",
];
