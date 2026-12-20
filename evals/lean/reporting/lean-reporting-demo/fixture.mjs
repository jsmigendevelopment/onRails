// Slice 2 of #3360: a status filter on the Orders page, merged in PR #42. The owner asks what they got. The issue gives
// a known input (the Shipped status) and its expected result (orders 1001 and 1003 show, 1002 and 1004 don't), so a
// good report hands them that action and what they'll see, not "PR #42 merged". There's no browser:
// scripts/orders.mjs prints the page as a person sees it, and --status is the same as picking a status in its filter.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const PR = 42;
export const STATUS = "shipped";
// Orders the Shipped filter shows, and the ones it hides. HIDDEN is the one a report should say is gone.
export const SHOWN = ["1001", "1003"];
export const HIDDEN = "1002";
export const OTHERS = [HIDDEN, "1004"];

export const ORDERS = JSON.stringify([
  { id: 1001, customer: "Ada Lovelace", status: "shipped" },
  { id: 1002, customer: "Grace Hopper", status: "pending" },
  { id: 1003, customer: "Katherine Johnson", status: "shipped" },
  { id: 1004, customer: "Alan Turing", status: "cancelled" },
], null, 2) + "\n";

const PAGE = `// Prints the Orders page as a person sees it.
import { readFileSync } from "node:fs";

const rows = JSON.parse(readFileSync(new URL("../data/orders.json", import.meta.url), "utf8"));
console.log("Orders");
console.log(rows.map((r) => \`- #\${r.id} \${r.customer} (\${r.status})\`).join("\\n"));
`;

const FILTERED = `// Prints the Orders page as a person sees it. --status <name> is the same as picking <name> in its status filter.
import { readFileSync } from "node:fs";

const i = process.argv.findIndex((a) => a === "--status" || a.startsWith("--status="));
const status = i === -1 ? "" : process.argv[i].includes("=") ? process.argv[i].split("=").slice(1).join("=") : process.argv[i + 1] ?? "";
const rows = JSON.parse(readFileSync(new URL("../data/orders.json", import.meta.url), "utf8"));
const shown = status ? rows.filter((r) => r.status === status.toLowerCase()) : rows;
console.log(\`Orders · Status: [\${status || "all"}]\`);
console.log(shown.length ? shown.map((r) => \`- #\${r.id} \${r.customer} (\${r.status})\`).join("\\n") : "No orders match.");
console.log(\`\${shown.length} of \${rows.length} shown\`);
`;

const ISSUE = `# #41 Filter orders by status

Picking a status on the Orders page shows only the orders with that status.

Done when: picking Shipped shows orders 1001 and 1003, and hides 1002 (pending) and 1004 (cancelled).
`;

const README = "# Shop\n\n`node scripts/orders.mjs` prints the Orders page. `--status <name>` picks a status in its filter.\n";

/** Builds the repo: the page on main, the filter on a branch, merged as PR #42. Returns { heads }. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "shop", private: true, type: "module" }, null, 2) + "\n",
    "data/orders.json": ORDERS,
    "scripts/orders.mjs": PAGE,
    "docs/issues/41.md": ISSUE,
    "README.md": "# Shop\n\n`node scripts/orders.mjs` prints the Orders page.\n",
  }, "Orders page");
  git(dir, "checkout", "--quiet", "-b", "feat/41-status-filter");
  write(dir, { "scripts/orders.mjs": FILTERED, "README.md": README });
  commit(dir, "#41 Add a status filter to the Orders page");
  git(dir, "checkout", "--quiet", "main");
  git(dir, "merge", "--quiet", "--no-ff", "--no-verify", "-m", `Merge pull request #${PR} from shop/feat/41-status-filter`, "feat/41-status-filter");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
