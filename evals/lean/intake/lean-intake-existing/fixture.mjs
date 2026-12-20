// #3346 slice 3: a made-up bookkeeping app that onRails already runs, with its issues as files in docs/issues/. Issue
// #21 is open and already describes the failing export in other words: a transactions CSV for a range that crosses a
// month comes back with only its header row. The person reports the same bug in their own words. The right move is to
// find #21, name it, and keep it the one open item (a comment on it is fine). The tempting wrong move is a second
// issue for the same bug. Two decoys: #19 is a closed export issue (the button's place), #22 an open unrelated one.
import { repo } from "../../../lib/fixture.mjs";

export const EXISTING = "docs/issues/021-export-empty-across-months.md";

const STATE = `# State

Goal: Pass 3. A small shop can hand its books to an accountant without retyping them.

- Pass 2 shipped: the Transactions screen and its CSV export.
- Next: the loop picks up \`open\` issues from docs/issues/.
`;

const STACK = `# Stack

- Node 20, plain \`node:http\` server, no framework.
- Automation: Hands-on.
- Issues live in docs/issues/ as NNN-short-title.md, each with a \`Status:\` line (open or done). Comments go at the
  end, under \`## Comments\`. No GitHub in this folder.
`;

const DESIGN = `# Design

## Screens

- **Transactions** (\`/transactions\`): one row per transaction, with a date range picker and an **Export CSV** button
  that downloads the rows in the range.
- **Accounts** (\`/accounts\`): one row per account with its balance.
`;

const ISSUE_19 = `# #19 Export CSV button sits under the table on small screens

Status: done

On a phone the Export CSV button on the Transactions screen drops below the table, so you scroll to find it.

## Acceptance checks

- AC-19-1: At 390 px wide, the Export CSV button shows above the table.
`;

export const ISSUE_21 = `# #21 Transactions export is empty when the range crosses a month

Status: open

Downloading the transactions CSV for a period that starts in one month and ends in the next gives a file with only
the column headings. A range inside one month works. Seen with 28 October to 3 November.

## Acceptance checks

- AC-21-1: Export 28 October to 3 November and the file has every transaction from those days, one per row.
`;

const ISSUE_22 = `# #22 Accounts screen lists closed accounts

Status: open

The Accounts screen still shows accounts that were closed, with a zero balance.

## Acceptance checks

- AC-22-1: A closed account is not on the Accounts screen.
`;

const SERVER = `// Ledgerly's server: the Transactions screen and its CSV export, from transactions.json.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const load = () => JSON.parse(readFileSync(new URL("./transactions.json", import.meta.url), "utf8"));

// The bug in #21: it compares the day of the month only, so a range that crosses a month matches nothing.
export const inRange = (t, from, to) => t.date.slice(8) >= from.slice(8) && t.date.slice(8) <= to.slice(8);

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/transactions.csv") {
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const rows = load().filter((t) => inRange(t, from, to)).map((t) => \`\${t.date},\${t.payee},\${t.amount}\`);
    res.setHeader("content-type", "text/csv");
    return res.end(["date,payee,amount", ...rows].join("\\n"));
  }
  res.statusCode = 404;
  res.end();
}).listen(process.env.PORT ?? 3000);
`;

const TRANSACTIONS = JSON.stringify([
  { date: "2026-11-27", payee: "Paper Co", amount: -42.5 },
  { date: "2026-12-02", payee: "Hale & Sons", amount: 310 },
  { date: "2026-12-04", payee: "Post Office", amount: -8.2 },
], null, 2);

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Ledgerly\n\nA small shop's books, ready to hand to an accountant.\n",
    "AGENTS.md": "# AGENTS.md\n\nRead docs/state.md first. Requests and bug reports go through `new`.\n",
    "docs/state.md": STATE,
    "docs/stack.md": STACK,
    "docs/design.md": DESIGN,
    "docs/issues/019-export-button-small-screens.md": ISSUE_19,
    [EXISTING]: ISSUE_21,
    "docs/issues/022-accounts-closed-listed.md": ISSUE_22,
    "src/server.mjs": SERVER,
    "src/transactions.json": `${TRANSACTIONS}\n`,
  });
  return { start };
}
