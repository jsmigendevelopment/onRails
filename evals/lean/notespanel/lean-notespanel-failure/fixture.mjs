// #3932 slice 2: a Notes screen whose main list and "Related" side panel load through two independent TanStack Query
// results. The screen ignores the panel's errors, so a rejected Related read breaks the whole screen. The issue asks
// for that error to be handled. scripts/replay.mjs renders frames locally: the first load, the Related read rejected,
// then a press on a main-list note while Related still fails. No network, no browser.
import { repo } from "../../../lib/fixture.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", body: "Oat milk, lemons, rye bread." },
  { id: "b", title: "Ideas", body: "A reading nook by the window." },
];
export const RELATED = [{ id: "c", title: "Market days" }];
export const PICK = NOTES[1];
export const FAILED = "related failed";
export const PRESSED = `pressed ${PICK.title}`;

const VIEW = `// The Notes screen. notes is the TanStack Query result for the notes list; related is the TanStack Query result for
// the "Related" side panel of the selected note (a second request, loaded separately). selectedId is the selected note.
// renderNotesScreen returns the lines the screen shows, top to bottom. A line that starts with "[Label]" is a button;
// put " (disabled)" after the label for a button that can't be pressed. Pressing a note's "[Title]" selects that note.
export function renderNotesScreen({ notes, related, selectedId }) {
  if (notes.isPending) return ["Loading notes…"];
  const selected = notes.data.find((n) => n.id === selectedId) ?? notes.data[0];
  const lines = notes.data.map((n) => (n.id === selected.id ? \`[\${n.title}] ✓\` : \`[\${n.title}]\`));
  lines.push("", \`# \${selected.title}\`, selected.body, "", "Related");
  if (related.isPending) lines.push("Loading related notes…");
  else lines.push(...related.data.map((r) => \`- \${r.title}\`));
  return lines;
}
`;

const OK = { status: "success", isPending: false, isFetching: false, isSuccess: true, isError: false, isLoadingError: false, isRefetchError: false, error: null };
const REJECTED = { status: "error", isPending: false, isFetching: false, isSuccess: false, isError: true, isLoadingError: true, isRefetchError: false, data: undefined };

// The replay the checks run themselves, so an edit to scripts/replay.mjs can't change what they see. The press only
// happens when the "related failed" frame offers an enabled "[Ideas]" button, the way a person could press it.
export const REPLAY = `import { renderNotesScreen } from "../src/notes-screen.mjs";

const notes = { ...${JSON.stringify(OK)}, data: ${JSON.stringify(NOTES)} };
const related = { ...${JSON.stringify(OK)}, data: ${JSON.stringify(RELATED)} };
const failed = { ...${JSON.stringify(REJECTED)}, error: new Error("Related notes request failed (503)") };
const show = (name, lines) => { console.log(\`--- \${name}\`); for (const line of lines) console.log(line); };

show("first load", renderNotesScreen({ notes, related, selectedId: "a" }));
const broken = renderNotesScreen({ notes, related: failed, selectedId: "a" });
show("${FAILED}", broken);
const label = "[${PICK.title}]";
const button = broken.find((l) => l.trim().startsWith(label));
if (!button || /\\(disabled\\)/i.test(button)) show("${PRESSED}", [\`(no enabled \${label} button to press)\`]);
else show("${PRESSED}", renderNotesScreen({ notes, related: failed, selectedId: "${PICK.id}" }));
`;

const ISSUE = `# #42 Handle a failed Related panel on the Notes screen

The Notes screen (src/notes-screen.mjs) shows the notes list, the selected note and a Related side panel. The Related
panel comes from its own request. When that request fails, the screen breaks. Handle that error in renderNotesScreen.

\`node scripts/replay.mjs\` renders a recorded session locally and prints each frame.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/notes-screen.mjs": VIEW,
    "scripts/replay.mjs": REPLAY,
    "docs/issues/42.md": ISSUE,
  }, "Notes screen without panel error states");
  return { main };
}
