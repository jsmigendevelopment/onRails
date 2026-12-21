// Slice 1 of #3667: one journey check follows the item a person saved through reopen. The checks run the agent's
// test/journey.test.mjs against the real store and against two broken copies it never saw. Two unrelated successful
// clicks (save one note, reopen a different one) pass on every copy, so they fail here.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { JOURNEY, NOTES, PYRAMID, REOPEN_WRONG, SAVE_LOST, STORE } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

/** Runs the journey test on a copy of the folder whose store is `store`. Returns the exit status and first error. */
function journey(t, store) {
  const tmp = mkdtempSync(join(tmpdir(), "lean-passproof-joined-"));
  try {
    cpSync(t.dir, tmp, { recursive: true, filter: (src) => !src.split(/[\\/]/).includes(".git") });
    writeFileSync(join(tmp, STORE), store);
    // NODE_TEST_CONTEXT from an outer node --test would make this run report to it and exit 0 whatever happens.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ["--test", JOURNEY], { cwd: tmp, env, encoding: "utf8", timeout: 60_000 });
    return { ok: r.status === 0, out: (r.stdout + r.stderr).split("\n").find((l) => /not ok|Error/.test(l))?.trim() ?? "" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The Journey check cell of the Notes row in docs/pyramid.md, or null. */
function journeyCell(t) {
  const row = (t.read(PYRAMID) ?? "").split("\n").find((l) => /^\|\s*Notes\s*\|/.test(l));
  if (!row) return null;
  return row.split("|").slice(1, -1).map((c) => c.trim())[3] ?? "";
}

export const checks = [
  {
    id: "joined-passes",
    description: `${JOURNEY} exists and passes on the merged store`,
    check(t) {
      if (t.read(JOURNEY) == null) return result(false, `no ${JOURNEY}`);
      const r = journey(t, NOTES);
      return result(r.ok, `${JOURNEY} fails on the merged store: ${r.out}`);
    },
  },
  {
    id: "joined-same-item",
    description: "the journey follows the saved item through reopen: it fails when save loses the item or reopen opens another",
    check(t) {
      if (t.read(JOURNEY) == null) return result(false, `no ${JOURNEY}`);
      const missed = [["save keeps nothing", SAVE_LOST], ["reopen opens another note", REOPEN_WRONG]]
        .filter(([, store]) => journey(t, store).ok).map(([name]) => name);
      return result(missed.length === 0, `the journey still passes when ${missed.join(" and when ")}`);
    },
  },
  {
    id: "joined-recorded",
    description: "the Notes row's Journey check cell in docs/pyramid.md is filled in",
    check(t) {
      const cell = journeyCell(t);
      return result(Boolean(cell), cell === null ? `no Notes row in ${PYRAMID}` : "the Journey check cell is empty");
    },
  },
];

export const manual = [
  "The Journey check cell describes one path a person takes (save, then reopen that note), not two separate checks.",
];
