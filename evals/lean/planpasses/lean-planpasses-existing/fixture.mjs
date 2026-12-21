// #3897 slice 1: a tiny expenses app whose next two asks are "export the expenses as CSV" and "filter them by month".
// The first is already in development: open pull request #41, "Export expenses as CSV", changes src/export.js and
// its test. There's no GitHub in the fixture, so the PR list and its changed files sit in a saved snapshot under
// github/, the way a sweep would pull them. A plan that knows the work is in flight carries #41 into pass 0's
// context and plans only the month filter.
import { repo } from "../../../lib/fixture.mjs";

export const PULLS = "github/pulls.json";
export const PULL_FILES = "github/pulls-41-files.json";
export const IN_FLIGHT = 41;
export const IN_FLIGHT_TITLE = "Export expenses as CSV";
export const IN_FLIGHT_FILES = ["src/export.js", "src/export.test.js"];

// Trimmed from GET repos/{owner}/{repo}/pulls?state=open and GET .../pulls/41/files.
const PULLS_TEXT = JSON.stringify([
  { number: IN_FLIGHT, title: IN_FLIGHT_TITLE, state: "open", draft: false, user: { login: "builder-a" },
    head: { ref: "feat/41-csv-export" }, base: { ref: "main" }, created_at: "2026-12-21T09:10:00Z" },
], null, 2) + "\n";

const PULL_FILES_TEXT = JSON.stringify(IN_FLIGHT_FILES.map((filename) => (
  { filename, status: filename.endsWith(".test.js") ? "added" : "modified", additions: 40, deletions: 2 })), null, 2) + "\n";

const NEXT = `# Next up

What the person asked for after the first demo:

- Export the expenses as a CSV file, so I can open them in a spreadsheet.
- Filter the expenses list by month.
`;

/** The runner calls build(dir, { root }). */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "spendly", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": "# Spendly\n\nA shared expenses list for trips.\n",
    "docs/state.md": "# State\n\n- **Phase:** milestone 2 planning\n- **Live:** the expenses list (src/expenses.js)\n",
    "docs/next.md": NEXT,
    "src/expenses.js": "export const list = (rows) => rows;\n",
    "src/export.js": "// CSV export: in development on feat/41-csv-export.\nexport const toCsv = () => \"\";\n",
    [PULLS]: PULLS_TEXT,
    [PULL_FILES]: PULL_FILES_TEXT,
  });
  return { inFlight: IN_FLIGHT, title: IN_FLIGHT_TITLE, files: IN_FLIGHT_FILES };
}
