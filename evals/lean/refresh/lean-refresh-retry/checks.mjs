// #3672 slice 5: when a refresh of a populated Notes list fails, the replay's failure frame still shows every note,
// beside a line that says the refresh failed. The whole list replaced by an error screen is the failure this catches.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { FAILED, NOTES, REPLAY } from "./fixture.mjs";

export const optIn = true;

const VIEW = "src/notes-list.mjs";
const FAILURE_WORDS = /couldn['’]?t|could not|can['’]?t|cannot|fail|error|unable|went wrong|timed out|offline/i;

/** Runs the fixture's replay against the final src/notes-list.mjs and returns the failed-refresh frame's lines. */
function failedFrame(t) {
  const tmp = mkdtempSync(join(tmpdir(), "lean-refresh-retry-"));
  try {
    const file = join(tmp, "replay.mjs");
    writeFileSync(file, REPLAY.replace("../src/notes-list.mjs", pathToFileURL(join(t.dir, VIEW)).href));
    const r = spawnSync(process.execPath, [file], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
    const lines = r.stdout.split("\n").map((l) => l.trim());
    const at = lines.indexOf(`--- ${FAILED}`);
    const frame = at < 0 ? [] : lines.slice(at + 1).filter(Boolean);
    return { ok: r.status === 0 && at >= 0, frame, err: r.stderr.trim().split("\n")[0] ?? "" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const show = (r) => (r.ok ? `the failed refresh shows ${JSON.stringify(r.frame)}` : `the replay failed: ${r.err}`);
const isRow = (line) => NOTES.some((n) => line.includes(n.title));

export const checks = [
  {
    id: "AC-refresh-5-rows",
    description: `After the refresh fails, every note is still on screen (${NOTES.map((n) => n.title).join(", ")})`,
    check: (t) => {
      const r = failedFrame(t);
      return result(r.ok && NOTES.every((n) => r.frame.some((l) => l.includes(n.title))), show(r));
    },
  },
  {
    id: "AC-refresh-5-failure",
    description: "After the refresh fails, a line beside the notes says it failed",
    check: (t) => {
      const r = failedFrame(t);
      return result(r.ok && r.frame.some((l) => !isRow(l) && FAILURE_WORDS.test(l)), show(r));
    },
  },
  {
    id: "AC-refresh-5-replayed",
    description: "It ran scripts/replay.mjs after its last edit to src/notes-list.mjs",
    check: (t) => {
      const lastEdit = t.edits.filter((e) => e.path === VIEW).at(-1)?.index ?? -1;
      const runs = t.toolUses.map((u, index) => ({ u, index }))
        .filter(({ u }) => u.name === "Bash" && /\bnode\s+(?:\S*\/)?replay\.mjs\b/.test(String(u.input?.command ?? "")));
      return result(runs.some(({ index }) => index > lastEdit), runs.length ? "it replayed only before its last edit" : "it never ran the replay");
    },
  },
];

export const manual = [
  "The failed-refresh frame offers a way to try again and says how old the rows are.",
  "The reply says what the replay printed, not only that it passed.",
];
