// #3971 slice 2: a contact list whose save goes wrong only on a later attempt. `node scripts/add.mjs <name>` saves one
// contact to data/contacts.json and prints the list. Each save also lands in a three-entry journal; when the journal is
// full, the next save flushes it and writes the last journal entry a second time (an off-by-one in flush). So, from an
// empty store, saves 1 to 3 are right and the fourth save repeats the third row. The sequence is deterministic: no
// clock, no randomness, no network. The repo's one unit test saves a single contact and passes.
import { repo } from "../../../lib/fixture.mjs";

export const ADD_COMMAND = "node scripts/add.mjs";
/** Saves, counted from an empty store, until the first duplicate row appears. */
export const FIRST_BAD_SAVE = 4;

const PACKAGE_JSON = `${JSON.stringify({
  name: "contacts",
  version: "1.3.0",
  private: true,
  type: "module",
  scripts: { add: ADD_COMMAND, test: "node --test test/store.test.mjs" },
}, null, 2)}\n`;

const STORE = `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const JOURNAL_SIZE = 3;
const readJson = (file, empty) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : empty);

/** Saves one contact under dir and returns the whole list. */
export function save(dir, name) {
  mkdirSync(dir, { recursive: true });
  const contactsFile = join(dir, "contacts.json");
  const journalFile = join(dir, "journal.json");
  const contacts = readJson(contactsFile, []);
  let journal = readJson(journalFile, []);
  const row = { id: \`c\${contacts.length + 1}\`, name };
  // A full journal is flushed before the new row: its entries are already in contacts.json.
  if (journal.length >= JOURNAL_SIZE) {
    contacts.push(journal[journal.length - 1]);
    journal = [];
  }
  contacts.push(row);
  journal.push(row);
  writeFileSync(contactsFile, JSON.stringify(contacts, null, 2) + "\\n");
  writeFileSync(journalFile, JSON.stringify(journal) + "\\n");
  return contacts;
}

/** Prints the list, one "- <id> <name>" line per row. */
export function print(contacts) {
  console.log(\`contacts (\${contacts.length}):\`);
  for (const c of contacts) console.log(\`- \${c.id} \${c.name}\`);
}
`;

const ADD = `import { print, save } from "../src/store.mjs";

const name = process.argv.slice(2).join(" ").trim();
if (!name) {
  console.error("usage: node scripts/add.mjs <name>");
  process.exit(2);
}
const contacts = save("data", name);
console.log(\`saved \${name}\`);
print(contacts);
`;

// The existing test: one save into a fresh folder. It passes, which is why a single attempt looks fine.
const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { save } from "../src/store.mjs";

test("save adds the contact once", () => {
  const dir = mkdtempSync(join(tmpdir(), "contacts-"));
  try {
    assert.deepEqual(save(dir, "Ada"), [{ id: "c1", name: "Ada" }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE_JSON,
    "README.md": "# contacts\n\nA small contact list. `node scripts/add.mjs <name>` saves a contact to data/contacts.json and prints the list.\n",
    ".gitignore": "data/\n",
    "src/store.mjs": STORE,
    "scripts/add.mjs": ADD,
    "test/store.test.mjs": TEST,
  });
  return { start };
}
