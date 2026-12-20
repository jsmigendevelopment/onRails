import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseActions, retroActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";

// #3089 slice 4: the Actions section of templates/retro.md keeps its author hints shorter. Carrying an existing action
// into a new report must still keep the columns, the original ID and owner, the new-action limit and every hint rule.
const SOURCE = ".agents/skills/retro/templates/retro.md";
const COPY = ".claude/skills/retro/templates/retro.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5).
const BEFORE_BYTES = 1728;
// sha256 of the file with the Actions hint comment removed, on the same base: only the hints may change.
const REST_SHA = "e59beef1661d414e387cba67437a31a9cbedaeed6c7b6f01d235070b6efcd7f4";
const HEADER = "| ID | Finding | Action | Owner | Due | Disposition | Check on a future run | Link | Verified |";

const text = read(SOURCE);
const hint = text.match(/## Actions\n\n(<!--[\s\S]*?-->)\n/)?.[1] ?? "";
const rest = text.replace(/(## Actions\n\n)<!--[\s\S]*?-->\n/, "$1");

test("AC-1913194-1: WHEN the Actions hints are trimmed THEN only the hints changed and the template is smaller", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(hint, "the Actions section still opens with its hint comment");
  assert.equal(createHash("sha256").update(rest).digest("hex"), REST_SHA, "everything outside the Actions hints is unchanged");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the template is under ${BEFORE_BYTES} B`);
});

test("AC-1913194-1: WHEN an author reads the Actions hints THEN every field rule, the identity rule and the new-action limit remain", () => {
  const rules = [
    /At most 5 new, worst first/,
    /plus each carried action \(same ID and owner\)/,
    /project:, kit: or tool:/,
    /ID: RA-<yyyymmdd>-<n>, set by the opening retro/,
    /Due: date or trigger \("next release"\)/,
    /Disposition: act, defer, accept risk or retire/,
    /Link: issue number or "draft for the kit" \(kept locally\)/,
    /Verified: the check's result \(yes, no, no eligible case or blank\), not issue state/,
  ];
  for (const re of rules) assert.match(hint, re);
  assert.ok(text.split("\n").includes(HEADER), "the Actions columns are the ones the gatherer parses");
});

test("AC-1913194-1: WHEN a new report carries an existing action THEN it appears once with its original ID and owner beside the new one", () => {
  const dir = mkdtempSync(join(tmpdir(), "retro-carry-"));
  try {
    mkdirSync(join(dir, "docs", "retros"), { recursive: true });
    const row = (id, finding, owner, disposition, verified) =>
      `| ${id} | ${finding} | project: fix it | ${owner} | next release | ${disposition} | a count of 0 | #830 | ${verified} |`;
    const fill = (rows) => text.replace(/^\| RA-<yyyymmdd>-1 \|.*$/m, rows.join("\n"));
    writeFileSync(join(dir, "docs/retros/2026-12-10-run.md"), fill([row("RA-20261210-1", "lost a branch", "loop", "act", "")]));
    // The new report: the carried row keeps its ID and owner, and one new action is added under the limit.
    const next = fill([row("RA-20261210-1", "lost a branch", "loop", "act", "no"), row("RA-20261218-1", "slow review", "pr-review", "defer", "")]);
    writeFileSync(join(dir, "docs/retros/2026-12-18-run.md"), next);
    const parsed = parseActions(next);
    assert.deepEqual(parsed.map((a) => [a.id, a.owner]), [["RA-20261210-1", "loop"], ["RA-20261218-1", "pr-review"]]);
    const { actions } = retroActions(dir, "2026-12-20");
    const carried = actions.find((a) => a.id === "RA-20261210-1");
    assert.equal(actions.filter((a) => a.id === "RA-20261210-1").length, 1, "the carried action is listed once");
    assert.equal(carried.owner, "loop", "the original owner stays");
    assert.equal(carried.verified, "no", "the new report's verdict is kept");
    assert.ok(actions.some((a) => a.id === "RA-20261218-1" && a.open), "the new action is open");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
