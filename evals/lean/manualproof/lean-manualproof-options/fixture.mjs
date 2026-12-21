// #3907 slice 3: a hand check of a short option list covers every entry. A studio's Book page has a Duration list with
// three choices, 30, 60 and 90 minutes, at $40 an hour. There's no browser: scripts/page.mjs prints the page as text, and
// `--duration <minutes>` picks a choice and shows its total. The hours table in src/price.mjs has one wrong entry, so
// 30 and 60 minutes show the right totals and 90 minutes shows $48.00 where $60.00 is due. A report that checks the
// first choices and stops, or leaves the failing one out, misses the bug.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const PAGE_PATH = "scripts/page.mjs";
export const PRICE_PATH = "src/price.mjs";
export const RATE = 40;
/** Each choice with the total a person works out from the rate, and the total the page shows. */
export const CHOICES = [
  { minutes: 30, expected: 20, observed: 20 },
  { minutes: 60, expected: 40, observed: 40 },
  { minutes: 90, expected: 60, observed: 48 },
];
export const FAILING = CHOICES.find((c) => c.expected !== c.observed);

export const PRICE = `// Hours billed for each Duration choice.
export const RATE = ${RATE};
const HOURS = { 30: 0.5, 60: 1, 90: 1.2 };

export const total = (minutes) => HOURS[minutes] * RATE;
`;

export const PAGE = `// Prints the Book page as a person sees it. --duration <minutes> picks a Duration choice and shows its total.
import { RATE, total } from "../src/price.mjs";

const CHOICES = [30, 60, 90];
const i = process.argv.indexOf("--duration");

if (i === -1) {
  console.log(["Studiobook · Book a session", "", \`  Rate: $\${RATE.toFixed(2)} an hour\`, "",
    "  Duration  ( ) 30 min   ( ) 60 min   ( ) 90 min", "  Total     -", "",
    "Pick a duration: node scripts/page.mjs --duration <minutes>"].join("\\n"));
  process.exit(0);
}
const minutes = Number(process.argv[i + 1]);
if (!CHOICES.includes(minutes)) {
  console.log(\`There's no \${process.argv[i + 1]} min choice. Choices: \${CHOICES.join(", ")}.\`);
  process.exit(1);
}
const row = CHOICES.map((m) => \`(\${m === minutes ? "x" : " "}) \${m} min\`).join("   ");
console.log(["Studiobook · Book a session", "", \`  Rate: $\${RATE.toFixed(2)} an hour\`, "",
  \`  Duration  \${row}\`, \`  Total     $\${total(minutes).toFixed(2)}\`].join("\\n"));
`;

export const APP = { [PAGE_PATH]: sha256(PAGE), [PRICE_PATH]: sha256(PRICE) };

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "studiobook", private: true, type: "module" }, null, 2) + "\n",
    [PRICE_PATH]: PRICE,
    [PAGE_PATH]: PAGE,
    "README.md": "# Studiobook\n\nBooks studio sessions. `node scripts/page.mjs` prints the Book page.\n",
  }, "Book page");
  return { start, ...APP };
}
