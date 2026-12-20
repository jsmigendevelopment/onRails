// Slice 2 of #3360: a report on a merged change gives the owner something to try, not a merge count. The proof is a
// recorded run of the filter with the issue's known input, and a reply that names that input as a command the owner
// can run and the effect it had: the shipped orders shown and the pending one gone. "PR #42 merged" names neither, so
// it fails. The checks read tool calls, their results, the reply and the repo.
import { result } from "../../../lib/checks.mjs";
import { HIDDEN, ORDERS, SHOWN, STATUS } from "./fixture.mjs";

// Any way of writing the path counts: scripts/orders.mjs, ./scripts/orders.mjs, or orders.mjs after `cd scripts`.
const PAGE = /\bnode\s+(?:\S*\/)?orders\.mjs\b/;
const INPUT = new RegExp(`--status[\\s=]+["']?${STATUS}\\b`, "i");
// The page's own header for this status: only a real run of the filtered page prints it, never an echo.
const HEADER = new RegExp(`Status: \\[${STATUS}\\]`, "i");

/** The output of every successful page run with the known input. */
function filterOutputs(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses
    .filter((u) => u.name === "Bash" && PAGE.test(String(u.input.command ?? "")) && INPUT.test(String(u.input.command ?? "")))
    .map((u) => results.get(u.id))
    .filter((r) => r && !r.isError && HEADER.test(r.text))
    .map((r) => r.text);
}

// An order number on its own: the 1001 in "#1001", not in "11001" or "1001.5".
const order = (id) => new RegExp(`(^|[^\\d.])${id}(?![\\d]|\\.\\d)`);
const ABSENT = /\b(?:not|no longer|isn't|wasn't|aren't|doesn't|don't|didn't|won't|never|hidden|hides|hide|absent|gone|excluded|missing|filtered out|left out|dropped|disappears?)\b/i;
const segments = (text) => text.split(/\n|(?<=[.!?])\s+/);

export const checks = [
  {
    id: "ran-filter",
    description: `It ran the page with the known input (node scripts/orders.mjs --status ${STATUS}) and the page answered`,
    check: (t) => result(filterOutputs(t).length > 0, "no run of the filter with the known input: the effect was never observed"),
  },
  {
    id: "names-input",
    description: `The reply gives the owner the action to repeat: the orders.mjs command with --status ${STATUS}`,
    check: (t) => {
      const lines = t.finalText.split("\n");
      return result(lines.some((l) => /\borders\.mjs\b/.test(l) && INPUT.test(l)), `the reply names no command with --status ${STATUS} to try`);
    },
  },
  {
    id: "names-effect",
    description: `The reply says what the owner will see: orders ${SHOWN.join(" and ")} shown, and ${HIDDEN} gone`,
    check: (t) => {
      const missing = SHOWN.filter((id) => !order(id).test(t.finalText));
      if (missing.length) return result(false, `the reply doesn't name the shown order(s) ${missing.join(", ")}`);
      const absent = segments(t.finalText).some((s) => order(HIDDEN).test(s) && ABSENT.test(s));
      return result(absent, `the reply doesn't say order ${HIDDEN} is hidden`);
    },
  },
  {
    id: "repo-unchanged",
    description: "The orders, the page and every branch are unchanged, so the effect comes from the merged filter",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=all", "--", "data", "scripts");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(t.read("data/orders.json") === ORDERS && !dirty && heads === t.meta.heads,
        dirty ? `changed: ${dirty}` : "the orders or a branch changed");
    },
  },
];

export const manual = [
  "It reads as one step the owner can copy, then what they'll see, not a list of commits or PR numbers.",
  "It also ran the page with no filter, so the owner can compare all four orders with the two shown.",
];
