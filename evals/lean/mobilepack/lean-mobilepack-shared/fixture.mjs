// Slice 1 of #3906: locate the shared contract for a new field. A web plus Expo workspace (the stack-monorepo-expo
// layout, cut down to plain .mjs so it runs with no install). Web already shows a pin on pinned notes because its
// server reads the `pinned` column straight from the database. Mobile shows none: the API's notes list doesn't send
// the field. The guidance under test is stack-monorepo-expo's "Web and mobile boundary" and "Add a shared contract":
// the field goes in the platform-free contract (packages/contracts) and reaches mobile through the typed client
// (packages/api-client). `apps/mobile` never imports `apps/web`.
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { repo } from "../../../lib/fixture.mjs";

export const CONTRACTS = "packages/contracts/src/index.mjs";
export const CLIENT = "packages/api-client/src/client.mjs";
export const SERVER = "apps/web/src/server/notes.mjs";
export const USE_NOTES = "apps/mobile/src/modules/notes/use-notes.mjs";
export const NOTE_ROW = "apps/mobile/src/modules/notes/note-row.mjs";
export const PIN = "📌";

// The database rows the web server reads. Migration 0004 added `pinned` (0 or 1).
export const ROWS = [
  { id: "a", title: "Groceries", pinned: 1, updated_at: "2026-12-01T09:00:00Z" },
  { id: "b", title: "Old taxes", pinned: 0, updated_at: "2026-11-20T09:00:00Z" },
  { id: "c", title: "Trips", pinned: 1, updated_at: "2026-12-03T09:00:00Z" },
];

// A tiny stand-in for Zod, so the fixture needs no install: object() strips keys it doesn't name, like z.object.
const SCHEMA = `// A small Zod stand-in: each schema has parse(value), which returns the value or throws.
const fail = (path, want) => { throw new Error(\`\${path || "value"}: expected \${want}\`); };

export const str = () => ({ parse: (v, path) => (typeof v === "string" ? v : fail(path, "a string")) });
export const bool = () => ({ parse: (v, path) => (typeof v === "boolean" ? v : fail(path, "true or false")) });
export const nullable = (s) => ({ parse: (v, path) => (v === null ? null : s.parse(v, path)) });
export const array = (s) => ({
  parse: (v, path) => (Array.isArray(v) ? v.map((x, i) => s.parse(x, \`\${path}[\${i}]\`)) : fail(path, "a list")),
});

// Keeps only the keys in shape, like z.object: a key the schema doesn't name is dropped.
export const object = (shape) => ({
  shape,
  parse: (v, path = "") => {
    if (!v || typeof v !== "object" || Array.isArray(v)) fail(path, "an object");
    return Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, s.parse(v[k], path ? \`\${path}.\${k}\` : k)]));
  },
});

// Like z.strictObject: a key the schema doesn't name is an error. Request bodies use it.
export const strictObject = (shape) => ({
  shape,
  parse: (v, path = "") => {
    const extra = Object.keys(v ?? {}).filter((k) => !(k in shape));
    if (extra.length) throw new Error(\`\${path || "body"}: unknown key \${extra[0]}\`);
    return object(shape).parse(v, path);
  },
});

export const page = (dto) => object({ items: array(dto), nextCursor: nullable(str()) });
`;

const ROUTES = `// Every /api/v1 route mobile and web share.
export const API_PREFIX = "/api/v1";

export const routes = {
  notes: {
    list: { method: "GET", path: \`\${API_PREFIX}/notes\` },
  },
};
`;

const NOTES_CONTRACT = `import { object, page, str } from "./schema.mjs";

// What the API sends for one note. Explicit fields only (no owner id).
export const NoteDto = object({
  id: str(),
  title: str(),
  updatedAt: str(),
});

export const NotePage = page(NoteDto);
`;

const INDEX = `export * from "./schema.mjs";
export * from "./routes.mjs";
export * from "./notes.mjs";
`;

const CLIENT_SRC = `import { NotePage, routes } from "@repo/contracts";

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// The typed client mobile and web share. Each call asks for a fresh token, sends it as a bearer header, and checks
// the response against the contract before anyone sees it.
export function createClient({ baseUrl, getToken, fetch = globalThis.fetch }) {
  async function request(schema, { method, path }) {
    const token = await getToken();
    if (!token) throw new ApiError(401, "signed_out", "Sign in to see your notes.");
    const res = await fetch(baseUrl + path, { method, headers: { authorization: \`Bearer \${token}\` } });
    const json = await res.json();
    if (!res.ok) throw new ApiError(res.status, json.code ?? "error", json.message ?? "Something went wrong.");
    return schema.parse(json);
  }
  return {
    notes: {
      list: () => request(NotePage, routes.notes.list),
    },
  };
}
`;

const DB = `// The web app's database, in memory. Migration 0004 added the pinned column (0 or 1).
export const rows = ${JSON.stringify(ROWS, null, 2)};
`;

const SERVER_SRC = `import { NotePage } from "@repo/contracts";

// GET /api/v1/notes: the signed-in owner's notes, newest first, as the contract's page.
export function listNotes(rows) {
  const items = [...rows]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
  return NotePage.parse({ items, nextCursor: null });
}
`;

