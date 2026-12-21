// #3894 slice 2: reporting a plan mismatch reads fewer bytes. Task: a fresh checker, briefed by `issues` step 13,
// opens consistency.md and finds that one planned journey (a pyramid step, or a `must` feature) has no issue. The
// reference is read whole on that route, so the task's skill-file cost is issues/SKILL.md plus consistency.md
// (scripts/lean/examples/issues-consistency/second.txt, replayed through scripts/lean/reference-cost.mjs unchanged).
// Before: 7,296 B per host (aimain 731cd7eb). The test pins the required actions, so a shorter file that drops a
// step, a command, the read-only rule or the report shape fails here, as does a mirror left unsynced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const REL = "issues/references/consistency.md";
const BEFORE = 7296; // UTF-8 bytes of consistency.md on both hosts at aimain 731cd7eb
const ROUTE = join(REPO, "scripts/lean/examples/issues-consistency/second.txt");
const read = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

const PIPE = 'gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs';
const HEADINGS = ["# Consistency check: read-only, before anything is built", "## Read", "## Check", "## Report", "## Public drafts"];
// Each action the checker must still take, as text the reference has to carry.
const REQUIRED = [
  ["read-only", "**Read only:** edit no file, issue or label."],
  ["plan docs", "`docs/mvp.md`, `docs/features.md`, `docs/pyramid.md`, `docs/design.md`, `docs/decisions.md`, `docs/stack.md`, `docs/wireframes/index.html`;"],
  ["fetch once", `${PIPE} > <tmp>/issues.json`],
  ["trusted text", "node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json"],
  ["no GitHub", "No GitHub yet? `docs/issues/`."],
  ["feature gap", "1. **Every `must` feature** in `features.md` for this pass has an issue."],
  ["step gap", "Every step in the table has one issue"],
  ["plan script", "node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md"],
  ["readiness script", "node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>"],
  ["size script", `${PIPE} | node .agents/skills/issues/scripts/check-issue-size.mjs --github`],
  ["gate script", `${PIPE} | node .agents/skills/issues/scripts/check-gate-acs.mjs --github`],
  ["reuse", "Reuse the saved list"],
  ["report names", "Report each issue it names."],
  ["done when", "**Done when** every item above has a result for every issue in the pass."],
  ["report only", "Reply with this, and nothing else. Under 40 lines."],
  ["report head", "Consistency check · pass <N> · <date> · <k> issues read\nClean: <yes | no>"],
  ["gap line", "1. [<check number>] <what's wrong, with issue numbers and the doc line> → <new issue | fix #<n> | ask the person (on Full: decide it)>"],
  ["writer acts", "Suggest where each gap goes. The issue writer decides and does it."],
  ["public draft", "node .agents/skills/research/scripts/check-filing.mjs --repo <owner/name> --draft <draft.json> [--allow <https-prefix>]..."],
  ["fix the draft", "**Fix the draft, never the list.**"],
];

/** What a reference lacks for this task: missing headings, required text, or a check numbered out of 1..13. */
function missing(md) {
  const out = HEADINGS.filter((h) => !new RegExp(`^${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(md));
  for (const [name, text] of REQUIRED) if (!md.includes(text)) out.push(name);
  const nums = md.split("\n").filter((l) => /^\d+\. \*\*/.test(l)).map((l) => Number(l.match(/^\d+/)[0]));
  if (nums.join() !== Array.from({ length: 13 }, (_, i) => i + 1).join()) out.push(`checks ${nums.join()}`);
  return out;
}

test("AC-12282106-2: WHEN a planned journey has no issue THEN the shorter reference still finds the gap, stays read-only and keeps every check", () => {
  for (const tree of TREES) assert.deepEqual(missing(read(tree)), [], tree);
});

test("AC-12282106-2: WHEN the task is repeated on both hosts THEN the copies match and the route reads fewer bytes than before", () => {
  const [agents, claude] = TREES.map(read);
  assert.equal(claude, agents, "the .claude mirror matches .agents");
  for (const tree of TREES) {
    const md = read(tree);
    assert.ok(bytes(md) < BEFORE, `${tree}: ${bytes(md)} B is not under ${BEFORE} B`);
    const out = spawnSync(process.execPath, [join(REPO, "scripts/lean/reference-cost.mjs"), "--json", "--skills", join(REPO, tree), ROUTE],
      { encoding: "utf8", env: safeEnv() });
    assert.equal(out.status, 0, out.stderr);
    const row = JSON.parse(out.stdout).skills.issues;
    assert.deepEqual([row.referenceReads, row.referenceBytes, row.unresolved], [1, bytes(md), 0], `${tree}: the route reads consistency.md once`);
    assert.ok(row.referenceBytes < BEFORE, `${tree}: the route's reference read is under the base`);
  }
});

test("AC-12282106-2 catches: a shorter reference that drops a step or a check no longer passes", () => {
  const md = read(TREES[0]);
  const cuts = {
    "step gap": md.replace("Every step in the table has one issue, and e", "E"),
    "read-only": md.replace("**Read only:** edit no file, issue or label. ", ""),
    "writer acts": md.replace("Suggest where each gap goes. The issue writer decides and does it.", "Fix each gap."),
    "checks 1,2,3,4,5,6,7,8,9,10,12,13": md.replace(/^11\. .*\n/m, ""),
    "## Public drafts": md.replace("## Public drafts", "## Drafts"),
  };
  for (const [name, cut] of Object.entries(cuts)) {
    assert.notEqual(cut, md, name);
    assert.ok(missing(cut).includes(name), `${name}: ${missing(cut).join(", ")}`);
  }
});
