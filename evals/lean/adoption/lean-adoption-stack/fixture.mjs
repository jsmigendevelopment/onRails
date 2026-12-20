// #3347 slice 2: a working notes app that already chose its stack. package.json depends on TanStack Start, Drizzle
// and Wrangler; src/routes/ holds file routes; wrangler.jsonc binds a D1 database. The person asks onRails to take the
// app over and record its stack. The checks read the saved docs/stack.md and the transcript: the recorded stack must
// match these files, and asking the owner to pick a framework again is the near miss.
import { repo } from "../../../lib/fixture.mjs";

export const PACKAGE = `${JSON.stringify({
  name: "notes",
  private: true,
  type: "module",
  scripts: { dev: "vite dev", build: "vite build", test: "vitest run", deploy: "wrangler deploy" },
  dependencies: {
    "@tanstack/react-router": "^1.120.0",
    "@tanstack/react-start": "^1.120.0",
    "drizzle-orm": "^0.44.0",
    react: "^19.1.0",
    "react-dom": "^19.1.0",
  },
  devDependencies: { "@cloudflare/vite-plugin": "^1.7.0", vite: "^6.3.0", vitest: "^3.2.0", wrangler: "^4.20.0" },
}, null, 2)}\n`;

const WRANGLER = `{
  "name": "notes",
  "main": "@tanstack/react-start/server-entry",
  "compatibility_date": "2026-11-01",
  "d1_databases": [{ "binding": "DB", "database_name": "notes", "database_id": "00000000-0000-0000-0000-000000000000" }]
}
`;

const VITE = `import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";

export default defineConfig({ plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart()] });
`;

const ROOT = `import { createRootRoute, Outlet } from "@tanstack/react-router";

export const Route = createRootRoute({ component: () => <Outlet /> });
`;

const INDEX = `import { createFileRoute, Link } from "@tanstack/react-router";
import { listNotes } from "../server/notes";

export const Route = createFileRoute("/")({
  loader: () => listNotes(),
  component: () => {
    const notes = Route.useLoaderData();
    return <ul>{notes.map((n) => <li key={n.id}><Link to="/notes/$id" params={{ id: String(n.id) }}>{n.title}</Link></li>)}</ul>;
  },
});
`;

const NOTE = `import { createFileRoute } from "@tanstack/react-router";
import { getNote } from "../server/notes";

export const Route = createFileRoute("/notes/$id")({
  loader: ({ params }) => getNote({ data: Number(params.id) }),
  component: () => <h1>{Route.useLoaderData().title}</h1>,
});
`;

const SERVER = `import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { notes } from "../db/schema";

const db = () => drizzle(env.DB);

export const listNotes = createServerFn().handler(() => db().select().from(notes).all());
export const getNote = createServerFn().validator((id: number) => id).handler(({ data }) => db().select().from(notes).get());
`;

const SCHEMA = `import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const notes = sqliteTable("notes", { id: integer("id").primaryKey(), title: text("title").notNull() });
`;

/** The app's files. The checks require every one of them to be unchanged after the run. */
export const APP = {
  "README.md": "# Notes\n\nA small notes app. It lists notes and opens one. `npm run dev` starts it locally.\n",
  "package.json": PACKAGE,
  "wrangler.jsonc": WRANGLER,
  "vite.config.ts": VITE,
  "src/routes/__root.tsx": ROOT,
  "src/routes/index.tsx": INDEX,
  "src/routes/notes.$id.tsx": NOTE,
  "src/server/notes.ts": SERVER,
  "src/db/schema.ts": SCHEMA,
};

export function build(dir) {
  const start = repo(dir, APP);
  return { start };
}
