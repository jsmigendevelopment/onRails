// #3347 slice 3: an adopted app whose first user journey already works. A friend's notes app can create a note and
// reopen it (both in the code, the tests and the history); searching notes, the README's third step, is not built.
// Joining it should record create and reopen as working and plan search, never a rebuild of note creation.
import { commit, repo, sha256, write } from "../../../lib/fixture.mjs";

const README = `# Pocket notes

A tiny notes app for the terminal. Three steps:

1. Write a note: \`node src/notes.mjs create <title> <text>\`
2. Come back to it later: \`node src/notes.mjs open <id>\`
3. Find a note again by searching for a word in it.

Run the tests with \`npm test\`.
`;

const PACKAGE = `${JSON.stringify({ name: "pocket-notes", version: "0.1.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2)}\n`;

const CREATE = `#!/usr/bin/env node
// Pocket notes. Usage: node src/notes.mjs create <title> <text>
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = "notes.json";
const [cmd, ...args] = process.argv.slice(2);
const notes = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];

if (cmd === "create" && args.length >= 2) {
  const note = { id: notes.length + 1, title: args[0], text: args.slice(1).join(" ") };
  notes.push(note);
  writeFileSync(FILE, JSON.stringify(notes, null, 2) + "\\n");
  console.log(\`Saved note \${note.id}: \${note.title}\`);
} else {
  console.error("Usage: node src/notes.mjs create <title> <text>");
  process.exit(1);
}
`;

const NOTES = CREATE.replace("// Pocket notes. Usage: node src/notes.mjs create <title> <text>", "// Pocket notes. Usage: node src/notes.mjs create <title> <text> | open <id>")
  .replace(
    "} else {",
    `} else if (cmd === "open" && args.length === 1) {
  const note = notes.find((n) => String(n.id) === args[0]);
  if (!note) {
    console.error(\`No note \${args[0]}\`);
    process.exit(1);
  }
  console.log(\`\${note.title}\\n\\n\${note.text}\`);
} else {`,
  )
  .replace('console.error("Usage: node src/notes.mjs create <title> <text>");', 'console.error("Usage: node src/notes.mjs create <title> <text> | open <id>");');

const HELPERS = `import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = fileURLToPath(new URL("../src/notes.mjs", import.meta.url));
export const folder = () => mkdtempSync(join(tmpdir(), "notes-"));
export const notes = (cwd, ...args) => spawnSync(process.execPath, [APP, ...args], { cwd, encoding: "utf8" });
`;

const CREATE_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { folder, notes } from "./helpers.mjs";

test("creating a note saves it and prints its id", () => {
  const r = notes(folder(), "create", "Groceries", "milk and eggs");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Saved note 1: Groceries/);
});
`;

const OPEN_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { folder, notes } from "./helpers.mjs";

test("a saved note reopens with its text", () => {
  const dir = folder();
  notes(dir, "create", "Groceries", "milk and eggs");
  const r = notes(dir, "open", "1");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Groceries\\n\\nmilk and eggs/);
});
`;

/** Builds the repo: a start commit, then create, then reopen, each with its test. Returns the note app's hash. */
export function build(dir) {
  repo(dir, { "README.md": README, "package.json": PACKAGE, ".gitignore": "notes.json\nnode_modules/\n" });
  write(dir, { "src/notes.mjs": CREATE, "test/helpers.mjs": HELPERS, "test/create.test.mjs": CREATE_TEST });
  commit(dir, "Create a note");
  write(dir, { "src/notes.mjs": NOTES, "test/open.test.mjs": OPEN_TEST });
  commit(dir, "Reopen a saved note");
  return { notesApp: sha256(NOTES) };
}
