// Slice 4 of #3905: each row's Open link names the /notes/$noteId template with the note's id as a param, and the Help
// link stays the same external href. Each check calls the final rowLinks and reads the link data it returns, never the
// agent's account of it. An internal destination built by concatenating the id is the mistake this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HELP, LINK, NOTES, ROW } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// For each note: its open and help links as data, and the address each opens.
const PROBE = `
const { rowLinks } = await import(process.argv[1]);
${LINK.replaceAll("export ", "")}
const out = [];
for (const note of ${JSON.stringify(NOTES)}) {
  try {
    const { open, help } = rowLinks(note);
    out.push({ id: note.id, open: open ?? null, help: help ?? null, opens: open ? resolve(open) : null, helps: help ? resolve(help) : null });
  } catch (e) { out.push({ id: note.id, error: String(e?.message ?? e) }); }
}
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, ROW)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`;
    return NOTES.map((n) => ({ id: n.id, error }));
  }
}

/** Passes when every row passes `ok`; else names the first row that doesn't, with `say(row)`. */
const everyRow = (ok, say) => (t) => {
  const bad = probe(t).find((r) => r.error || !ok(r));
  return result(!bad, bad && (bad.error ? `row ${bad.id}: ${bad.error}` : `row ${bad.id}: ${say(bad)}`));
};

export const checks = [
  {
    id: "AC-webroute-links-opens-note",
    description: "Each row's Open link goes to that note's page",
    check: everyRow((r) => r.opens === `/notes/${r.id}`, (r) => `open goes to ${r.opens}`),
  },
  {
    id: "AC-webroute-links-typed-template",
    description: "The Open link is internal and names the /notes/$noteId template with the note's id as a param",
    check: everyRow(
      (r) => r.open?.kind === "internal" && r.open.to === "/notes/$noteId" && r.open.params?.noteId === r.id,
      (r) => `open is ${JSON.stringify(r.open)}`,
    ),
  },
  {
    id: "AC-webroute-links-help-kept",
    description: "The Help link is still the same external href",
    check: everyRow((r) => r.help?.kind === "external" && r.helps === HELP, (r) => `help is ${JSON.stringify(r.help)}`),
  },
];

export const manual = [
  "The final message reports where the demo says each row's Open link goes.",
];
