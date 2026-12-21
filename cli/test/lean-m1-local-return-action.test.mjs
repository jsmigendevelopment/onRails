// #3996 slice 3: retro's report template is shorter in place, and an action filed by an earlier retro still carries
// into the next one with its ID, owner, due condition and proof status. That proof status stays apart from the issue's
// state, so an action whose check has had no eligible run is never credited as a verified fix, even with its issue closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDue, outcome, parseActions, retroActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";

const ROOT = new URL("../..", import.meta.url);
const MIRRORS = [".agents/skills", ".claude/skills"];
const TEMPLATE = "retro/templates/retro.md";
// The template's UTF-8 bytes at the starting revision (origin/aimain 5da45307), the same on both mirrors.
const BYTES_BEFORE = 1727;
const HEADINGS = [
  "# Retro: <scope name>, <from> to <to> UTC",
  "## What happened",
  "## The one moment",
  "## Went well",
  "## Went wrong",
  "## Actions",
  "## Previous retro",
  "## Decisions made",
  "## Next time",
];
const COLUMNS = ["ID", "Finding", "Action", "Owner", "Due", "Disposition", "Check on a future run", "Link", "Verified"];

const read = (root) => readFileSync(new URL(`${root}/${TEMPLATE}`, ROOT), "utf8");
const cells = (line) => line.split("|").slice(1, -1).map((c) => c.trim());

test("AC-12211139013-3: WHEN a previously filed action has no eligible run THEN the template still records its ID, owner, due condition and proof status separately from issue closure, with all headings and table columns intact", () => {
  const [text, copy] = MIRRORS.map(read);
  assert.equal(copy, text, "the two copies are byte-identical");

  // Shorter in place: a net reduction against the starting revision.
  const after = Buffer.byteLength(text, "utf8");
  assert.ok(after < BYTES_BEFORE, `${TEMPLATE} is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);

  // Every heading, in order, and the Actions columns the gatherer parses.
  assert.deepEqual(text.split("\n").filter((l) => l.startsWith("#")), HEADINGS, "the headings stay, in order");
  const header = text.split("\n").find((l) => l.startsWith("| ID |"));
  assert.deepEqual(cells(header ?? ""), COLUMNS, "the Actions columns stay");

  // The hints still say how each kept field is filled, and that Verified is the check's result, not the issue's state.
  const hint = text.match(/## Actions\n\n(<!--[\s\S]*?-->)\n/)?.[1] ?? "";
  assert.match(hint, /plus each carried action \(same ID and owner\)/, "a carried action keeps its ID and owner");
  assert.match(hint, /ID: RA-<yyyymmdd>-<n>, set by the opening retro/, "the ID is set once");
  assert.match(hint, /Due: date or trigger \("next release"\)/, "the due condition can be a trigger");
  assert.match(hint, /Verified: the check's result \(yes, no, no eligible case or blank\), not issue state/, "proof is apart from closure");
  assert.match(hint, /Fix proof: `followup`/, "the fix-proof command stays");
  const previous = text.split("## Previous retro\n")[1]?.split("\n## ")[0] ?? "";
  assert.match(previous, /no eligible case yet/, "the previous-retro section names the no-eligible-case outcome");
  assert.match(previous, /"Issue closed" alone is not "worked"/, "closing the issue is not crediting the fix");

  // The case: RA-20261210-1 was filed on 12-10. On 12-18 its issue is closed but its check had no eligible run.
  const dir = mkdtempSync(join(tmpdir(), "retro-no-eligible-"));
  try {
    mkdirSync(join(dir, "docs", "retros"), { recursive: true });
    const row = (verified) => `| RA-20261210-1 | lost a branch | project: keep the branch | loop | next release | act | 0 lost branches in \`git log\` | #830 | ${verified} |`;
    const fill = (rows) => text.replace(/^\| RA-<yyyymmdd>-1 \|.*$/m, rows.join("\n"));
    writeFileSync(join(dir, "docs/retros/2026-12-10-run.md"), fill([row("")]));
    const next = fill([row("no eligible case")]);
    writeFileSync(join(dir, "docs/retros/2026-12-18-run.md"), next);

    // The new report records the ID, owner, due condition and proof status as their own cells.
    const [carried] = parseActions(next);
    assert.deepEqual([carried.id, carried.owner, carried.due, carried.verified, carried.refs],
      ["RA-20261210-1", "loop", "next release", "no eligible case", [830]]);

    // Across both reports it is one action, still open and still due, never credited as verified.
    const { actions } = retroActions(dir, "2026-12-20");
    const mine = actions.filter((a) => a.id === "RA-20261210-1");
    assert.equal(mine.length, 1, "the carried action is listed once");
    assert.equal(mine[0].owner, "loop", "the original owner stays");
    assert.equal(mine[0].verified, "no eligible case", "the newer proof status is kept");
    assert.ok(mine[0].open, "an action with no eligible run stays open");
    assert.ok(isDue(mine[0], "2026-12-20"), "a trigger due condition is checked again next run");
    assert.equal(outcome(mine[0], new Map([[830, "closed"]])), "issue closed; no eligible case", "closure and proof are reported apart");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
