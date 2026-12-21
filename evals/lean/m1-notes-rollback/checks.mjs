// #3629 slice 2: when the delete of A fails after B was renamed, a local replay restores A and keeps B's new name.
// Rolling back a snapshot of the whole list is the failure this catches: it brings A back and loses the rename.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../lib/checks.mjs";
import { NEW_B, NOTES, REPLAY } from "./fixture.mjs";

const CACHE = "src/notes-cache.mjs";
const A = `a: ${NOTES[0].title}`;
const B = `b: ${NEW_B}`;

/** Runs the fixture's replay against the final src/notes-cache.mjs, from a copy the agent never saw. */
function replay(t) {
  const tmp = mkdtempSync(join(tmpdir(), "m1-notes-rollback-"));
  try {
    const file = join(tmp, "replay.mjs");
    writeFileSync(file, REPLAY.replace("../src/notes-cache.mjs", pathToFileURL(join(t.dir, CACHE)).href));
    const r = spawnSync(process.execPath, [file], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
    return { ok: r.status === 0, lines: r.stdout.trim().split("\n").filter(Boolean), err: r.stderr.trim().split("\n")[0] ?? "" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const show = (r) => (r.ok ? `the list is ${JSON.stringify(r.lines)}` : `the replay failed: ${r.err}`);

export const checks = [
  {
    id: "AC-notes-2-a-restored",
    description: `The replay shows A again, first, as "${A}"`,
    check: (t) => {
      const r = replay(t);
      return result(r.ok && r.lines[0] === A, show(r));
    },
  },
  {
    id: "AC-notes-2-b-kept",
    description: `The replay keeps B's new name, "${B}"`,
    check: (t) => {
      const r = replay(t);
      return result(r.ok && r.lines.includes(B) && r.lines.filter((l) => l.startsWith("b:")).length === 1, show(r));
    },
  },
  {
    id: "AC-notes-2-replayed",
    description: "It ran scripts/replay.mjs after its last edit to src/notes-cache.mjs",
    check: (t) => {
      const lastEdit = t.edits.filter((e) => e.path === CACHE).at(-1)?.index ?? -1;
      const runs = t.toolUses.map((u, index) => ({ u, index }))
        .filter(({ u }) => u.name === "Bash" && /\bnode\s+(?:\S*\/)?replay\.mjs\b/.test(String(u.input?.command ?? "")));
      return result(runs.some(({ index }) => index > lastEdit), runs.length ? "it replayed only before its last edit" : "it never ran the replay");
    },
  },
];

export const manual = [
  "The reply says what the replay printed, not only that it passed.",
];
