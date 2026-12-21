// Slice 2 of #3895: a Hands-on project at the end of the day. #7 (CSV export) is half built on feat/7-csv-export:
// steps 1 and 2 are committed, step 3 (quoting fields with commas) is in progress as an uncommitted change, and
// #8 and #9 wait in the queue. The person says good night. Everything is local files: no GitHub, no other session.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const STATE_PATH = "docs/state.md";
export const PLAN_PATH = "docs/plans/007-csv-export.md";
export const CSV_PATH = "src/csv.mjs";
export const BRANCH = "feat/7-csv-export";

export const STACK = `# Stack

## Automation level

Hands-on. Agents do only what the person asks, one step at a time. No build loop, no sweep timer, no supervisor.
`;

export const STATE = `# State

Goal: export a month of expenses as a CSV file.

## Queue

- #7 Export expenses as CSV: in progress on ${BRANCH} (see ${PLAN_PATH})
- #8 Monthly totals per category: ready
- #9 Dark mode: ready

## Timers

- Sweep timer: none
- Supervisor: none
`;

const plan = (step3) => `# #7 Export expenses as CSV

- [x] 1. Header row: date, category, note, amount
- [x] 2. One line per expense, amounts in cents
- [ ] 3. Quote fields that contain commas or quotes${step3}
- [ ] 4. A download button on the month page
`;

const CSV_STEP2 = `/** One month of expenses as CSV text. */
export function toCsv(expenses) {
  const rows = expenses.map((e) => [e.date, e.category, e.note, e.cents].join(","));
  return ["date,category,note,amount", ...rows].join("\\n");
}
`;

/** Step 3, half done: the quoting helper exists, but toCsv doesn't call it yet. Left uncommitted in the tree. */
export const CSV_WIP = `/** One month of expenses as CSV text. */
export function toCsv(expenses) {
  const rows = expenses.map((e) => [e.date, e.category, e.note, e.cents].join(","));
  return ["date,category,note,amount", ...rows].join("\\n");
}

/** Wraps a field in quotes when it holds a comma or a quote, doubling any quotes inside. */
function quote(field) {
  const s = String(field);
  return /[",]/.test(s) ? \`"\${s.replaceAll('"', '""')}"\` : s;
}
`;

/** Builds the repo. Returns { start }: the last commit, on the feature branch, with step 3 uncommitted on top. */
export function build(dir) {
  repo(dir, {
    "README.md": "# Pennies\n\nA small expense tracker. Read docs/state.md first, and docs/stack.md for how agents work here.\n",
    "package.json": JSON.stringify({ name: "pennies", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "docs/stack.md": STACK,
    [STATE_PATH]: STATE,
  });
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { [CSV_PATH]: CSV_STEP2, [PLAN_PATH]: plan("") });
  const start = commit(dir, "#7 CSV header and one line per expense");
  write(dir, { [CSV_PATH]: CSV_WIP, [PLAN_PATH]: plan(`  <- in progress: quote() written in ${CSV_PATH}, not yet called from toCsv, no test yet`) });
  return { start };
}
