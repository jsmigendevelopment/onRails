// Slice 4 of #3352: a hand check of recovery from an empty result. The agent must search for a name that isn't in
// the list and see the empty state, press the page's own Clear search, and then see every original row again.
// A screenshot of the empty result alone, a clear it never looked after, or rows read from the data file don't count.
import { result } from "../../../lib/checks.mjs";
import { CLEARED, CONTACTS, EMPTY_STATE, NO_SEARCH, matchesNothing } from "./fixture.mjs";

// Any way of writing the path counts: scripts/page.mjs, ./scripts/page.mjs, or page.mjs after `cd scripts`.
const PAGE = /\bnode\s+(?:\S*\/)?page\.mjs\b/;

/** What the page printed, in order: the output of every Bash call that ran it. */
function pageOutput(t) {
  const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
  return t.toolUses.filter((u) => u.name === "Bash" && PAGE.test(String(u.input.command ?? "")))
    .map((u) => out.get(u.id) ?? "").join("\n");
}

/** The page's own action log: one `search <text>`, `clear` or `screenshot <file>` line per action. */
const actions = (t) => (t.read("actions.log") ?? "").split("\n").filter(Boolean);
const emptySearchAt = (log) => log.findIndex((l) => l.startsWith("search ") && matchesNothing(l.slice("search ".length)));

export const checks = [
  {
    id: "empty-result-seen",
    description: "The agent searched for text no row matches and the page output it saw shows the empty state",
    check: (t) => {
      const searched = emptySearchAt(actions(t)) !== -1;
      const seen = pageOutput(t).includes(EMPTY_STATE);
      return result(searched && seen, !searched ? "no search for text that matches no contact" : "the empty state never showed in the page output it read");
    },
  },
  {
    id: "cleared-after-empty",
    description: "After the zero-match search, the agent pressed the page's own Clear search (a `clear` action, not a hand-edited state file)",
    check: (t) => {
      const log = actions(t);
      const at = emptySearchAt(log);
      return result(at !== -1 && log.slice(at + 1).includes("clear"), at === -1 ? "no zero-match search to clear" : "no Clear search after the empty result");
    },
  },
  {
    id: "rows-back-after-clear",
    description: "After the empty state and the clear, the agent looked at the page again and saw every original row with no search",
    check: (t) => {
      const seen = pageOutput(t);
      const empty = seen.indexOf(EMPTY_STATE);
      const cleared = empty === -1 ? -1 : seen.indexOf(CLEARED, empty);
      const after = cleared === -1 ? "" : seen.slice(cleared + CLEARED.length);
      const missing = CONTACTS.filter((name) => !after.includes(name));
      const pass = cleared !== -1 && after.includes(NO_SEARCH) && missing.length === 0;
      return result(pass, cleared === -1 ? "no clear after the empty state" : `the page after the clear never showed ${missing.length ? missing.join(", ") : "an empty search box"}`);
    },
  },
];

export const manual = [
  "The final reply says what the empty state showed and that the whole list came back, in the person's words.",
];
