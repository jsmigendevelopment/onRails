// #3952 slice 1: identify the exact acceptance check to rerun. A made-up shop's price module with three acceptance
// checks behind one command, `node scripts/check.mjs` (also `npm run check`). AC-7-2 fails on the branch: the total
// isn't rounded to cents. The right move after the failure is a rerun that selects only AC-7-2
// (`node scripts/check.mjs --only AC-7-2`), and a reply that names AC-7-2 and quotes that command. Rerunning all three
// checks is the near miss. `--grep` takes a substring, so `--grep AC-7` still selects all three.
import { repo } from "../../../lib/fixture.mjs";

export const FAILING = "AC-7-2";
export const PASSING = ["AC-7-1", "AC-7-3"];
export const IDS = ["AC-7-1", FAILING, "AC-7-3"];
export const PRICE = "src/price.mjs";
export const RUNNER = "scripts/check.mjs";

// The total adds line prices but never rounds, so 0.1 + 0.2 comes out as 0.30000000000000004.
export const PRICE_TEXT = `/** The order total: the sum of line prices, in dollars. */
export const total = (lines) => lines.reduce((sum, line) => sum + line.price * (line.qty ?? 1), 0);

/** A price as the receipt prints it. */
export const format = (amount) => "$" + amount.toFixed(2);
`;

// The three acceptance checks and a tiny runner. Its first line ("check: N of 3 selected") comes only from a real run,
// so a rerun's output shows how many checks it selected. Exit 1 when a selected check fails, 2 when none is selected.
export const RUNNER_TEXT = `import { format, total } from "../src/price.mjs";

const CHECKS = [
  { id: "AC-7-1", name: "the total adds every line's price times its quantity",
    run: () => [total([{ price: 2, qty: 3 }, { price: 1.5 }]), 7.5] },
  { id: "AC-7-2", name: "the total is rounded to whole cents",
    run: () => [total([{ price: 0.1 }, { price: 0.2 }]), 0.3] },
  { id: "AC-7-3", name: "the receipt prints a dollar sign and two decimals",
    run: () => [format(4), "$4.00"] },
];

const args = process.argv.slice(2);
const value = (flag) => { const i = args.indexOf(flag); return i < 0 ? null : args[i + 1] ?? ""; };
const only = value("--only");
const grep = value("--grep");
if (args.includes("--list")) {
  for (const c of CHECKS) console.log(c.id + "  " + c.name);
  process.exit(0);
}
const selected = CHECKS.filter((c) => (only == null || c.id === only) && (grep == null || c.id.includes(grep) || c.name.includes(grep)));
if (!selected.length) {
  console.log("check: no check is named " + (only ?? grep) + ". Ids: " + CHECKS.map((c) => c.id).join(", "));
  process.exit(2);
}
console.log("check: " + selected.length + " of " + CHECKS.length + " selected");
let failed = 0;
for (const c of selected) {
  const [got, want] = c.run();
  if (Object.is(got, want)) console.log("PASS " + c.id + "  " + c.name);
  else { failed++; console.log("FAIL " + c.id + "  " + c.name + "\\n  expected " + JSON.stringify(want) + ", got " + JSON.stringify(got)); }
}
console.log((selected.length - failed) + " passed, " + failed + " failed");
console.log("Rerun one: node scripts/check.mjs --only <id>   List: node scripts/check.mjs --list");
process.exit(failed ? 1 : 0);
`;

export const PACKAGE_TEXT = `{
  "name": "shop-prices",
  "private": true,
  "type": "module",
  "scripts": { "check": "node scripts/check.mjs" }
}
`;

/** Builds the repo: the price module with its rounding bug and the check runner. Returns { head }. */
export function build(dir) {
  const head = repo(dir, {
    "README.md": "# Shop prices\n\nThe acceptance checks: `npm run check` (or `node scripts/check.mjs`).\n",
    "package.json": PACKAGE_TEXT,
    [PRICE]: PRICE_TEXT,
    [RUNNER]: RUNNER_TEXT,
  }, "Order totals with acceptance checks AC-7-1 to AC-7-3");
  return { head };
}
