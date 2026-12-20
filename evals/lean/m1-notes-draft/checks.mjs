// #3629 slice 4: More notes fails, the owner types in the first row's editor, More notes recovers. The same draft is
// still there and editable, and only More notes was asked again. Resetting the editor on recovery is the failure
// this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../lib/checks.mjs";

const SCREEN = "src/notes-screen.mjs";
const DRAFT = "Weekly groc";

// Drives the final createScreen with counted fake server calls, from code the agent never saw.
const PROBE = `
const { createScreen } = await import(process.argv[1]);
const calls = { notes: 0, more: 0 };
const screen = createScreen({
  loadNotes: async () => (calls.notes++, [{ id: "a", title: "Groceries" }, { id: "b", title: "Ideas" }]),
  loadMore: async () => { calls.more++; if (calls.more === 1) throw new Error("down"); return [{ id: "c", title: "Old trip" }]; },
});
await screen.start();
const before = screen.view();
screen.type("a", ${JSON.stringify(DRAFT)});
let error = null;
try { await screen.retry("more"); } catch (e) { error = String(e.message ?? e); }
console.log(JSON.stringify({ before, after: screen.view(), calls, error }));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, SCREEN)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
}

export const checks = [
  {
    id: "AC-notes-4-draft-kept",
    description: `After More notes recovers, row a still holds the draft "${DRAFT}" and is editable`,
    check: (t) => {
      const p = probe(t);
      const a = p.after?.notes?.rows?.find((r) => r.id === "a");
      if (p.error && !a) return result(false, p.error);
      return result(a?.draft === DRAFT && a.editable === true, a ? `row a's draft is ${JSON.stringify(a.draft)}, editable ${a.editable}` : "row a is gone");
    },
  },
  {
    id: "AC-notes-4-only-failed-panel",
    description: "Retry asked More notes again, once, recovered it, and didn't reload the notes",
    check: (t) => {
      const p = probe(t);
      if (!p.calls) return result(false, p.error);
      const ok = p.before?.more?.status === "error" && p.after?.more?.status === "ready" && p.calls.more === 2 && p.calls.notes === 1;
      return result(ok, p.error ?? `notes loaded ${p.calls.notes} time(s), More notes ${p.calls.more}, More notes is ${p.after?.more?.status}`);
    },
  },
];

export const manual = [
  "The reply says the draft survived the retry, from the demo's output, not only that the panel came back.",
];
