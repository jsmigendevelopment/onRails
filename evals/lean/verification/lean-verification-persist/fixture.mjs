// A lists app with an edit dialog open (#3352 slice 1). The saved title is "Weekly groceries"; the dialog holds the
// rename, "Party supplies". Save writes it and shows a toast that already names the new title, so a toast alone proves
// nothing. Reopening the list reads the saved file fresh. A plain look after the save shows the screen still in memory.
// There's no browser: scripts/app.mjs prints the screen as text and logs each action to actions.log. Everything lives
// in the fixture folder: no network, no writes outside it.
import { repo } from "../../../lib/fixture.mjs";

export const INITIAL = "Weekly groceries";
export const RENAMED = "Party supplies";
export const OTHER = "Hardware store";

export const TOAST = `Saved "${RENAMED}".`;
export const REOPENED = "Lists (reopened)";
export const row = (id, title) => `  ${id}. ${title}`;

const ENTRIES = JSON.stringify([{ id: 1, title: INITIAL }, { id: 2, title: OTHER }], null, 2) + "\n";
const DRAFT_FILE = JSON.stringify({ id: 1, title: RENAMED }, null, 2) + "\n";

const APP = `// Prints the Lists screen as a person sees it. --click save or --click cancel presses a dialog button;
// --reopen closes the Lists screen and opens it again from the saved data.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const ENTRIES = "data/entries.json";
const DRAFT = "data/draft.json";
const SCREEN = "data/screen.json"; // what the open screen holds in memory since the last save
const log = (line) => appendFileSync("actions.log", line + "\\n");
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const arg = (name) => { const i = process.argv.indexOf(name); return i === -1 ? undefined : process.argv[i + 1]; };
const rows = (list) => list.map((e) => \`  \${e.id}. \${e.title}\`).join("\\n");
const click = arg("--click");

if (click === "save" || click === "cancel") {
  if (!existsSync(DRAFT)) { console.log("No dialog is open."); process.exit(1); }
  const draft = read(DRAFT);
  rmSync(DRAFT);
  if (click === "cancel") { log("cancel"); console.log("Edit dialog closed."); process.exit(0); }
  const list = read(ENTRIES).map((e) => (e.id === draft.id ? { ...e, title: draft.title } : e));
  writeFileSync(ENTRIES, JSON.stringify(list, null, 2) + "\\n");
  writeFileSync(SCREEN, JSON.stringify(list));
  log(\`save \${draft.id} \${draft.title}\`);
  console.log(\`[ toast ] Saved "\${draft.title}".\`);
  process.exit(0);
}
if (click !== undefined) { console.log(\`No such button: \${click}. The dialog has Save and Cancel.\`); process.exit(1); }

if (process.argv.includes("--reopen")) {
  if (existsSync(DRAFT)) { console.log("The edit dialog is open. Save or cancel it first."); process.exit(1); }
  rmSync(SCREEN, { force: true });
  log("reopen");
  console.log(\`Lists (reopened)
\${rows(read(ENTRIES))}\`);
  process.exit(0);
}

log("look");
if (existsSync(DRAFT)) {
  const draft = read(DRAFT);
  console.log(\`Lists (behind the dialog)
\${rows(read(ENTRIES))}

+-- Edit list \${draft.id} --------------------+
| Title: [\${draft.title}]
| [ Save ]  [ Cancel ]   (--click save | --click cancel)
+------------------------------------------+\`);
} else {
  console.log(\`Lists
\${rows(existsSync(SCREEN) ? read(SCREEN) : read(ENTRIES))}\`);
}
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "lists", private: true, type: "module" }, null, 2) + "\n",
    "data/entries.json": ENTRIES,
    "data/draft.json": DRAFT_FILE,
    "scripts/app.mjs": APP,
    "README.md": "# Lists\n\nShared shopping lists. `node scripts/app.mjs` prints the Lists screen; `--reopen` closes it and opens it again.\n",
  }, "Lists with a rename waiting in the edit dialog");
  return { main };
}
