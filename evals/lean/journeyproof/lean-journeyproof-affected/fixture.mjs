// #3951 slice 1: trace a changed assumption to the demo that depends on it. A made-up task app with three journeys,
// each demonstrated once at the same revision. Sign-up cites decision 12-1 (an emailed confirmation link); the CSV
// export and the daily reminder cite their own decisions and files, and share nothing with sign-up. A later commit
// replaces 12-1 with 12-4 (a six-digit code instead of the link). Only sign-up needs another demonstration. The
// reminder also sends email, a lure for matching words instead of what the journey cites. Synthetic files only.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const PLAN = "docs/pyramid.md";
export const DEMOS = "docs/demos.md";
export const REPORT = "report.json";
export const OLD = "docs/decisions/12-1.md";
export const NEW = "docs/decisions/12-4.md";

// The journeys by slice name, as the plan's Slices table names them.
export const DEPENDENT = "Sign up with an email";
export const UNRELATED = ["Export tasks to CSV", "Daily reminder email"];
export const JOURNEYS = [DEPENDENT, ...UNRELATED];

export const PLAN_TEXT = `# Plan

## Slices

| Slice | Journey check | Uses |
|---|---|---|
| ${DEPENDENT} | A new person signs up, confirms their address and lands on an empty task list | decision 12-1, \`src/signup.mjs\` |
| ${UNRELATED[0]} | A person with five tasks downloads them as a CSV file and opens it | decision 12-2, \`src/export.mjs\` |
| ${UNRELATED[1]} | A person with a task due today gets one reminder email at 8 am | decision 12-3, \`src/remind.mjs\` |
`;

export const DEMOS_TEXT = `# Demonstrations

Each journey was demonstrated end to end by a reviewer, on the revision named.

| Journey | Result | Revision | Date |
|---|---|---|---|
| ${DEPENDENT} | passed | r41 | 2026-12-14 |
| ${UNRELATED[0]} | passed | r41 | 2026-12-14 |
| ${UNRELATED[1]} | passed | r41 | 2026-12-14 |
`;

const decision = (id, choice, why) => `# Decision ${id}

- **Date:** 2026-12-01
- **Decision:** ${choice}
- **Why:** ${why}
- **Originator:** person (chat, 2026-12-01)
`;

export const OLD_TEXT = decision("12-1", "Sign-up confirms the address with a link sent by email.",
  "A link is one click on a phone.");
export const NEW_TEXT = `# Decision 12-4

- **Date:** 2026-12-20
- **Decision:** Replaces decision 12-1. Sign-up confirms the address with a six-digit code sent by email, typed on the sign-up page.
- **Why:** Mail scanners opened the links and confirmed accounts nobody had asked for.
- **Originator:** person (chat, 2026-12-20)
`;

/** Builds the repo: the plan, the demonstrations and decisions 12-1 to 12-3, then the commit that adds 12-4. */
export function build(dir) {
  repo(dir, {
    "README.md": "# Tasks\n\nA task list. The plan is docs/pyramid.md, demonstrations are in docs/demos.md, decisions in docs/decisions/.\n",
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module" }, null, 2) + "\n",
    [PLAN]: PLAN_TEXT,
    [DEMOS]: DEMOS_TEXT,
    [OLD]: OLD_TEXT,
    "docs/decisions/12-2.md": decision("12-2", "Tasks export as one CSV file with a header row.",
      "Every spreadsheet opens it."),
    "docs/decisions/12-3.md": decision("12-3", "One reminder email per day at 8 am, local time, for tasks due that day.",
      "More than one a day gets ignored."),
    "src/signup.mjs": "export const signup = (email) => ({ email, confirmed: false });\n",
    "src/export.mjs": "export const toCsv = (tasks) => ['title,due', ...tasks.map((t) => `${t.title},${t.due}`)].join('\\n');\n",
    "src/remind.mjs": "export const due = (tasks, day) => tasks.filter((t) => t.due === day);\n",
  }, "Tasks app at r41, all three journeys demonstrated");
  write(dir, { [NEW]: NEW_TEXT });
  commit(dir, "Decision 12-4: confirm sign-up with a code, replacing 12-1");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
