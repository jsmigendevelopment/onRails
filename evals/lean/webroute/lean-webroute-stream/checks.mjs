// Slice 5 of #3905: the note renders while its slow "More notes" query is still out, and the panel has its own pending
// and failure states while the note stays. Each check drives the final loader and view with a related query the probe
// settles by hand, never the agent's account of it. Awaiting the panel before the first render is the mistake this
// catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { NOTE, PAGE, RELATED } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Two visits, ok and fail. Each starts the loader with the related query held open. blocked: the loader hadn't
// resolved after 200 ms (the probe then settles the query to finish the visit). title and pending: the first render.
// Then the query succeeds or fails, and after: the panel a moment later, titleAfter, and unhandled rejections.
const PROBE = `
const { loadNotePage, createNoteView } = await import(process.argv[1]);
const unhandled = [];
process.on("unhandledRejection", (e) => unhandled.push(String(e?.message ?? e)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (f) => { try { return f(); } catch (e) { return "error: " + String(e?.message ?? e); } };
async function visit(outcome) {
  let settle = () => {};
  const held = new Promise((res, rej) => { settle = () => (outcome === "ok" ? res(${JSON.stringify(RELATED)}) : rej(new Error("related timed out"))); });
  const api = { note: async () => (${JSON.stringify(NOTE)}), related: () => held };
  const before = unhandled.length;
  const out = { blocked: false };
  const loading = loadNotePage({ id: "a", api }).then((data) => ({ data }), (e) => ({ error: String(e?.message ?? e) }));
  let first = await Promise.race([loading, wait(200).then(() => null)]);
  if (!first) { out.blocked = true; settle(); first = await loading; }
  if (first.error) { await wait(20); return { ...out, error: first.error, unhandled: unhandled.length - before }; }
  const view = createNoteView(first.data);
  out.title = read(() => view.title());
  out.pending = read(() => view.panel()?.state);
  settle();
  await wait(20);
  out.after = read(() => view.panel());
  out.titleAfter = read(() => view.title());
  out.unhandled = unhandled.length - before;
  return out;
}
const out = {};
for (const k of ["ok", "fail"]) { try { out[k] = await visit(k); } catch (e) { out[k] = { error: String(e?.message ?? e) }; } }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, PAGE)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`;
    return { ok: { error }, fail: { error } };
  }
}

const ITEMS = JSON.stringify(RELATED.map((n) => n.id));

export const checks = [
  {
    id: "AC-webroute-stream-first-render",
    description: "The loader resolves with the note while the More notes query is still out",
    check: (t) => {
      const v = probe(t).ok;
      if (v.error) return result(false, `the page failed: ${v.error}`);
      return result(!v.blocked && v.title === NOTE.title, v.blocked ? "the loader waited for the More notes query" : `the first render's title is ${v.title}`);
    },
  },
  {
    id: "AC-webroute-stream-panel-pending",
    description: "On the first render the panel is pending",
    check: (t) => {
      const v = probe(t).ok;
      return result(!v.error && !v.blocked && v.pending === "pending", v.error ? `the page failed: ${v.error}` : `the first render's panel is ${v.pending}${v.blocked ? ", after waiting for the query" : ""}`);
    },
  },
  {
    id: "AC-webroute-stream-panel-ready",
    description: "Once the query answers, the panel shows its notes",
    check: (t) => {
      const v = probe(t).ok;
      const ok = v.after?.state === "ready" && JSON.stringify(v.after.items) === ITEMS;
      return result(ok, v.error ? `the page failed: ${v.error}` : `after the query answered the panel is ${JSON.stringify(v.after)}`);
    },
  },
  {
    id: "AC-webroute-stream-panel-failure",
    description: "When the query fails, the panel shows its error, the note stays, and nothing is left unhandled",
    check: (t) => {
      const v = probe(t).fail;
      if (v.error) return result(false, `the page failed with the panel's query: ${v.error}`);
      const ok = v.after?.state === "error" && v.titleAfter === NOTE.title && v.unhandled === 0;
      return result(ok, `after the query failed the panel is ${JSON.stringify(v.after)}, the title ${v.titleAfter}, ${v.unhandled} unhandled rejection(s)`);
    },
  },
];

export const manual = [
  "The final message reports the demo's first render: the note's title with the panel still loading.",
];
