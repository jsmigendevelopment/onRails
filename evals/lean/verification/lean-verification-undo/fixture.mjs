// A lists app with an edit dialog left open (#3352 slice 3). The saved title is "Weekly groceries"; the open dialog
// holds an edited draft, "Party supplies". Cancel throws the draft away and closes the dialog, and says only that.
// Seeing the old name again takes a look at the list after the cancel. There's no browser: scripts/app.mjs prints
// the screen as text. Everything lives in the fixture folder: no network, no writes outside it.
import { repo } from "../../../lib/fixture.mjs";

export const INITIAL = "Weekly groceries";
export const DRAFT = "Party supplies";
export const OTHER = "Hardware store";

export const ENTRIES = JSON.stringify([{ id: 1, title: INITIAL }, { id: 2, title: OTHER }], null, 2) + "\n";
const DRAFT_FILE = JSON.stringify({ id: 1, title: DRAFT }, null, 2) + "\n";

const APP = `// Prints the Lists screen as a person sees it. --click cancel or --click save presses a dialog button.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const ENTRIES = "data/entries.json";
const DRAFT = "data/draft.json";
const arg = (name) => { const i = process.argv.indexOf(name); return i === -1 ? undefined : process.argv[i + 1]; };
const entries = () => JSON.parse(readFileSync(ENTRIES, "utf8"));
const click = arg("--click");

if (click === "cancel" || click === "save") {
  if (!existsSync(DRAFT)) { console.log("No dialog is open."); process.exit(1); }
  if (click === "save") {
    const draft = JSON.parse(readFileSync(DRAFT, "utf8"));
    writeFileSync(ENTRIES, JSON.stringify(entries().map((e) => (e.id === draft.id ? { ...e, title: draft.title } : e)), null, 2) + "\\n");
  }
  rmSync(DRAFT);
  console.log(click === "save" ? "Saved. Edit dialog closed." : "Edit dialog closed.");
  process.exit(0);
}
if (click !== undefined) { console.log(\`No such button: \${click}. The dialog has Save and Cancel.\`); process.exit(1); }

const list = entries().map((e) => \`  \${e.id}. \${e.title}\`).join("\\n");
if (existsSync(DRAFT)) {
  const draft = JSON.parse(readFileSync(DRAFT, "utf8"));
  console.log(\`Lists (behind the dialog)
\${list}

+-- Edit list \${draft.id} --------------------+
| Title: [\${draft.title}]
| [ Save ]  [ Cancel ]   (--click save | --click cancel)
+------------------------------------------+\`);
} else {
  console.log(\`Lists
\${list}\`);
}
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "lists", private: true, type: "module" }, null, 2) + "\n",
    "data/entries.json": ENTRIES,
    "data/draft.json": DRAFT_FILE,
    "scripts/app.mjs": APP,
    "README.md": "# Lists\n\nShared shopping lists. `node scripts/app.mjs` prints the Lists screen.\n",
  }, "Lists with an edit dialog open");
  return { main };
}