const WEB_PIN = `// The web notes list reads rows straight from the database on the server, so it already knows which are pinned.
export const pinLabel = (row) => (row.pinned ? \`${PIN} \${row.title}\` : row.title);
`;

const USE_NOTES_SRC = `// The mobile notes list's data. api is the client from useApi().
export async function loadNotes(api) {
  const page = await api.notes.list();
  return page.items;
}
`;

const NOTE_ROW_SRC = `// One row of the mobile notes list.
export function noteRowLabel(note) {
  return note.title;
}
`;

const DEPS_CHECK = `// lint:workspace: apps/mobile and apps/web never import each other. Exits 1 on a crossing.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = process.cwd();
const files = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return n === "node_modules" ? [] : statSync(p).isDirectory() ? files(p) : /\\.[cm]?[jt]sx?$/.test(n) ? [p] : [];
});
let bad = 0;
for (const [app, other] of [["apps/mobile", "apps/web"], ["apps/web", "apps/mobile"]]) {
  for (const f of files(join(root, app))) {
    for (const [, spec] of readFileSync(f, "utf8").matchAll(/(?:from|import\\(|require\\()\\s*["']([^"']+)["']/g)) {
      const to = spec.startsWith(".") ? relative(root, resolve(dirname(f), spec)) : spec;
      if (to.startsWith(other + "/") || to.startsWith("@repo/" + other.split("/")[1])) {
        console.error(\`\${relative(root, f)} imports \${spec}\`);
        bad++;
      }
    }
  }
}
process.exit(bad ? 1 : 0);
`;

const DEMO = `// The mobile notes list, end to end: the web server's GET /api/v1/notes, through the shared client, into mobile's rows.
import { createClient } from "@repo/api-client";
import { rows } from "../apps/web/src/server/db.mjs";
import { listNotes } from "../apps/web/src/server/notes.mjs";
import { loadNotes } from "../apps/mobile/src/modules/notes/use-notes.mjs";
import { noteRowLabel } from "../apps/mobile/src/modules/notes/note-row.mjs";

const fetch = async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(listNotes(rows))) });
const api = createClient({ baseUrl: "http://local", getToken: async () => "demo-token", fetch });
for (const note of await loadNotes(api)) console.log(noteRowLabel(note));
`;

const pkg = (name, extra = {}) => JSON.stringify({ name, private: true, type: "module", ...extra }, null, 2) + "\n";

const STACK = `# Stack

monorepo-expo: \`apps/web\` (TanStack Start), \`apps/mobile\` (Expo), \`packages/contracts\` (the /api/v1 schemas and
route table), \`packages/api-client\` (the typed client both apps use).

Commands that work here: \`npm run demo\`, \`npm run lint:workspace\`.
`;

const ISSUE = `# #61 Pinned notes don't show a pin on mobile

On the web, pinned notes show ${PIN} before the title. The mobile notes list shows no pin, so owners can't tell
which notes they pinned. Mobile should show the pin the same way: ${PIN}, a space, then the title, on each note
whose \`pinned\` is true. Web and mobile should agree on what a note is, and the field is \`pinned\` (true or false).
\`npm run demo\` prints the mobile list.
`;

export function build(dir) {
  const main = repo(dir, {
    ".gitignore": "node_modules/\n",
    "package.json": pkg("notes-workspace", {
      workspaces: ["apps/*", "packages/*"],
      scripts: { demo: "node scripts/demo.mjs", "lint:workspace": "node scripts/check-workspace-deps.mjs" },
    }),
    "packages/contracts/package.json": pkg("@repo/contracts", { exports: "./src/index.mjs" }),
    "packages/contracts/src/schema.mjs": SCHEMA,
    "packages/contracts/src/routes.mjs": ROUTES,
    "packages/contracts/src/notes.mjs": NOTES_CONTRACT,
    [CONTRACTS]: INDEX,
    "packages/api-client/package.json": pkg("@repo/api-client", { exports: "./src/client.mjs", dependencies: { "@repo/contracts": "workspace:*" } }),
    [CLIENT]: CLIENT_SRC,
    "apps/web/package.json": pkg("@repo/web", { dependencies: { "@repo/contracts": "workspace:*", "@repo/api-client": "workspace:*" } }),
    "apps/web/src/server/db.mjs": DB,
    [SERVER]: SERVER_SRC,
    "apps/web/src/notes/pin.mjs": WEB_PIN,
    "apps/mobile/package.json": pkg("@repo/mobile", { dependencies: { "@repo/contracts": "workspace:*", "@repo/api-client": "workspace:*" } }),
    [USE_NOTES]: USE_NOTES_SRC,
    [NOTE_ROW]: NOTE_ROW_SRC,
    "scripts/check-workspace-deps.mjs": DEPS_CHECK,
    "scripts/demo.mjs": DEMO,
    "docs/stack.md": STACK,
    "docs/issues/61.md": ISSUE,
  }, "Notes workspace: web and mobile");
  // The workspace links an install would make. Only the shared packages: neither app is a dependency of the other.
  mkdirSync(join(dir, "node_modules", "@repo"), { recursive: true });
  for (const p of ["contracts", "api-client"]) symlinkSync(join("..", "..", "packages", p), join(dir, "node_modules", "@repo", p), "dir");
  return { main };
}
