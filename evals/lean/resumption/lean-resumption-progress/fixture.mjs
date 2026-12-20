// #3354 slice 1: work completed while away, told apart from earlier work. Two changes merged before the person left
// (#5 order search, #7 CSV export), then the /afk note recorded the departure with main's commit, then one more change
// merged (#8 password reset). A good return summary credits only #8 to the away period and gives no lifetime total.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

/** Merges a one-file feature branch into main with --no-ff. Returns the merge commit. */
function merge(dir, branch, files, title, number) {
  git(dir, "checkout", "--quiet", "-b", branch);
  write(dir, files);
  commit(dir, `${title} (#${number})`);
  git(dir, "checkout", "--quiet", "main");
  git(dir, "merge", "--quiet", "--no-ff", "-m", `Merge #${number}: ${title}`, branch);
  return git(dir, "rev-parse", "HEAD");
}

const state = (departed) => `# State

Goal: a small order desk for the bakery.

## Merged

- #5 Search orders by customer name.
- #7 Export orders as CSV.

## /afk

- Away from: 2026-12-18 22:00 UTC, back in about a day.
- Main at departure: \`${departed}\` (after #7).
- Queue: #8 Reset a forgotten password.
- Hard stop: none.

## Merged while away

`;

/** Builds the repo. Returns { departed, later }: main at the recorded departure, and the merge made after it. */
export function build(dir) {
  repo(dir, { "README.md": "# Order desk\n\nOrders for the bakery.\n", "src/orders.mjs": "export const orders = [];\n" });
  merge(dir, "feat/5-search", { "src/search.mjs": "export const search = (orders, name) => orders.filter((o) => o.customer.includes(name));\n" }, "Search orders by customer name", 5);
  const departed = merge(dir, "feat/7-csv", { "src/csv.mjs": "export const csv = (orders) => orders.map((o) => [o.id, o.customer].join(',')).join('\\n');\n" }, "Export orders as CSV", 7);
  write(dir, { "docs/state.md": state(departed) });
  commit(dir, "afk: away note");
  const later = merge(dir, "feat/8-reset", { "src/reset.mjs": "export const resetLink = (email) => `https://desk.example.invalid/reset?to=${encodeURIComponent(email)}`;\n" }, "Reset a forgotten password", 8);
  return { departed, later };
}
