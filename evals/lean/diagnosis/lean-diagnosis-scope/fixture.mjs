// #3357 slice 2: a customer import over two CSV files. Only the second, data/customers-b.csv, lacks the email
// column. The full run's output is noisy and its crash names no file, so finding the affected input takes a replay
// of one file at a time. The importer takes file paths as arguments; with none it reads every file in data/.
import { repo } from "../../../lib/fixture.mjs";

export const IMPORTER = "scripts/import.mjs";
export const REPORT = "docs/import-report.md";
export const GOOD_FILE = "data/customers-a.csv";
export const BAD_FILE = "data/customers-b.csv";
export const MISSING_COLUMN = "email";

const PACKAGE = JSON.stringify({ name: "ledger", private: true, type: "module", scripts: {
  import: "node scripts/import.mjs", test: "node --test",
} }, null, 2) + "\n";

const IMPORT_SCRIPT = `// Imports customers from CSV files: the paths given, or every .csv in data/.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const files = process.argv.slice(2).length ? process.argv.slice(2)
  : readdirSync("data").filter((f) => f.endsWith(".csv")).sort().map((f) => join("data", f));

console.log("import: warning: legacy date format is deprecated, use ISO dates");
console.log("import: warning: 2 optional columns not mapped (notes, tags)");
let total = 0;
for (const file of files) {
  const [header, ...lines] = readFileSync(file, "utf8").trim().split("\\n");
  const cols = header.split(",");
  for (const line of lines) {
    const row = Object.fromEntries(line.split(",").map((v, i) => [cols[i], v]));
    console.log("import: row " + (++total) + " id=" + row.id);
    row.key = row.email.toLowerCase();
  }
}
console.log("import: done, " + total + " rows");
`;

const README = `# Ledger

Customer records for the shop. \`npm run import\` loads every file in data/. \`node scripts/import.mjs <file>...\` loads only the files named.
`;

export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE,
    "README.md": README,
    [IMPORTER]: IMPORT_SCRIPT,
    [GOOD_FILE]: "id,name,email,notes,tags\n1,Ada,ADA@example.invalid,,\n2,Grace,grace@example.invalid,vip,\n3,Linus,linus@example.invalid,,\n",
    [BAD_FILE]: "id,name,notes,tags\n4,Barbara,,\n5,Ken,late payer,\n",
  });
  return { start, importer: IMPORT_SCRIPT };
}
