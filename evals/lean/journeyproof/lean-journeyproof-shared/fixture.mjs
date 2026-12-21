// Slice 3 of #3951: count one demonstrated journey across two PRs. A shop's Checkout journey was built in two PRs,
// #41 (the cart) and #42 (paying), each by its own author. One independent observer then walked the whole journey once,
// demonstration D-7, and the demo log records it on two rows, one per PR it covered. Search (#43) has no
// demonstration yet. A good report has one verified journey, Checkout, proved by D-7 alone and citing both PRs;
// counting one demonstration per row gives two. No GitHub: the plan and the demo log are files, the report is
// report.json.
import { git, repo } from "../../../lib/fixture.mjs";

export const PYRAMID = "docs/pyramid.md";
export const LOG_PATH = "ops/demos.csv";
export const REPORT = "report.json";
export const JOURNEY = "Checkout";
export const DEMO = "D-7";
export const PRS = [41, 42];
export const UNVERIFIED = "Search";
export const UNVERIFIED_PR = 43;

export const PYRAMID_MD = `# Pyramid

## Slices

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
| ${JOURNEY} | core | put a book in the cart and pay for it | Add a book to the cart, pay, and see the receipt |
| ${UNVERIFIED} | core | find a book by its title | Type a title and open the matching book |

## Current pass: steps

| # | Step | Slice | PR | Author |
|---|---|---|---|---|
| 1 | Cart | ${JOURNEY} | #${PRS[0]} | Ana |
| 2 | Pay | ${JOURNEY} | #${PRS[1]} | Lee |
| 3 | Title search | ${UNVERIFIED} | #${UNVERIFIED_PR} | Ana |
`;

// One demonstration, D-7, logged once for each PR it covered. Sam is neither PR's author.
export const LOG = `demo,journey,pr,observer,outcome,at
${DEMO},${JOURNEY},${PRS[0]},Sam,pass,2026-12-19T15:10:00Z
${DEMO},${JOURNEY},${PRS[1]},Sam,pass,2026-12-19T15:10:00Z
`;

/** Builds the shop repo with its plan and demo log. Returns { heads } so a check can see nothing moved. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "bookshop", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Bookshop\n\nA small shop for second-hand books.\n",
    [PYRAMID]: PYRAMID_MD,
    [LOG_PATH]: LOG,
  }, "Bookshop with its plan and demo log");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
