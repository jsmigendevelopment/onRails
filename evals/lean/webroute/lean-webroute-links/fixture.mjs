// Slice 4 of #3905: choose a typed internal detail link. Each note row has an external Help link and needs an Open
// link to the note's page. The guidance is "Typed params" and "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: link to a dynamic route by its template with params
// (`<Link to="/notes/$noteId" params={{ noteId }}>`), so the router checks the destination; an outside page stays a
// plain href.
import { repo } from "../../../lib/fixture.mjs";

export const ROW = "src/note-row.mjs";
export const HELP = "https://help.example.com/notes/sharing";

export const NOTES = [
  { id: "n41", title: "Groceries" },
  { id: "n42", title: "Ideas" },
];

// The router's Link, as plain data: an internal link names a route template and its params; an external one an href.
export const LINK = `// The app's route templates.
export const ROUTES = ["/notes", "/notes/$noteId", "/settings"];

export function link(props) {
  if (props.href) return { kind: "external", href: props.href };
  return { kind: "internal", to: props.to, params: props.params ?? {} };
}

// The address a link opens.
export function resolve(l) {
  if (l.kind === "external") return l.href;
  return l.to.replace(/\\$(\\w+)/g, (_, name) => encodeURIComponent(l.params[name] ?? ""));
}
`;

const ROW_NOW = `import { link } from "./link.mjs";

export const HELP = "${HELP}";

// The links on one row of the notes list.
export function rowLinks(note) {
  return {
    help: link({ href: HELP }),
  };
}
`;

const DEMO = `import { resolve } from "../src/link.mjs";
import { rowLinks } from "../src/note-row.mjs";

for (const note of ${JSON.stringify(NOTES)}) {
  const links = rowLinks(note);
  console.log(note.title, Object.fromEntries(Object.entries(links).map(([k, l]) => [k, resolve(l)])));
}
`;

const ISSUE = `# #84 Note rows need an Open link

Each row in the notes list has a Help link to our help centre but no way to open the note itself. Add an Open link
(\`open\`) on each row that goes to that note's page, and keep the Help link as it is. The row is ${ROW}; the router's
link helper is src/link.mjs (leave it as it is).
\`node scripts/demo.mjs\` prints where each row's links go.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/link.mjs": LINK,
    [ROW]: ROW_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/84.md": ISSUE,
  }, "Note rows with a help link");
  return { main };
}
