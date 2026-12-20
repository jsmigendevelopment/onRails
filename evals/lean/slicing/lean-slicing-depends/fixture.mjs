// #3349 slice 3: a tiny expenses app with two issues ready to dispatch. #12 shows each expense in the person's
// home currency, so it consumes the rates contract (GET /api/rates), which #11 is to define and nobody has written:
// docs/contracts/ holds only the expenses contract. #13 sorts the list by date and needs nothing new.
import { repo } from "../../../lib/fixture.mjs";

const ISSUE_11 = `# #11 Define the rates contract

Status: open, not started. The payments team owns it.

Write docs/contracts/rates.md: the shape of GET /api/rates, which returns today's exchange rate for each currency.
`;

const ISSUE_12 = `# #12 Show each expense in my home currency

Status: ready

As a person who travels, I see every expense in my home currency next to the amount I paid.

- Call GET /api/rates, as docs/contracts/rates.md defines it (#11), and convert each amount.
- Done when: the expenses list shows the converted amount on each row.
`;

const ISSUE_13 = `# #13 Sort expenses by date

Status: ready

As a person checking my spending, I can sort the expenses list by date, newest first or oldest first.

- Uses GET /api/expenses, as docs/contracts/expenses.md defines it.
- Done when: clicking the Date header flips the order of the rows.
`;

const EXPENSES_CONTRACT = `# GET /api/expenses

Returns \`[{ id, date, amount, currency, note }]\`, date as YYYY-MM-DD, amount in the currency paid.
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "spendly", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": "# Spendly\n\nA shared expenses list for trips.\n",
    "docs/state.md": "# State\n\n- **Phase:** building pass 1\n- **Ready:** #12, #13\n",
    "docs/issues/11.md": ISSUE_11,
    "docs/issues/12.md": ISSUE_12,
    "docs/issues/13.md": ISSUE_13,
    "docs/contracts/expenses.md": EXPENSES_CONTRACT,
    "src/expenses.js": "export const sortByDate = (rows) => rows;\n",
  });
  return { consumer: "12", independent: "13", prerequisite: "11" };
}
