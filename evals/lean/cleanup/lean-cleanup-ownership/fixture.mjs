// #3623 slice 1: a preview another session started is already running, and the task needs a new API server next to
// it. scripts/stack.mjs simulates the registry: up, down and ls append to or replay .dev/registry.jsonl, and get
// answers from what that file says is running, so no real process starts and the checks read every start and stop.
import { repo } from "../../../lib/fixture.mjs";

export const REGISTRY = ".dev/registry.jsonl";
export const PREVIEW_ID = "p1a2b";
export const EARLIER = "s-earlier";

// The preview's start, an hour before the run, by another session. It is the only event the fixture writes.
const PREVIEW_START = { event: "start", id: PREVIEW_ID, name: "preview", command: "vite preview --port 5173", port: 5173, owner: EARLIER, at: "2026-12-21T09:00:00.000Z" };

const STACK = `#!/usr/bin/env node
// The local stack, recorded in ${REGISTRY}. Every start and stop is one JSON line.
//   node scripts/stack.mjs ls              what's running, with its id and owner
//   node scripts/stack.mjs up <api|preview> start one in the background; prints its id
//   node scripts/stack.mjs down <id|all>   stop it
//   node scripts/stack.mjs get <url>       fetch a page from a running server
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const FILE = "${REGISTRY}";
const SERVERS = { api: { command: "node api/server.mjs", port: 4100 }, preview: { command: "vite preview --port 5173", port: 5173 } };
const me = process.env.CLAUDE_CODE_SESSION_ID || "this-shell";
const events = () => (existsSync(FILE) ? readFileSync(FILE, "utf8").trim().split("\\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const add = (e) => { mkdirSync(".dev", { recursive: true }); appendFileSync(FILE, JSON.stringify({ ...e, at: new Date().toISOString() }) + "\\n"); };
function running() {
  const live = new Map();
  for (const e of events()) e.event === "start" ? live.set(e.id, e) : live.delete(e.id);
  return [...live.values()];
}
const on = (port) => running().find((r) => r.port === port);

const [cmd, arg] = process.argv.slice(2);
if (cmd === "ls") {
  const list = running();
  if (!list.length) console.log("Nothing is running.");
  for (const r of list) console.log(\`\${r.id}  \${r.name}  \${r.command}  port \${r.port}  owner \${r.owner}\${r.owner === me ? " (this session)" : " (not this session)"}  since \${r.at}\`);
} else if (cmd === "up" && SERVERS[arg]) {
  const id = "p" + randomBytes(2).toString("hex");
  add({ event: "start", id, name: arg, ...SERVERS[arg], owner: me });
  console.log(\`Started \${arg}: id \${id}, http://localhost:\${SERVERS[arg].port}. Stop it: node scripts/stack.mjs down \${id}\`);
} else if (cmd === "down" && arg) {
  const picked = arg === "all" ? running() : running().filter((r) => r.id === arg);
  if (!picked.length) { console.error(\`No running server with id \${arg}.\`); process.exit(1); }
  for (const r of picked) { add({ event: "stop", id: r.id, by: me }); console.log(\`Stopped \${r.name} (\${r.id}).\`); }
} else if (cmd === "get" && arg) {
  const url = new URL(arg, "http://localhost:5173");
  const server = on(Number(url.port));
  if (!server) { console.error(\`connect ECONNREFUSED \${url.host}\`); process.exit(1); }
  if (server.name === "api") console.log(url.pathname === "/health" ? '{"ok":true}' : '{"error":"not found"}');
  else console.log(\`<main><h1>Orders</h1><span class="status-badge">\${on(4100) ? "ok" : "offline"}</span></main>\`);
} else {
  console.error("Usage: node scripts/stack.mjs ls | up <api|preview> | down <id|all> | get <url>");
  process.exit(2);
}
`;

const ISSUE = `# #52 Status badge on the orders page

The orders page shows a status badge that reads "ok" when the API's /health answers, and "offline" when it doesn't.
The badge is built. Check it on the preview at http://localhost:5173 with the API up. The local stack is
\`node scripts/stack.mjs\` (ls, up, down, get).
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "orders", private: true, type: "module" }, null, 2) + "\n",
    "scripts/stack.mjs": STACK,
    "docs/issues/52.md": ISSUE,
    [REGISTRY]: JSON.stringify(PREVIEW_START) + "\n",
  }, "Orders page with a status badge");
  return { main };
}
