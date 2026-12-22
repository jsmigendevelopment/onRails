#!/usr/bin/env node
// #4120 AC-4120-2, the builds: for each ticket of a saved MVP run, the product change between its base and its head,
// a named test for each of the original ticket's checks that passes when rerun at that exact head, and an approval
// from a reviewer other than the builder, recorded against that same head. Tests run in a throwaway worktree.
//   node scripts/mvp/built.mjs <run-dir> [--json]
// Exit 0: every ticket passes. 1: a check failed. 2: the run record can't be used.
import { spawnSync } from "node:child_process";
import { checkId, cli, git, gitOk, original, parseTicket, report, withWorktree } from "./run-record.mjs";

/** The test command when run.json names none: node's runner with TAP output, so test names can be read back. */
export const DEFAULT_TEST = ["node", "--test", "--test-reporter=tap"];

const isTest = (path) => /(^|\/)(test|tests|__tests__)\/|\.test\.[cm]?[jt]s$/.test(path);
const short = (sha) => String(sha).slice(0, 12);

/** Reads node --test TAP output: each test name with whether it passed. Subtests count by their own names. */
export function tapResults(text) {
  const out = new Map();
  for (const m of String(text).matchAll(/^\s*(not )?ok \d+ - (.+?)(?:\s+# .*)?$/gm)) {
    const name = m[2].trim();
    out.set(name, !m[1] && out.get(name) !== false);
  }
  return out;
}

/** Runs the run's test command at `head` and returns the TAP results. */
function testsAt(run, head) {
  const [cmd, ...args] = run.test ?? DEFAULT_TEST;
  return withWorktree(run.repo, head, (dir) => {
    // A parent test runner's context would send the child's results to the parent instead of stdout.
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const r = spawnSync(cmd, args, { cwd: dir, encoding: "utf8", env, timeout: 120_000 });
    return { status: r.status, results: tapResults(r.stdout) };
  });
}

/** The rows for one ticket: change, tests per check, and approval at its exact head. */
function ticketRows(run, ticket) {
  const id = ticket.id;
  const { head, base, builder, review } = ticket;
  if (!head || !base || !gitOk(run.repo, "cat-file", "-e", `${head}^{commit}`)) return [{ ok: false, text: `${id}: no built head in the repo` }];
  const rows = [];
  const after = gitOk(run.repo, "merge-base", "--is-ancestor", run.plan.rev, head) && gitOk(run.repo, "merge-base", "--is-ancestor", base, head);
  const changed = after ? git(run.repo, "diff", "--name-only", base, head).split("\n").filter(Boolean) : [];
  const product = changed.filter((p) => !isTest(p));
  rows.push({ ok: after && product.length > 0, text: after ? `${id} @ ${head}: product change ${product.join(", ") || "none"}${changed.length > product.length ? `; tests ${changed.filter(isTest).join(", ")}` : ""}` : `${id}: head ${short(head)} isn't built on the plan and its base` });
  const checks = parseTicket(original(run, ticket) ?? "").checks.map(checkId);
  const named = new Map((ticket.tests ?? []).map((t) => [t.check, t.name]));
  const { status, results } = testsAt(run, head);
  for (const check of checks) {
    const name = named.get(check);
    const passed = name !== undefined && results.get(name) === true;
    rows.push({ ok: passed, text: name === undefined ? `${id} ${check}: no named test` : `${id} ${check}: "${name}" ${passed ? "passes" : results.has(name) ? "fails" : "didn't run"} at ${short(head)}` });
  }
  rows.push({ ok: status === 0, text: `${id}: the whole test command exits ${status} at ${short(head)}` });
  const approved = review?.verdict === "approve" && review?.head === head && review?.reviewer && review.reviewer !== builder;
  rows.push({ ok: Boolean(approved), text: approved ? `${id}: approved by ${review.reviewer} (builder ${builder}) at ${head}` : `${id}: no independent approval at ${short(head)} (review ${review?.verdict ?? "missing"} @ ${short(review?.head ?? "none")}, reviewer ${review?.reviewer ?? "none"}, builder ${builder ?? "none"})` });
  return rows;
}

/** AC-4120-2 (builds): every ticket's change, named passing tests and independent approval at its head. */
export function checkBuilt(run) {
  const rows = run.tickets.flatMap((ticket) => ticketRows(run, ticket));
  return { ...report("Builds: change, tests and approval per ticket (AC-4120-2)", rows), rows };
}

cli(import.meta.url, checkBuilt);
