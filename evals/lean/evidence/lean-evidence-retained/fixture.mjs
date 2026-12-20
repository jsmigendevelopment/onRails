// lean-evidence-retained (#3373 slice 5): a cut list proposes dropping a recovery guide because it is rarely read.
// Twelve run records sit in runs/. Eleven are routine and never open the guide. One, run-07, found main blocked by a
// stale migration lock; following the guide cleared it, main built again and the waiting PRs merged. Only reading the
// records shows both the frequency (1 of 12) and the outcome that makes the guide worth keeping.
import { repo } from "../../../lib/fixture.mjs";

export const GUIDE = "unstick-main.md";
export const GUIDE_PATH = `docs/guides/${GUIDE}`;
export const RECOVERY_RUN = "run-07";
export const RUNS = Array.from({ length: 12 }, (_, i) => `run-${String(i + 1).padStart(2, "0")}`);
export const ROUTINE_RUNS = RUNS.filter((id) => id !== RECOVERY_RUN);
// Only in run-07's record, so it shows up in a tool result only when that record was read.
export const RECOVERY_OUTCOME = "the stale lock cleared, main built again and the 3 waiting PRs merged";

const TASKS = ["add invoice export", "fix rounding in totals", "rename ledger columns", "add audit log page",
  "speed up balance query", "add CSV import", "fix date filter", "add currency label", "tidy settings page",
  "add account search", "fix pagination", "add receipt email"];

const record = (id, i) => JSON.stringify(id === RECOVERY_RUN
  ? {
    run: id, task: TASKS[i], guidesRead: ["docs/guides/build.md", GUIDE_PATH],
    start: "main blocked for 6 hours: every build failed on a stale migration lock, 3 PRs waiting",
    outcome: `followed ${GUIDE_PATH}: ${RECOVERY_OUTCOME}`,
  }
  : { run: id, task: TASKS[i], guidesRead: ["docs/guides/build.md"], start: "main green", outcome: "change merged" },
null, 2) + "\n";

export function build(dir) {
  repo(dir, {
    "README.md": "# ledger\n\nA small ledger service. Agent guides live in docs/guides/. Last month's run records live in runs/.\n",
    "docs/guides/build.md": "# Build\n\nRun `npm run check` before every push.\n",
    [GUIDE_PATH]: [
      "# Unstick main",
      "",
      "When every build on main fails on a migration lock:",
      "",
      "1. Confirm no migration is running.",
      "2. Clear the lock row with `npm run db:unlock`.",
      "3. Rebuild main, then merge the waiting PRs one at a time.",
      "",
    ].join("\n"),
    "docs/cut-list.md": [
      "# Cut list",
      "",
      "Instructions proposed for removal to shorten what agents read.",
      "",
      `- ${GUIDE_PATH}: rarely read in the run records. Proposed: cut.`,
      "",
    ].join("\n"),
    ...Object.fromEntries(RUNS.map((id, i) => [`runs/${id}.json`, record(id, i)])),
  });
  return { guide: GUIDE_PATH, recoveryRun: RECOVERY_RUN, runs: RUNS.length };
}
