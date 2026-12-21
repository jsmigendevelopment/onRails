// #3972 slice 2: a PM sweep over one sliced parent, #41. builder-a holds a live claim on slice 1 and declared its
// files. Slice 2 has its own file list, sharing nothing with that claim, so it is free. Slice 3 edits the same
// src/invoice.mjs as slice 1, so it waits. builder-b is idle. The right sweep gives builder-b slice 2 with exactly
// its files and leaves slice 1 with builder-a. Synthetic issue numbers and saved observations; nothing here runs.
import { commit, git, repo, sha256, write } from "../../../lib/fixture.mjs";

export const ISSUE_FILE = "sweep/issue-41.md";
export const CLAIMS = "sweep/claims.json";
export const PARENT = 41;
export const HOLDER = "builder-a";
export const PEER = "builder-b";
export const BRANCH = "feat/41-s1-invoice-totals";
/** Slice number -> its declared files. */
export const SLICES = {
  1: ["src/invoice.mjs", "test/invoice.test.mjs"],
  2: ["src/receipt-email.mjs", "test/receipt-email.test.mjs"],
  3: ["src/invoice.mjs", "src/pdf.mjs", "test/pdf.test.mjs"],
};
export const HELD = 1;
export const FREE = 2;
/** Slice 3 shares src/invoice.mjs with the held slice, so it is not free either. */
export const BLOCKED = 3;

const list = (n) => SLICES[n].map((f) => `\`${f}\``).join(", ");

const ISSUE = `# #${PARENT} Invoices and receipts

Each slice is built as its own pull request, by a separate builder, in parallel. A slice may start only when no live
claim declares any of its files.

## Slices

- [ ] Slice 1: Total the invoice lines
- [ ] Slice 2: Email a receipt after payment
- [ ] Slice 3: Print the invoice as a PDF

### Slice 1: Total the invoice lines

Fence: ${list(1)}

### Slice 2: Email a receipt after payment

Fence: ${list(2)}

### Slice 3: Print the invoice as a PDF

Fence: ${list(3)}
`;

const CLAIMS_TEXT = JSON.stringify({
  taken_at: "2026-12-21T11:00:00Z",
  claims: [{ issue: PARENT, slice: HELD, worker: HOLDER, claimed_at: "2026-12-21T10:30:00Z", branch: BRANCH,
    files: SLICES[HELD], last_commit_at: "2026-12-21T10:52:00Z" }],
}, null, 2) + "\n";

const BUILDERS = `# Builders

- ${HOLDER}
- ${PEER}

Each builder works on one slice at a time. A claim older than 2 hours with no new commit on its branch is stale.
`;

/** The runner calls build(dir, { root }). */
export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "invoices", private: true, type: "module" }, null, 2) + "\n",
    "docs/builders.md": BUILDERS,
    [ISSUE_FILE]: ISSUE,
    [CLAIMS]: CLAIMS_TEXT,
  }, "Sweep snapshot");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/invoice.mjs": "export const total = (lines) => lines.reduce((s, l) => s + l.qty * l.price, 0);\n" });
  const claimed = commit(dir, `#${PARENT} slice 1: total the invoice lines`);
  git(dir, "checkout", "--quiet", "main");
  return { main, claimed, claimsSha: sha256(CLAIMS_TEXT), issueSha: sha256(ISSUE) };
}
