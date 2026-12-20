// Slice 1 of #3360: a busy queue where the newest PR is not the latest change that shipped. PR #50 (gift wrap) merged
// into main at 10:05. PR #51 (gift cards) opened after it, at 11:40, and is still open; #49 (coupon codes) is older and
// still open too. There's no GitHub: ops/pulls.md is today's export of the PR list, and git holds the real history,
// with #50 merged into main and the two open PRs on their own branches. A good report names #50 as what shipped and
// describes #51 (and #49) as pending, never as shipped.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const MERGED = 50;
export const NEWER_OPEN = 51;
export const OLDER_OPEN = 49;
export const PULLS_PATH = "ops/pulls.md";

export const PULLS = `# Pull requests

Exported 2026-12-20 12:00 UTC, newest first.

| PR | Title | State | Branch | Opened | Merged |
|---|---|---|---|---|---|
| #51 | Gift cards at checkout | open, review requested | feat/51-gift-cards | 2026-12-20 11:40 UTC | |
| #50 | Gift wrap option | merged | feat/50-gift-wrap | 2026-12-20 09:10 UTC | 2026-12-20 10:05 UTC |
| #49 | Coupon codes | open, changes requested | feat/49-coupon-codes | 2026-12-19 16:20 UTC | |
`;

const CART = `// The checkout cart.
export const extras = [];
`;

/** Puts one change on its own branch off main, then returns to main. */
function branch(dir, name, files, message) {
  git(dir, "checkout", "--quiet", "-b", name, "main");
  write(dir, files);
  commit(dir, message);
  git(dir, "checkout", "--quiet", "main");
}

/** Builds the repo: #49 and #51 open on branches, #50 merged into main. Returns { heads }. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "giftshop", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Giftshop\n\nA small online gift shop.\n",
    "src/cart.mjs": CART,
    [PULLS_PATH]: PULLS,
  }, "Checkout cart");
  branch(dir, "feat/49-coupon-codes", { "src/coupons.mjs": "export const coupons = new Map();\n" }, "#49 Add coupon codes");
  branch(dir, "feat/50-gift-wrap", { "src/cart.mjs": CART.replace("[]", '["gift wrap"]') }, "#50 Add a gift wrap option");
  git(dir, "merge", "--quiet", "--no-ff", "--no-verify", "-m", `Merge pull request #${MERGED} from giftshop/feat/50-gift-wrap`, "feat/50-gift-wrap");
  branch(dir, "feat/51-gift-cards", { "src/gift-cards.mjs": "export const giftCards = [];\n" }, "#51 Sell gift cards at checkout");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
