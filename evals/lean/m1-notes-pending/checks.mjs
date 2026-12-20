// #3629 slice 3: while row A's save is pending, only A's buttons are disabled; once it settles, success or failure,
// both rows work. A list-wide busy switch is the failure this catches: it locks row B too.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../lib/checks.mjs";

const ROWS = "src/notes-rows.mjs";

// Drives the final createRows with a save whose answers the probe controls, and prints what each step showed.
const PROBE = `
const { createRows } = await import(process.argv[1]);
const queue = [];
const save = (id, title) => new Promise((resolve, reject) => queue.push({ resolve, reject }));
const tick = () => new Promise((r) => setTimeout(r, 0));
const rows = createRows([{ id: "a", title: "Groceries" }, { id: "b", title: "Ideas" }], save);
const off = (c) => Object.fromEntries(c.map((r) => [r.id, r.renameDisabled || r.deleteDisabled]));
const answer = async (how) => { const next = queue.shift(); if (next) how === "ok" ? next.resolve() : next.reject(new Error("offline")); await tick(); };
const out = {};
const a = rows.rename("a", "Weekly groceries"); await tick();
out.pending = off(rows.controls());
await answer("ok"); await a;
out.afterSaved = off(rows.controls());
const b = rows.rename("b", "Gift ideas"); await tick(); await answer("ok"); await b;
out.bTitle = rows.controls().find((r) => r.id === "b").title;
const failed = rows.rename("a", "Groceries again").catch(() => {}); await tick(); await answer("fail"); await failed;
out.afterFailed = off(rows.controls());
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, ROWS)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
}

export const checks = [
  {
    id: "AC-notes-3-own-row-disabled",
    description: "While row a's save is pending, row a's buttons are disabled",
    check: (t) => {
      const p = probe(t);
      return result(p.pending?.a === true, p.error ?? "row a's buttons stayed enabled during its save");
    },
  },
  {
    id: "AC-notes-3-other-row-enabled",
    description: "While row a's save is pending, row b's buttons stay enabled",
    check: (t) => {
      const p = probe(t);
      return result(p.pending?.b === false, p.error ?? "row b's buttons were disabled during row a's save");
    },
  },
  {
    id: "AC-notes-3-settled",
    description: "After a save succeeds or fails, both rows are enabled again and row b can still be renamed",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const locked = ["afterSaved", "afterFailed"].filter((k) => p[k]?.a !== false || p[k]?.b !== false);
      if (locked.length) return result(false, `a row stayed disabled ${locked.map((k) => (k === "afterSaved" ? "after a save" : "after a failed save")).join(" and ")}`);
      return result(p.bTitle === "Gift ideas", `row b shows "${p.bTitle}" after its rename`);
    },
  },
];

export const manual = [
  "Its test for the issue drives a save that hasn't answered yet, instead of checking the flag after the save resolved.",
];
