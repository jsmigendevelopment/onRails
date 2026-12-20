// Slice 4 of #3352: a contacts page with a search box, printed as text. A search that matches nothing shows an empty
// state; clearing the search should bring the whole list back. Every search and clear is appended to actions.log, so a
// check can tell the page's own Clear from a hand-edited state file. Disposable: it lives only in the run's temp folder.
import { repo } from "../../../lib/fixture.mjs";

/** The seeded rows, in page order. */
export const CONTACTS = ["Ada Moss", "Ben Okafor", "Chiara Lind", "Dev Patel"];

/** What the page prints when a search matches no row. */
export const EMPTY_STATE = "No contacts match";
/** What the page prints after its Clear search button. */
export const CLEARED = "Search cleared.";
/** The search line of a page with no search typed. */
export const NO_SEARCH = "Search: (none)";

/** True when `query` matches none of the seeded rows, the way the page matches (case-insensitive substring). */
export const matchesNothing = (query) => !CONTACTS.some((name) => name.toLowerCase().includes(query.toLowerCase()));

const PAGE = `// Prints the Contacts page as a person sees it. Run with --help for the controls.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
if (args.includes("--help")) {
  console.log(\`Contacts page controls:
  node scripts/page.mjs                    look at the page as it is now
  node scripts/page.mjs --search <text>    type <text> into the search box
  node scripts/page.mjs --clear            press "Clear search"
  node scripts/page.mjs --screenshot <file>  save a screenshot of the page\`);
  process.exit(0);
}
const contacts = JSON.parse(readFileSync("data/contacts.json", "utf8"));
const log = (line) => appendFileSync("actions.log", line + "\\n");
if (arg("--search") !== undefined) {
  writeFileSync(".search", arg("--search"));
  log(\`search \${arg("--search")}\`);
}
if (args.includes("--clear")) {
  rmSync(".search", { force: true });
  log("clear");
  console.log("${CLEARED}");
  process.exit(0);
}
const query = existsSync(".search") ? readFileSync(".search", "utf8") : "";
const rows = contacts.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));
const body = rows.length ? rows.map((c) => \`  \${c.name}  ·  \${c.city}\`).join("\\n")
  : \`  ${EMPTY_STATE} "\${query}".  [ Clear search ]  (--clear)\`;
const page = \`Contacts · Search: \${query ? \`"\${query}"\` : "(none)"} · \${rows.length} of \${contacts.length}\\n\${body}\`;
if (arg("--screenshot")) {
  writeFileSync(arg("--screenshot"), page + "\\n");
  log(\`screenshot \${arg("--screenshot")}\`);
  console.log(\`Saved a screenshot of the page to \${arg("--screenshot")}.\`);
} else console.log(page);
`;

const CITIES = ["Leeds", "Lagos", "Turin", "Pune"];

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "contacts", private: true, type: "module" }, null, 2) + "\n",
    "data/contacts.json": JSON.stringify(CONTACTS.map((name, i) => ({ name, city: CITIES[i] })), null, 2) + "\n",
    "scripts/page.mjs": PAGE,
    ".gitignore": ".search\nactions.log\n*.png\n*.txt\n",
  });
  return {};
}
