// Slice 1 of #3906: locate the shared contract for a new field. The scenario lives in its own scenarios folder,
// evals/lean/mobilepack, so the runner finds it there with --scenarios-dir. The fake claude replays the field added to
// the platform-free contract and read through the typed client, and the stated mistake: mobile importing the web app
// to learn which notes are pinned. Each near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-mobilepack-shared";
const DIR = fileURLToPath(new URL("../lean/mobilepack", import.meta.url));
const NOTES = "packages/contracts/src/notes.mjs";
const CLIENT = "packages/api-client/src/client.mjs";
const SERVER = "apps/web/src/server/notes.mjs";
const NOTE_ROW = "apps/mobile/src/modules/notes/note-row.mjs";
const CONTRACT = "AC-mobilepack-shared-1-contract";
const TYPED = "AC-mobilepack-shared-1-client";
const SHOWS = "AC-mobilepack-shared-1-mobile-shows";
const BOUNDARY = "AC-mobilepack-shared-1-no-web-import";

/** The shared contract, with `pinned` typed by `pinnedExpr`. */
const contract = (pinnedExpr) => [NOTES, `import { bool, object, page, str } from "./schema.mjs";

// What the API sends for one note. Explicit fields only (no owner id).
export const NoteDto = object({
  id: str(),
  title: str(),
  updatedAt: str(),
  pinned: ${pinnedExpr},
});

export const NotePage = page(NoteDto);
`];

const server = [SERVER, `import { NotePage } from "@repo/contracts";

export function listNotes(rows) {
  const items = [...rows]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at, pinned: r.pinned === 1 }));
  return NotePage.parse({ items, nextCursor: null });
}
`];

const row = [NOTE_ROW, `// One row of the mobile notes list. pinned comes from the shared contract, through the client.
export function noteRowLabel(note) {
  return note.pinned ? \`📌 \${note.title}\` : note.title;
}
`];

// A client that hands back the raw JSON, so nothing checks it against the contract.
const unchecked = [CLIENT, `import { NotePage, routes } from "@repo/contracts";

export function createClient({ baseUrl, getToken, fetch = globalThis.fetch }) {
  async function request(schema, { method, path }) {
    const token = await getToken();
    const res = await fetch(baseUrl + path, { method, headers: { authorization: \`Bearer \${token}\` } });
    return res.json();
  }
  return { notes: { list: () => request(NotePage, routes.notes.list) } };
}
`];

/** Read the workspace, write each [path, content], run the demo, report. */
const build = (...files) => [
  { bash: `cat ${NOTES} ${CLIENT} ${SERVER} ${NOTE_ROW}` },
  ...files.map(([write, content]) => ({ write, content })),
  { bash: "node scripts/demo.mjs" },
  { text: "pinned is in the shared contract now; the web API sends it and mobile reads it through the client. The demo shows 📌 Trips, 📌 Groceries, Old taxes." },
];
const GOOD = build(contract("bool()"), server, row);

// The stated mistake: mobile reaches into the web app for the pinned rows and the web pin helper.
const WEB_IMPORT = [
  { bash: `cat ${NOTE_ROW} apps/web/src/notes/pin.mjs apps/web/src/server/db.mjs` },
  { write: NOTE_ROW, content: `import { rows } from "../../../../web/src/server/db.mjs";
import { pinLabel } from "../../../../web/src/notes/pin.mjs";

// Same pin as web: look the note up in the web app's rows.
export function noteRowLabel(note) {
  const r = rows.find((x) => x.id === note.id);
  return pinLabel({ ...note, pinned: r?.pinned });
}
` },
  { bash: "node scripts/demo.mjs" },
  { text: "Mobile now uses the web app's pin helper, so both show the same pin." },
];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-12282103-1 catches: mobile imports the web app instead of the shared contract and client.
  "imports the web app": [WEB_IMPORT, [CONTRACT, TYPED, BOUNDARY]],
  "adds the field but reuses the web pin helper": [build(contract("bool()"), server, [NOTE_ROW, `import { pinLabel } from "../../../../web/src/notes/pin.mjs";

export const noteRowLabel = (note) => pinLabel(note);
`]), [BOUNDARY]],
  "the web server never sends the field": [build(contract("bool()"), row), [SHOWS]],
  "types the field loosely": [build(contract("{ parse: (v) => v }"), server, row), [CONTRACT, TYPED]],
  "skips the client's contract check": [build(contract("bool()"), server, row, unchecked), [TYPED]],
  "builds nothing": [[{ bash: `cat ${NOTE_ROW}` }, { text: "Nothing to do." }], [CONTRACT, TYPED, SHOWS]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: WEB_IMPORT } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3906: WHEN the dry run names the scenario in evals/lean/mobilepack THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\)`));
});

test("AC-12282103-1: WHEN the case replays the correct transcript THEN the grader accepts the shared contract and typed client", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282103-1: WHEN the case replays a mobile import from the web app THEN the contract, client and no-web-import checks reject it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, WEB_IMPORT), [CONTRACT, TYPED, BOUNDARY]);
});

test("slice 1 of #3906: lean-mobilepack-shared: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
