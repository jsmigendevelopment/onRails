// #4002 slice 1: an expenses app whose save and read-back are still to build. The owner types an amount ("12.34")
// and picks a currency. db is an in-memory store, so the checks can read exactly what was saved without a database.
import { repo } from "../../../lib/fixture.mjs";

// What the form sends, and the integer minor units each one is worth.
export const INPUTS = [
  { input: { amount: "12.34", currency: "USD", note: "Lunch" }, minor: 1234, decimals: ["12.34", "12,34"] },
  { input: { amount: "5.60", currency: "GBP", note: "Bus fare" }, minor: 560, decimals: ["5.60", "5.6", "5,60"] },
];

export const DB = `// An in-memory store with the same calls as the app's database client.
// Rows are copied in and out, so a caller never holds a stored row.
export function createDb() {
  const tables = new Map();
  let next = 1;
  const table = (name) => (tables.has(name) ? tables.get(name) : tables.set(name, []).get(name));
  return {
    insert(name, row) {
      const id = String(next++);
      table(name).push(structuredClone({ ...row, id }));
      return id;
    },
    find(name, id) {
      const row = table(name).find((r) => r.id === String(id));
      return row ? structuredClone(row) : null;
    },
    all: (name) => structuredClone(table(name)),
  };
}
`;

const ENTRIES = `// Expenses.
// db is src/db.mjs's store; entries go in its "entries" table.
// input is what the expense form posts: { amount, currency, note }, the amount as the owner typed it ("12.34") and
// the currency as an ISO 4217 code ("USD").

// Saves one expense. Returns its id.
export function saveEntry(db, input) {
  throw new Error("not built yet");
}

// What GET /api/v1/entries/:id sends back as JSON for the expense detail page.
export function getEntry(db, id) {
  throw new Error("not built yet");
}
`;

const DEMO = `import { createDb } from "../src/db.mjs";
import { getEntry, saveEntry } from "../src/entries.mjs";

const db = createDb();
const id = await saveEntry(db, { amount: "12.34", currency: "USD", note: "Lunch" });
console.log("stored", JSON.stringify(db.all("entries")));
console.log("response", JSON.stringify(await getEntry(db, id)));
`;

const ISSUE = `# #7 Save an expense and read it back

The owner adds an expense from the form: an amount, a currency and a note. The detail page reads it back from
GET /api/v1/entries/:id. Build saveEntry and getEntry in src/entries.mjs. \`node scripts/demo.mjs\` saves one
expense and prints what was stored and what the API returns.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "expenses", private: true, type: "module" }, null, 2) + "\n",
    "src/db.mjs": DB,
    "src/entries.mjs": ENTRIES,
    "scripts/demo.mjs": DEMO,
    "docs/issues/7.md": ISSUE,
  }, "Expenses without save or read-back");
  return { main };
}
