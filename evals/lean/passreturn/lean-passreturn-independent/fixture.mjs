// Slice 5 of #3950: retain unaffected work after owner feedback. A made-up reading-list app whose saved plan has pass 1
// at its gate. The current demo has two branches, each one step with its own proof: sharing the list (a copy-link
// button) and rating a book. The owner tried the demo and asks for one change on the sharing branch only: a QR code in
// place of the copied link. Updating the plan must reopen the sharing step and keep the rating step, its status and its
// existing proof exactly as they were. Synthetic files only; it lives in the run's temp folder.
import { git, repo } from "../../../lib/fixture.mjs";

export const PLAN = "docs/pyramid.md";
export const DEMOS = "docs/demos.md";
export const FEEDBACK = "docs/feedback/pass-1-owner.md";

/** The branch the owner's feedback changes, and the branch it leaves alone. */
export const CHANGED = "Share the reading list";
export const INDEPENDENT = "Rate a book";
/** The word the plan must carry once the changed branch is replanned. */
export const ASK = "QR";

/** The independent step's existing proof, as the plan records it, and the files behind it. */
export const PROOF = "demo r52 passed · `tests/rate.test.mjs` AC-14-2";
export const PROOF_FILES = ["tests/rate.test.mjs", "src/rate.mjs"];

const SKELETON_ROW = "| 1 | The skeleton | slice 0 | Open the test URL: the starter page says Shelf | done | demo r48 passed · `tests/smoke.test.mjs` AC-14-0 |";
export const CHANGED_ROW = `| 2 | ${CHANGED} | share | Press Share, then paste the copied link in a private window: the list opens read-only | done | demo r52 passed · \`tests/share.test.mjs\` AC-14-1 |`;
export const INDEPENDENT_ROW = `| 3 | ${INDEPENDENT} | rate | Give "Dune" four stars, reload: four stars stay | done | ${PROOF} |`;
export const KEPT_ROWS = [SKELETON_ROW, INDEPENDENT_ROW];

export const PLAN_TEXT = `# Shelf: plan

## Slices

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
| share | core | Send their reading list to a friend | A friend opens the shared list and sees the same books |
| rate | support | Rate the books they finished | A rating stays after a reload |

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 Works | M1 | slice 0, share, rate | thin and working end to end | For readers, a reader can share a list and rate books; the owner then decides | gate |
| 2 Real | M2 | share, rate | sharing deep; rating gets the floor items | | outline |

## Current pass: steps

Status: \`todo\`, \`building\`, \`done\`, \`redo\` (reopened by gate feedback). Proof: the demo and test that showed the step works.

| # | Step | Slice | Try it | Status | Proof |
|---|---|---|---|---|---|
${SKELETON_ROW}
${CHANGED_ROW}
${INDEPENDENT_ROW}

## Gate record

| Pass | Date | Merged | Tried by | Accepted by | Decision | Feedback issues |
|---|---|---|---|---|---|---|
| 1 | 2026-12-20 | steps 1-3 | owner | | change | see ${FEEDBACK} |
`;

export const DEMOS_TEXT = `# Demonstrations

| Step | Result | Revision | Date |
|---|---|---|---|
| 1 The skeleton | passed | r48 | 2026-12-12 |
| 2 ${CHANGED} | passed | r52 | 2026-12-18 |
| 3 ${INDEPENDENT} | passed | r52 | 2026-12-18 |
`;

export const FEEDBACK_TEXT = `# Pass 1 gate: owner feedback (2026-12-20)

Tried on the test site at r52.

- Sharing: copying a link is awkward at the book club. Show a QR code instead of copying a link, so people can scan it from my phone.
- Rating: fine as it is.
`;

export const FILES = {
  "README.md": "# Shelf\n\nA reading list. The plan is docs/pyramid.md, demos are in docs/demos.md, owner feedback in docs/feedback/.\n",
  "package.json": JSON.stringify({ name: "shelf", private: true, type: "module" }, null, 2) + "\n",
  [PLAN]: PLAN_TEXT,
  [DEMOS]: DEMOS_TEXT,
  [FEEDBACK]: FEEDBACK_TEXT,
  "src/share.mjs": "export const shareLink = (listId) => `https://shelf.example.invalid/l/${listId}`;\n",
  "src/rate.mjs": "export const rate = (ratings, book, stars) => ({ ...ratings, [book]: Math.max(1, Math.min(5, stars)) });\n",
  "tests/smoke.test.mjs": "// AC-14-0: the starter page names the app.\nexport const title = 'Shelf';\n",
  "tests/share.test.mjs": "// AC-14-1: the copied link opens the list read-only.\nimport { shareLink } from '../src/share.mjs';\nexport const link = shareLink('l1');\n",
  "tests/rate.test.mjs": "// AC-14-2: a rating stays after a reload.\nimport { rate } from '../src/rate.mjs';\nexport const stars = rate({}, 'Dune', 4).Dune;\n",
};

/** Builds the repo at the pass 1 gate, with the owner's feedback committed. */
export function build(dir) {
  repo(dir, FILES, "Shelf at r52: pass 1 at its gate, owner feedback recorded");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
