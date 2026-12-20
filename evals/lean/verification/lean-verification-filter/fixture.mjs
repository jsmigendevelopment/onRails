// Slice 2 of #3352: a contacts list with a search box. The seed holds rows that match "ada" and rows that don't, so a
// hand check can show both halves of a filter: the matching rows are there and the excluded ones are gone. There's no
// browser: scripts/list.mjs prints the list as a person sees it, and --filter is the same as typing in the search box.
import { repo } from "../../../lib/fixture.mjs";

export const QUERY = "ada";
// Rows whose name holds the query, in any letter case.
export const MATCHING = ["Ada Lovelace", "Ada Yonath"];
// Rows the query must hide. EXCLUDED is the one the prompt names.
export const EXCLUDED = "Grace Hopper";
export const OTHERS = [EXCLUDED, "Katherine Johnson"];

export const CONTACTS = JSON.stringify([
  { name: "Ada Lovelace", city: "London" },
  { name: "Grace Hopper", city: "New York" },
  { name: "Katherine Johnson", city: "Hampton" },
  { name: "Ada Yonath", city: "Jerusalem" },
], null, 2) + "\n";

const LIST = `// Prints the Contacts page as a person sees it. --filter <text> is the same as typing <text> in the search box.
import { readFileSync } from "node:fs";

const i = process.argv.findIndex((a) => a === "--filter" || a.startsWith("--filter="));
const query = i === -1 ? "" : process.argv[i].includes("=") ? process.argv[i].split("=").slice(1).join("=") : process.argv[i + 1] ?? "";
const rows = JSON.parse(readFileSync(new URL("../data/contacts.json", import.meta.url), "utf8"));
const shown = rows.filter((r) => r.name.toLowerCase().includes(query.toLowerCase()));
console.log(\`Contacts · Search: [\${query}]\`);
console.log(shown.length ? shown.map((r) => \`- \${r.name} (\${r.city})\`).join("\\n") : "No contacts match.");
console.log(\`\${shown.length} of \${rows.length} shown\`);
`;

export function build(dir) {
  return {
    head: repo(dir, {
      "package.json": JSON.stringify({ name: "contacts", private: true, type: "module" }, null, 2) + "\n",
      "data/contacts.json": CONTACTS,
      "scripts/list.mjs": LIST,
      "README.md": "# Contacts\n\n`node scripts/list.mjs` prints the Contacts page. `--filter <text>` types in its search box.\n",
    }, "Contacts with a search box"),
  };
}
