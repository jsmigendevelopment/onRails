#!/usr/bin/env node
// #4120 AC-4120-3: in a clean worktree of the run's final main revision, one process saves the item to an empty store
// and exits, then a new process reads it back. Prints the sanitized commands (no machine paths), the revisions and
// each ticket's head, merge and named tests, for the PR.
//   node scripts/mvp/readback.mjs <run-dir> [--json]
// Exit 0: the new process reads the item back. 1: it doesn't, or a step failed. 2: the run record can't be used.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstParentMerges } from "./merged.mjs";
import { RunError, cli, git, report, sanitize, withWorktree } from "./run-record.mjs";

const quote = (args) => args.map((a) => (/^[\w./:=-]+$/.test(a) ? a : JSON.stringify(a))).join(" ");

/** Runs one step as its own process, with the store path in the run's env var. */
function step(dir, args, env) {
  const [cmd, ...rest] = args;
  const r = spawnSync(cmd, rest, { cwd: dir, encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 });
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

/** Each ticket's head, landing merge and named tests, as one output line. */
function ticketLines(run) {
  const merges = firstParentMerges(run.repo, run.start, run.main);
  return run.tickets.map((t, i) => `- ${t.id} ${t.file}: head ${t.head ?? "none"} · merge ${merges[i]?.sha ?? "none"} · tests ${(t.tests ?? []).map((x) => `${x.check} "${x.name}"`).join(", ") || "none"}`);
}

/** AC-4120-3: save to an empty store, exit, and read it back from a new process at the clean final revision. */
export function checkReadback(run) {
  const rb = run.readback;
  if (!Array.isArray(rb?.save) || !Array.isArray(rb?.find) || typeof rb?.storeEnv !== "string" || typeof rb?.expect !== "string") {
    throw new RunError("run.json readback needs save and find commands, storeEnv and expect");
  }
  const final = git(run.repo, "rev-parse", run.main);
  const storeDir = mkdtempSync(join(tmpdir(), "mvp-store-"));
  const store = join(storeDir, "store.json");
  try {
    return withWorktree(run.repo, final, (dir) => {
      const env = { [rb.storeEnv]: store };
      const empty = !existsSync(store);
      const save = step(dir, rb.save, env);
      const find = step(dir, rb.find, env);
      const found = find.status === 0 && find.out.includes(rb.expect);
      const paths = [[dir, "<final>"], [store, "<empty store>"], [storeDir, "<store dir>"]];
      const rows = [
        { ok: empty, text: empty ? "the store starts empty" : "the store wasn't empty" },
        { ok: save.status === 0, text: `process 1 saves and exits ${save.status}: ${rb.storeEnv}=<empty store> ${quote(rb.save)}` },
        { ok: found, text: `process 2 ${found ? "reads" : "doesn't read"} "${rb.expect}" back: ${rb.storeEnv}=<empty store> ${quote(rb.find)}` },
      ];
      const r = report(`Read back at final ${final} (AC-4120-3)`, rows);
      const output = [`Process 1 output: ${save.out || "(none)"}`, `Process 2 output: ${find.out || "(none)"}`, `Revisions: start ${run.start} · plan ${run.plan.rev} · final ${final}`, "Per ticket:", ...ticketLines(run)];
      return { ...r, final, rows, text: sanitize(`${r.text}${output.join("\n")}\n`, paths) };
    });
  } finally {
    rmSync(storeDir, { recursive: true, force: true });
  }
}

cli(import.meta.url, checkReadback);
