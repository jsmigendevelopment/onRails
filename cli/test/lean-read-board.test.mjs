import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3036 slice 1: a local board refresh without a sheet reads where the event store lives, its events, sync and render,
// in that order, and stops at "On demand". Sheet setup and Presence stay below it, reachable when a task names them.
// The failure this catches: a shorter path that loses a required step.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const SOURCE = ".agents/skills/coordinate/board.md";
const COPY = ".claude/skills/coordinate/board.md";
// board.md at f5881ead8b01, before the cut: a local refresh read the whole file.
const BEFORE_BYTES = 19636;
const STOP = "## On demand";

const text = read(SOURCE);
const stopAt = text.indexOf(`\n${STOP}\n`);
const afterStop = stopAt < 0 ? -1 : text.indexOf("\n## ", stopAt + 1);
/** What a local refresh without a sheet reads: everything up to the end of "On demand", where it stops. */
const local = afterStop < 0 ? text : text.slice(0, afterStop + 1);
const onDemand = afterStop < 0 ? "" : text.slice(afterStop + 1);
const headings = (s) => s.split("\n").filter((l) => /^##+ /.test(l));

test("the copy matches the source", () => {
  assert.equal(read(COPY), text);
});

test("AC-board-1: the local path names the event store, sync and render, in that order", () => {
  assert.ok(stopAt > 0, "the stop section exists");
  assert.deepEqual(headings(local), ["## Where it lives", "## Events", "## Sync", "## Render", STOP]);
  assert.match(local.split("\n")[4],
    /^\*\*A local board refresh without a sheet\*\* reads the first four sections in order: where the event store lives, its events, `sync`, then `render`\. It stops at "On demand"\.$/);
  const order = [
    "`~/.onrails/boards/<project>.md`", "`<project>.events.jsonl`", "append-only",
    "board.mjs event started issue=12", "JSON works too", "the event is skipped",
    "board.mjs sync --repo <owner>/<repo>", "the second run writes nothing",
    "board.mjs path", "edit-data.mjs > <cache>/<project>-issues.json", "<project>-prs.json", "<project>-prs-all.json",
    "<project>-closed.json", "git fetch origin --prune", "board.mjs render --uplink-project <project>",
    "ledger.mjs check --project <project>", "(decision 1535-1)", "`gh api --paginate repos/<owner>/<repo>/issues/<n>/comments`",
    "🛑 **Needs you now**", "🔨 **Being built:**", "🔍 **In review:**", "✅ **Merged today**",
    "The presence status is at the top",
  ];
  let last = -1;
  for (const phrase of order) {
    const at = local.indexOf(phrase);
    assert.ok(at > last, `local path keeps ${phrase}, in order`);
    last = at;
  }
  assert.ok(!local.includes("sheet-setup"), "sheet setup is out of the local path");
  assert.ok(!local.includes("worklog.mjs presence"), "Presence is out of the local path");
});

test("AC-board-1: the stop line sends each on-demand task to its section", () => {
  const stop = local.slice(stopAt + 1);
  for (const phrase of [
    "A local refresh stops here.", "\"Asks\"", "\"Launch ledger\"", "\"Operation keys\"",
    "no `[board] sheet` line at all (the one-time offer)", "\"The Google Sheet\"", "\"The Presence tab\"",
    "With `sheet = \"off\"` or no Sheets connector, `board.md` is the only copy.",
  ]) assert.ok(stop.includes(phrase), `stop line names ${phrase}`);
});

test("AC-board-1: sheet setup, Presence and every cited section stay reachable on demand", () => {
  assert.deepEqual(headings(onDemand), [
    "## App status", "## Uplink", "## Asks", "## Launch ledger", "### Operation keys", "## The Google Sheet", "## The Presence tab",
  ]);
  const keep = [
    "board.mjs status --apps <app-list.json>", "board.mjs uplink deploy <outcome-id> <deployed-sha> --project <project>",
    "`⚠️ discrepancy: <what happened>. Still open`", "ledger.mjs add --project <project>", "launch-op.mjs open --project <project>",
    "**This step is untested.**", "**No sheet yet?**", "`sheet = \"off\"`",
    "board.mjs sheet-setup --tabs \"<existing project tabs, comma separated>\" [--create-all]", "`spreadsheets.batchUpdate`",
    "board.mjs rows --uplink-project <project>", "`values.batchClear`", "`USER_ENTERED`", "Never write one row at a time",
    "**Local threads without the connector** write only `board.md`.",
    "afk/scripts/worklog.mjs presence sheet", "`Presence!A1:F2`", "worklog.mjs presence --shared",
    "Never put presence in a repo", "leave it out of `sheet-setup --tabs`",
  ];
  for (const phrase of keep) assert.ok(onDemand.includes(phrase), `on demand keeps ${phrase}`);
});

test("AC-board-2: a local refresh without a sheet reads fewer UTF-8 bytes than the old full source", () => {
  const bytes = Buffer.byteLength(local, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `${bytes} B < ${BEFORE_BYTES} B`);
});
