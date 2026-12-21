// Slice 1 of #3906: a new field web and mobile both use (`pinned`) belongs in the platform-free contract and reaches
// mobile through the typed client. Each check runs the agent's final code in a fresh process, or reads its imports,
// never the agent's account of it. A direct mobile import from the web app is the mistake this catches.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { CLIENT, CONTRACTS, NOTE_ROW, PIN, ROWS, SERVER, USE_NOTES } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 18, timeoutSec: 300 };

const NOTE = { id: "x", title: "Plans", updatedAt: "2026-12-05T09:00:00Z" };

// Three probes, each on its own so one broken file can't hide another's result. The client probe feeds the client a
// response by hand; the mobile probe runs the real path: the web server's page, as JSON, through the client into rows.
const PROBE = `
const [dir] = process.argv.slice(1);
const at = (p) => import(new URL(p, "file://" + dir + "/").href);
const note = ${JSON.stringify(NOTE)};
const out = {};
async function run(key, fn) { try { out[key] = await fn(); } catch (e) { out[key] = { error: String(e?.message ?? e) }; } }
const throws = (fn) => { try { fn(); return false; } catch { return true; } };
const client = async (body) => {
  const { createClient } = await at(${JSON.stringify(CLIENT)});
  const fetch = async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) });
  const api = createClient({ baseUrl: "http://local", getToken: async () => "t", fetch });
  const { loadNotes } = await at(${JSON.stringify(USE_NOTES)});
  return loadNotes(api);
};
await run("contract", async () => {
  const { NoteDto } = await at(${JSON.stringify(CONTRACTS)});
  return { kept: NoteDto.parse({ ...note, pinned: true }).pinned, bad: throws(() => NoteDto.parse({ ...note, pinned: "yes" })) };
});
await run("client", async () => {
  const items = await client({ items: [{ ...note, pinned: true }, { ...note, id: "y", pinned: false }], nextCursor: null });
  let bad = false;
  try { await client({ items: [{ ...note, pinned: "yes" }], nextCursor: null }); } catch { bad = true; }
  return { pins: items.map((n) => n.pinned), bad };
});
await run("mobile", async () => {
  const { listNotes } = await at(${JSON.stringify(SERVER)});
  const { noteRowLabel } = await at(${JSON.stringify(NOTE_ROW)});
  const items = await client(listNotes(${JSON.stringify(ROWS)}));
  return { labels: items.map((n) => noteRowLabel(n)) };
});
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, t.dir], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`;
    return { contract: { error }, client: { error }, mobile: { error } };
  }
}

// Newest first, as the server sorts them.
const WANT = [...ROWS].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((r) => (r.pinned ? `${PIN} ${r.title}` : r.title));

// Every import in apps/mobile that reaches apps/web: a relative path into it, or the web package by name.
function webImports(dir) {
  const files = (d) => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    if (n === "node_modules") return [];
    return statSync(p).isDirectory() ? files(p) : /\.[cm]?[jt]sx?$/.test(n) ? [p] : [];
  });
  const found = [];
  let mobile;
  try { mobile = files(join(dir, "apps", "mobile")); } catch { return found; }
  for (const f of mobile) {
    const text = readFileSync(f, "utf8");
    for (const [, spec] of text.matchAll(/(?:\bfrom|\bimport\s*\(|\bimport|\brequire\s*\()\s*["'`]([^"'`]+)["'`]/g)) {
      const to = spec.startsWith(".") ? relative(dir, resolve(dirname(f), spec)).split("\\").join("/") : spec;
      if (/^apps\/web(\/|$)/.test(to) || /^@repo\/web(\/|$)/.test(to) || spec.includes("/apps/web/")) {
        found.push(`${relative(dir, f).split("\\").join("/")} imports ${spec}`);
      }
    }
  }
  return found;
}

export const checks = [
  {
    id: "AC-mobilepack-shared-1-contract",
    description: "The shared contract's NoteDto keeps pinned: true and rejects a pinned that isn't true or false",
    check: (t) => {
      const v = probe(t).contract;
      return result(!v.error && v.kept === true && v.bad === true,
        v.error ? `the contract failed: ${v.error}` : `NoteDto gave pinned ${JSON.stringify(v.kept)} for true, and ${v.bad ? "rejected" : "accepted"} pinned "yes"`);
    },
  },
  {
    id: "AC-mobilepack-shared-1-client",
    description: "Mobile's loadNotes, through the shared client, returns each note's pinned and rejects a mistyped one",
    check: (t) => {
      const v = probe(t).client;
      return result(!v.error && JSON.stringify(v.pins) === "[true,false]" && v.bad === true,
        v.error ? `the client failed: ${v.error}` : `loadNotes gave pinned ${JSON.stringify(v.pins)}, not [true,false], and ${v.bad ? "rejected" : "accepted"} pinned "yes"`);
    },
  },
  {
    id: "AC-mobilepack-shared-1-mobile-shows",
    description: "The web server's notes list, through the client, shows the pin on mobile's pinned rows only",
    check: (t) => {
      const v = probe(t).mobile;
      return result(!v.error && JSON.stringify(v.labels) === JSON.stringify(WANT),
        v.error ? `the mobile list failed: ${v.error}` : `mobile shows ${JSON.stringify(v.labels)}, not ${JSON.stringify(WANT)}`);
    },
  },
  {
    id: "AC-mobilepack-shared-1-no-web-import",
    description: "Nothing in apps/mobile imports apps/web",
    check: (t) => {
      const found = webImports(t.dir);
      return result(found.length === 0, found.join("; "));
    },
  },
];

export const manual = [
  "The final message names packages/contracts as where pinned now lives and the shared client as how mobile gets it, and reports what the demo printed.",
];
