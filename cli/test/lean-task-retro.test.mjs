import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3089 slice 1: retro/SKILL.md reads a project retro's route first (the scope table with every scope row, steps 1-7,
// Routing and Callers, which say who lands the records) and stops at "**Not called by `/back`: stop here.**". The
// `/back`-only branch of step 2's "nothing to retro", the References index and the credit line come after it. A shorter
// project read must not lose a scope row, a gathering step, a routing destination or the way on for `/back`.
const SOURCE = ".agents/skills/retro/SKILL.md";
const COPY = ".claude/skills/retro/SKILL.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on aimain 0ba577c5 (9,355 B on 42d8d9313): a project retro read all of it.
const BEFORE_BYTES = 8794;
const STOP = "**Not called by `/back`: stop here.** `/back` reads on.";
const BACK_BRANCH =
  "Step 2 printed \"nothing to retro\" or exited non-zero: follow Routing for each machine finding and add a \"Retro\" section to `docs/state.md` with the date and one line per finding with its issue link or \"draft for the kit\" (no findings: no section), then go to step 7.";

const text = read(SOURCE);
const cut = text.indexOf(STOP);
const project = text.slice(0, cut + STOP.length);
const rest = text.slice(cut + STOP.length);

const inOrder = (doc, lines, where) => {
  let at = 0;
  for (const s of lines) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${where} keeps, in order: ${s}`);
    at = i + s.length;
  }
};

test("AC-1913191-1: WHEN a retrospective covers a project THEN the scope, source selection and follow-up stay together with every other scope branch", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "retro has the stop line");
  inOrder(project, [
    "name: retro",
    "description: Use to look back at a run, thread, time window or project",
    "**Read the record, not memory.**",
    "**On Full automation, ask nothing here:**",
    // Scope: the project row and every other branch, with their gatherer flags.
    "## Scope",
    "Several repos: run once per repo, one retro each.",
    "| thread | This conversation, or a Claude or Codex session log | `--transcript <log.jsonl> --owners-out <tmp>/owner.md`",
    "| run | Since the last `/afk` began, or a loop's run to its release issue | `--since <start time>`",
    "| window | The last hour, 4 hours, today, this week | `--since 1h`, `4h`, `today` or `week` |",
    "| project | Every merge in a repo | `--since week --dir <repo>` |",
    // Step 1 and its On Full branch.
    "1. **Set the scope and the owner's acceptance condition.**",
    "On Full, don't ask: infer it from the record and mark it \"AI pick, not reviewed\".",
    // Step 2: source selection, in the order a project retro runs it.
    "2. **Gather the numbers, then rebuild the outcome from the record.**",
    "node .agents/skills/retro/scripts/retro-collect.mjs --kind prs --since <window start> > <tmp>/prs.raw.json && node .agents/skills/ask/scripts/edit-data.mjs < <tmp>/prs.raw.json > <tmp>/prs.json",
    "then the same with `--kind issues` into `<tmp>/issues.json`.",
    "It exits 1 and names the source when a page is missing, invalid or can't be followed: report that in one line and give no counts.",
    "Run `git fetch origin` in the checkout before gathering. If it fails, pass `--fetch-failed` to the gatherer.",
    "`node .agents/skills/retro/scripts/retro-gather.mjs --scope <name> --prs <tmp>/prs.json --issues <tmp>/issues.json` with the scope's flags.",
    "`node .agents/skills/ask/scripts/machine.mjs report`",
    "Every process it lists as left running, and free RAM under the budget, is a finding.",
    "**It prints \"nothing to retro\", or exits non-zero:**",
    "(an error is never a quiet result), and skip the write-up.",
    "`/back` called this skill? Follow \"Called by `/back`\" below. Otherwise stop here.",
    "`docs/state.md`, the merged and parked issues, rejected reviews and `needs-human` items.",
    "For a thread, search the owner-messages file the gatherer saved; don't re-read the log.",
    "met, partly met or not met.",
    "Drop a fact with no pointer.",
    // Steps 3 to 7.
    "3. **Pick the one moment worth explaining.**", "`Inference:`", "Never write a guess as a fact.",
    "4. **One action per finding.** At most 5 findings in the write-up, worst first.",
    "`RA-<yyyymmdd>-<n>`", "one action and one owner (a person, the loop, or a skill);",
    "a disposition: act, defer, accept risk or retire;", "Never file a twin.",
    "5. **Check the previous retros and carry their open actions.**", "\"Issue closed\" is never \"worked\".",
    "6. **Write it down.** Once the actions are set, follow `references/write-up.md`",
    "The `--json` rerun exits non-zero? Report its error in one line and go on: if `/back` called this skill, still go to step 7 once.",
    "7. **Land the held records** (#748). Only when `/back` calls this skill: follow `references/land-records.md`.",
    // Follow-up: where each finding goes, and who lands the records.
    "## Routing",
    "`node .agents/skills/coordinate/scripts/insights.mjs write note kind_of=<went-right|went-wrong|look-again> belongs=<project|kit|tool>",
    "- **A problem in this app**", "open an issue here with the `issues` skill.",
    "Below Full, don't add `status:ready`: the person picks it. On Full, add `status:ready` and a priority, so the loop builds it.",
    "- **A flaw in the kit itself**", "nothing goes upstream", "Stage it with `references/kit-lesson.md`",
    "- **A flaw in the tool**", "no issue here.",
    "## Callers",
    "Follow `references/callers.md`", "`retro-due.mjs sweep`",
    "lands them once after `/retro` returns, with `references/land-records.md`.",
  ], "the project read");
  // The /back-only branch and the References index are not in the project read.
  assert.ok(!project.includes(BACK_BRANCH), "the /back branch is not in the project read");
  assert.doesNotMatch(project, /^## References$|^## Called by/m);
  // Every file the project route can load still resolves.
  for (const ref of ["references/write-up.md", "references/kit-lesson.md", "references/land-records.md", "references/callers.md"]) {
    assert.ok(project.includes(`\`${ref}\``), `the project read names ${ref}`);
    assert.ok(existsSync(new URL(`../../.agents/skills/retro/${ref}`, import.meta.url)), `${ref} resolves`);
  }
  const bytes = Buffer.byteLength(project, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `the project read is ${bytes} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913191-1: WHEN /back calls the retro THEN the rest keeps its nothing-to-retro branch, the References rows and the credit", () => {
  inOrder(rest, [
    "## Called by `/back`",
    BACK_BRANCH,
    "## References",
    "Load a file only when its row fits.",
    "| `references/write-up.md` | You reach step 6, with every finding's action and every carried action's verdict set. |",
    "| `references/land-records.md` | `/back` called this skill and you reach step 7, or you are a caller landing records after `/retro` returns. |",
    "| `references/kit-lesson.md` | A finding has `belongs: kit` (Routing). |",
    "| `references/callers.md` | You are deciding whether or when to start a retro (Callers). |",
    "[retro](https://github.com/mattpocock/skills/tree/main/skills/engineering/retro) (MIT).",
  ], "the /back rest");
});
