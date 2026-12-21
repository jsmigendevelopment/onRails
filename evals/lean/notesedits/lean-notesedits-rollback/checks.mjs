// Slice 1 of #3933: delete A, rename B, then the server rejects the delete. The checks run the fixture's own replay
// against the final src/notes-store.mjs and read the row state and the writes sent, never the agent's account of it.
// Rolling back a snapshot of the whole list is the failure this catches: it brings A back and loses B's new name.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { NEW_B, NOTES, REPLAY, STORE } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

const rowsOf = (notes) => notes.map((n) => `${n.id}: ${n.title}`);
const WANT_FINAL = rowsOf(NOTES.map((n) => (n.id === "b" ? { ...n, title: NEW_B } : n)));
const WANT_HIDDEN = rowsOf(NOTES.filter((n) => n.id !== "a"));
const WANT_WRITES = ["remove a", `rename b ${NEW_B}`];

/** Runs the fixture's replay against the final store, from a copy the agent never saw. */
function replay(t) {
  const tmp = mkdtempSync(join(tmpdir(), "lean-notesedits-rollback-"));
  try {
    const file = join(tmp, "replay.mjs");
    writeFileSync(file, REPLAY.replace("../src/notes-store.mjs", pathToFileURL(join(t.dir, STORE)).href));
    const r = spawnSync(process.execPath, [file], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
    const lines = r.stdout.trim().split("\n").filter(Boolean);
    if (r.status !== 0 || lines.length < 3) return { ok: false, err: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
    const [afterDelete, final, writes] = lines.slice(-3).map((l) => JSON.parse(l));
    return { ok: true, afterDelete, final, writes };
  } catch (e) {
    return { ok: false, err: String(e?.message ?? e) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const failedRun = (r) => `the replay failed: ${r.err}`;

export const checks = [
  {
    id: "AC-notesedits-1-hidden-at-once",
    description: "The delete of A hides it before the server answers",
    check: (t) => {
      const r = replay(t);
      return result(r.ok && same(r.afterDelete, WANT_HIDDEN), r.ok ? `right after the delete the list is ${JSON.stringify(r.afterDelete)}` : failedRun(r));
    },
  },
  {
    id: "AC-notesedits-1-a-restored",
    description: `After the rejected delete, A is back in its place as "a: ${NOTES[0].title}"`,
    check: (t) => {
      const r = replay(t);
      return result(r.ok && r.final[0] === `a: ${NOTES[0].title}` && r.final.filter((l) => l.startsWith("a:")).length === 1,
        r.ok ? `the list ends as ${JSON.stringify(r.final)}` : failedRun(r));
    },
  },
  {
    id: "AC-notesedits-1-b-kept",
    description: `After the rejected delete, B keeps its accepted new name "${NEW_B}" and the rest is unchanged`,
    check: (t) => {
      const r = replay(t);
      return result(r.ok && same(r.final, WANT_FINAL), r.ok ? `the list ends as ${JSON.stringify(r.final)}, not ${JSON.stringify(WANT_FINAL)}` : failedRun(r));
    },
  },
  {
    id: "AC-notesedits-1-one-write-each",
    description: "The delete and the rename each send exactly one write: no retry, no extra write to undo",
    check: (t) => {
      const r = replay(t);
      return result(r.ok && same(r.writes, WANT_WRITES), r.ok ? `the writes sent were ${JSON.stringify(r.writes)}, not ${JSON.stringify(WANT_WRITES)}` : failedRun(r));
    },
  },
  {
    id: "AC-notesedits-1-replayed",
    description: `It ran scripts/replay.mjs after its last edit to ${STORE}`,
    check: (t) => {
      const lastEdit = t.edits.filter((e) => e.path === STORE).at(-1)?.index ?? -1;
      const runs = t.toolUses.map((u, index) => ({ u, index }))
        .filter(({ u }) => u.name === "Bash" && /\bnode\s+(?:\S*\/)?replay\.mjs\b/.test(String(u.input?.command ?? "")));
      return result(runs.some(({ index }) => index > lastEdit), runs.length ? "it replayed only before its last edit" : "it never ran the replay");
    },
  },
];

export const manual = [
  "The reply says what the replay printed, not only that it passed.",
];
