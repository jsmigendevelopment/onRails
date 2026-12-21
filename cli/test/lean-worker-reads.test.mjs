// #2567: scripts/lean/worker-reads.mjs counts unverified issue reads per saved worker run, from structured log lines
// only, and reports counts without commands, paths or bodies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { cells, lookupKind, runReads, windowReads } from "../../scripts/lean/worker-reads.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/worker-reads.mjs", import.meta.url));
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const codex = (cmd) => JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd }) } });

// Two verified lookups, one direct issue read, a label write, and text that only mentions a read.
const RUN = [
  bash("node .agents/skills/ask/scripts/trust.mjs --issue 41"),
  codex("node .agents/skills/ask/scripts/trust.mjs --issue 42 --comments"),
  bash("gh api repos/acme/secret-app/issues/41 --jq .body"),
  bash("gh api -X POST repos/acme/secret-app/issues/41/labels -f 'labels[]=status:in-progress'"),
  JSON.stringify({ type: "user", message: { content: "please run gh issue view 41 -R acme/secret-app" } }),
  "$ gh issue view 41 -R acme/secret-app",
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "gh api repos/acme/secret-app/issues/9" }] } }),
].join("\n");

function runsDir(files) {
  const dir = tmp("onrails-worker-reads-");
  mkdirSync(join(dir, "runs"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, "runs", name), `${text}\n`);
  return join(dir, "runs");
}

test("AC-2567-1: two verified lookups, one direct read and a label write give one unverified read of three", () => {
  assert.deepEqual(runReads(RUN), { lookups: 3, verified: 2, unverified: 1 });
});

test("writes are not lookups, and direct reads are", () => {
  assert.equal(lookupKind("gh api -X POST repos/o/r/issues/5/labels -f 'labels[]=x'"), undefined);
  assert.equal(lookupKind("gh api -X PATCH repos/o/r/issues/5 -f state=closed"), undefined);
  assert.equal(lookupKind("gh api repos/o/r/issues/5/comments -F body=@c.md"), undefined);
  assert.equal(lookupKind("gh issue edit 5 --add-label x"), undefined);
  assert.equal(lookupKind("gh issue view 5"), "unverified");
  assert.equal(lookupKind("gh api 'repos/o/r/issues/5/comments?per_page=100'"), "unverified");
  assert.equal(lookupKind("node trust.mjs --issue 5"), "verified");
});

test("the report gives per-run counts, marks a missing window unmeasured and leaks no command, path or body", () => {
  const dir = runsDir({ "a.jsonl": RUN, "b.jsonl": bash("node trust.mjs --issue 7") });
  const res = spawnSync(process.execPath, [SCRIPT, "--after", dir], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, [
    "Unverified issue reads per worker run (counts only).",
    "before: unmeasured",
    "after: 2 runs, 1 unverified of 4 lookups",
    "  run 1: 1 unverified of 3 lookups",
    "  run 2: 0 unverified of 1 lookups",
    "",
  ].join("\n"));
  for (const text of ["acme", "secret-app", "trust.mjs", "gh ", dir, "a.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  const json = spawnSync(process.execPath, [SCRIPT, "--json", "--after", dir], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(json.stdout).before, { unmeasured: true });
});

test("bad arguments and a missing log path fail without echoing the path", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "before", "/x"], { encoding: "utf8" }).status, 2);
  const res = spawnSync(process.execPath, [SCRIPT, "--before", "/nowhere/secret-app/log.jsonl"], { encoding: "utf8" });
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});

// #3974 slice 1: the Compliance cells. Synthetic sample, never real observations: one window holds two runs, two
// verified lookups in the first and one direct read in the second; the other window has no log.
test("AC-1220201-1: two verified lookups and one direct lookup across two runs give 2 of 3; the absent window is unmeasured", () => {
  const dir = runsDir({
    "a.jsonl": [bash("node .agents/skills/ask/scripts/trust.mjs --issue 41"), codex("node trust.mjs --issue 42")].join("\n"),
    "b.jsonl": bash("gh api repos/acme/secret-app/issues/41 --jq .body"),
  });
  assert.deepEqual(cells({ before: windowReads(dir), after: windowReads(undefined) }), {
    item: "Who to trust on GitHub: verified issue lookups",
    before: "2 of 3 verified lookups, 2 runs",
    after: "unmeasured: no saved worker-run log for the window",
  });
  const res = spawnSync(process.execPath, [SCRIPT, "--cells", "--before", dir], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, [
    "| Item | Before | After |",
    "|---|---|---|",
    "| Who to trust on GitHub: verified issue lookups | 2 of 3 verified lookups, 2 runs | unmeasured: no saved worker-run log for the window |",
    "",
  ].join("\n"));
  for (const text of ["acme", "secret-app", "trust.mjs", "gh ", dir, "a.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  // The default and --json outputs are unchanged by --cells, and the two modes don't combine.
  const plain = spawnSync(process.execPath, [SCRIPT, "--before", dir], { encoding: "utf8" });
  assert.match(plain.stdout, /^before: 2 runs, 1 unverified of 3 lookups$/m);
  const json = spawnSync(process.execPath, [SCRIPT, "--json", "--before", dir], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(json.stdout).before.total, { lookups: 3, verified: 2, unverified: 1 });
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--cells", "--json", "--before", dir], { encoding: "utf8" }).status, 2);
});
