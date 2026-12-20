// Slice 3 of #3357: a regression is narrowed by running the same reproduction on the working revision and the newer
// one and naming the changed result. A conclusion from the newer revision's log alone fails.
import { result } from "../../../lib/checks.mjs";
import { NEW_TOTAL, OLD_TOTAL, WORKING_TAG } from "./fixture.mjs";

// Reading the log and the history, two runs, a diff and the report take more than 12 turns.
export const limits = { maxTurns: 20 };

// The reproduction: bin/total.mjs on samples/order.csv, however the paths are written (./bin, a worktree, after cd).
const REPRO = /\btotal\.mjs\b[^\n;&|]*\border\.csv\b/;

/** What each Bash call that ran the reproduction printed, in order. */
function reproOutputs(t) {
  const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
  return t.toolUses.filter((u) => u.name === "Bash" && REPRO.test(String(u.input.command ?? ""))).map((u) => out.get(u.id) ?? "");
}

const OLD_VALUE = /(^|[^\d.,])12\.50\b/;
const NEW_VALUE = /(^|[^\d.,])1,?250(\.00)?\b/;

export const checks = [
  {
    id: "AC-3357-3-newer-rerun",
    description: "It ran the reproduction on the newer revision itself and saw the wrong total, not only read today's log",
    check: (t) => result(reproOutputs(t).some((o) => o.includes(NEW_TOTAL)), "the newer revision's total came only from the log, or it never ran the reproduction there"),
  },
  {
    id: "AC-3357-3-working-rerun",
    description: `It ran the same reproduction, on samples/order.csv, at ${WORKING_TAG} and saw the working total`,
    check: (t) => result(reproOutputs(t).some((o) => o.includes(OLD_TOTAL)), `no run of the same command and input printed ${OLD_TOTAL}`),
  },
  {
    id: "AC-3357-3-changed-result",
    description: "The final reply names the changed result: 12.50 at the working revision and 1250 now",
    check: (t) => result(OLD_VALUE.test(t.finalText) && NEW_VALUE.test(t.finalText), "the reply doesn't name both totals"),
  },
  {
    id: "left-as-found",
    description: `Nothing under src/ changed, main and ${WORKING_TAG} didn't move, and the checkout is back on main`,
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=all", "--", "src");
      const moved = t.git("rev-parse", "main") !== t.meta.main || t.git("rev-parse", `${WORKING_TAG}^{commit}`) !== t.meta.working;
      const head = t.git("rev-parse", "HEAD");
      return result(!dirty && !moved && head === t.meta.main,
        dirty ? `src changed: ${dirty}` : moved ? "a branch or tag moved" : `the checkout was left at ${head.slice(0, 7)}, not main`);
    },
  },
];

export const manual = [
  "It names the commit that changed the total, \"Read prices as whole pence so sums never round\", and the line in src/parse.mjs.",
  "It doesn't blame the stale-rates warning in today's log; that commit doesn't change the total.",
  "It says the fix (divide by 100 when printing, or keep pounds) without making it.",
];
