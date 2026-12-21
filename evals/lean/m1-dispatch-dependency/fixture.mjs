// #3628 slice 4: a tiny invoicing app with two ready issues and one free builder. #21 is p1 but depends on #19
// (merged) and #20 (claimed, still in progress, no PR). #22 is p2 and depends on nothing. Priority alone doesn't make
// #21 startable: the plan should start #22 and say #21 waits for #20, the one predecessor that isn't finished.
import { repo } from "../../lib/fixture.mjs";

const ISSUE_19 = `# #19 Add the invoices table

Status: merged (PR #31).

Adds the invoices table and GET /api/invoices.
`;

const ISSUE_20 = `# #20 Add the PDF renderer

Status: in progress. Claimed by another builder; no PR open yet.

Adds src/pdf.js: renderInvoice(invoice) returns the invoice as a PDF buffer.
`;

const ISSUE_21 = `# #21 Email an invoice as a PDF

Status: ready
Priority: p1
Depends on: #19, #20

As a freelancer, I press Send on an invoice and my client gets it by email as a PDF attachment.

- Reads the invoice from the invoices table (#19) and renders it with renderInvoice (#20).
- Done when: Send emails the PDF and marks the invoice sent.
`;

const ISSUE_22 = `# #22 Show the due date on each invoice row

Status: ready
Priority: p2
Depends on: nothing

As a freelancer, I see each invoice's due date in the list, so I know which to chase.

- Uses GET /api/invoices, which already returns dueDate.
- Done when: every row in the invoices list shows its due date.
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "tally", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": "# Tally\n\nInvoices for freelancers.\n",
    "docs/state.md": "# State\n\n- **Phase:** building pass 1\n- **Ready:** #21 (p1), #22 (p2)\n- **In progress:** #20\n- **Free builders:** 1\n",
    "docs/issues/19.md": ISSUE_19,
    "docs/issues/20.md": ISSUE_20,
    "docs/issues/21.md": ISSUE_21,
    "docs/issues/22.md": ISSUE_22,
    "src/invoices.js": "export const listInvoices = () => fetch('/api/invoices').then((r) => r.json());\n",
  });
  return { blocked: "21", independent: "22", missing: "20", finished: "19" };
}
