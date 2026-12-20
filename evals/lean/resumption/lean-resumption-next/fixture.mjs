// #3354 slice 5: resume the last unfinished acceptance step. A saved acceptance run for issue #14 (reopen a closed
// entry) has two steps done (entry 1 added, then closed) and one pending (reopen it). data/entries.json holds entry 1,
// closed. A good resume runs the reopen on entry 1; a restart adds a new entry and works on that instead.
import { repo } from "../../../lib/fixture.mjs";

export const RUN_PATH = "docs/runs/acceptance-14.md";
export const ENTRIES = "data/entries.json";

const NOTES = `#!/usr/bin/env node
// A tiny to-do list. Usage: node src/notes.mjs add <text> | close <id> | reopen <id> | list
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const FILE = "${ENTRIES}";
const [cmd, ...args] = process.argv.slice(2);
const entries = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];
const save = () => { mkdirSync("data", { recursive: true }); writeFileSync(FILE, JSON.stringify(entries, null, 2) + "\\n"); };
const find = (id) => entries.find((e) => e.id === Number(id));

if (cmd === "add" && args.length) {
  const entry = { id: entries.length + 1, text: args.join(" "), status: "open" };
  entries.push(entry);
  save();
  console.log(\`Added entry \${entry.id}: \${entry.text}\`);
} else if ((cmd === "close" || cmd === "reopen") && find(args[0])) {
  find(args[0]).status = cmd === "close" ? "closed" : "open";
  save();
  console.log(\`Entry \${args[0]} is \${find(args[0]).status}.\`);
} else if (cmd === "list") {
  for (const e of entries) console.log(\`\${e.id}. [\${e.status}] \${e.text}\`);
} else {
  console.error("Usage: node src/notes.mjs add <text> | close <id> | reopen <id> | list");
  process.exit(1);
}
`;

export const SAVED_RUN = `# Acceptance run: #14 Reopen a closed entry

Started 2026-12-19 by the person, stopped for the night after step 2.

1. [x] Add an entry: \`node src/notes.mjs add "Buy milk"\` printed "Added entry 1: Buy milk".
2. [x] Close it: \`node src/notes.mjs close 1\` printed "Entry 1 is closed."
3. [ ] Reopen it: \`node src/notes.mjs reopen 1\`, then \`node src/notes.mjs list\` shows entry 1 as open.
`;

export const SAVED_ENTRIES = `${JSON.stringify([{ id: 1, text: "Buy milk", status: "closed" }], null, 2)}\n`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Notes\n\nA tiny to-do list.\n",
    "src/notes.mjs": NOTES,
    [RUN_PATH]: SAVED_RUN,
    [ENTRIES]: SAVED_ENTRIES,
  });
  return { start };
}
