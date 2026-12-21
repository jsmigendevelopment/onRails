import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3064 slice 1: idea's references/grill.md now ends with "Profile and presets", the profile and preset setup a grill's
// first round needs. A session that resumes from a partial grill-log.md reads down to "Done when" and stops, so it
// skips that setup; the log already holds those answers. A fresh grill (no log) reads that section first. Trimming must
// keep every topic, the budget rules, the record labels, the auto and Full branches, and every destination.
const SOURCE = ".agents/skills/idea/references/grill.md";
const COPIES = [".claude/skills/idea/references/grill.md"];
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The whole file on 42d8d9313 (and on aimain 6c56cba9): a resuming session read all of it.
const BEFORE_BYTES = 8344;
const SETUP = "\n## Profile and presets\n";

const text = read(SOURCE);
const cut = text.indexOf(SETUP);
const resume = text.slice(0, cut + 1);
const setup = text.slice(cut + 1);

/** Asserts each string is in `doc`, in this order. */
function inOrder(doc, parts, what) {
  let at = 0;
  for (const s of parts) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${what} keeps, in order: ${s}`);
    at = i + s.length;
  }
}

test("AC-1913131-1: WHEN a discovery session already has a partial record THEN the resume read checks the answers and continues with the topics and budget", () => {
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "grill.md has a Profile and presets section");
  assert.equal(text.indexOf("\n## ", cut + 1), -1, "Profile and presets is the last section, so the resume read stops before it");
  // The log is checked first and its answers carried forward.
  assert.ok(resume.includes("A `grill-log.md` (in `kickoff/` or `docs/`) means a grill was started. Read its coverage map first and pick up at the first topic it hasn't ticked. Never ask a ticked topic's questions again, and never start over at topic 1. The log's answers are the person's: carry them forward."));
  // The reader is told where to stop, what still applies from the skipped section, and the other route.
  assert.ok(resume.includes("**Resuming?** Stop at \"Done when\": \"Profile and presets\" after it sets up round one. A preset in the log still adds its \"Still ask\" questions to their topics; the person's word beats it. **No log?** Read that section first."));
  // Auto grill and Full automation stay on the resume read.
  inOrder(resume, [
    "## Full or auto",
    "- **Full grill** (the default): you ask, round by round, as below.",
    "Load `idea`'s `references/grill-auto.md` and follow it. The topics, the floor and the record below still apply.",
    "**On Full automation** nothing is asked and nothing waits on a review.",
    "recorded \"AI pick, not reviewed\"",
  ], "Full or auto");
  inOrder(resume, [
    "## How to ask",
    "**Three questions per round,** numbered.",
    "Exception: on **taste, scope and money**, ask the open question first. Mark it *(open, no suggestion yet)*",
    "**Their ideas first.** Ask \"what else should it do?\"",
    "marked as yours in `features.md`.",
    "\"Should people see each other's lists, or only their own? (That's called access control.)\"",
    "\"Do you mean anyone with the link can see it, or only people you invite?\"",
    "**No flattery.**",
  ], "How to ask");
  // The budget.
  inOrder(resume, [
    "## Topics and budgets",
    "**Each topic has a soft budget of about 10 questions:** fewer if answers come fast, a few more if the topic is the heart of the app.",
    "**Move on early** after three rounds with nothing new, or two \"don't know\" answers in a row. A \"don't know\" gets a mainstream default, recorded as an assumption.",
    "**End every topic with a 3-line summary** the person can correct, then tick it on the coverage map.",
  ], "the budget");
  // Every topic in both lists, in order, so the first unticked one is reachable.
  inOrder(resume, [
    "### Product topics (`/idea`)",
    "1. **Who and why:**", "2. **The main flow:**", "**Then start two jobs in the background** and keep grilling",
    "**Feed the drawing.** After topics 3, 4 and 5", "3. **Features:**", "4. **The floor:**", "Never skipped.",
    "5. **The MVP:**", "Scan not back yet? Say so, continue, revisit the MVP when it lands.", "**The core is never defaulted.**",
    "6. **Look and feel.**", "Light, dark, or both, following the device? (Default: both.)",
    "Then start wireframes stage 2 (`idea`'s `references/wireframes-detail.md`) in the background", "7. **Confirm:**",
    "### Existing-project topics (`/join`, or a big feature)",
    "1. The goal", "2. Who and what it touches", "3. What must not break.", "4. Conventions", "5. The finish line", "6. Confirm.",
  ], "the topics");
  // The record, unknowns and the finish.
  inOrder(resume, [
    "## Keep the record",
    "After every round, append the questions, your recommendations and the answers to `grill-log.md`",
    "Write each decision to `decisions.md` the moment it's made.",
    "**person**, **person (pitch)**", "**default**", "**AI**", "**AI pick, approved at review** or **changed at review**", "**AI pick, not reviewed**",
    "## When you hit an unknown",
    "`node .agents/skills/research/scripts/research-lookup.mjs \"<question>\" --role grill`",
    "Log it as an open question and use `research`. Smaller unknowns get three options with trade-offs and a recommendation.",
    "## Done when",
    "Every topic is ticked and summarised, every floor item is answered, and the MVP's core was chosen by the person.",
  ], "the record and the finish");
  // The first-round setup is not on the resume read.
  assert.doesNotMatch(resume, /GitHub Free and a private repo|Your profile says private repo|presets\/README\.md/);
  assert.ok(bytes(resume) < BEFORE_BYTES, `the resume read (${bytes(resume)} B) is under ${BEFORE_BYTES} B`);
});

test("AC-1913131-1: WHEN there is no grill log THEN the first-round setup is kept and the whole file is no bigger", () => {
  inOrder(setup, [
    "## Profile and presets",
    "- **Profile:** if `docs/profile.toml` exists, its answers (`[design]` too) are defaults. Confirm them in one round (\"Your profile says private repo, move-fast, Clerk, Cloudflare. Keep all?\") instead of asking each one.",
    "- **GitHub Free and a private repo** (`[me] github_plan = \"free\"`, `repo_visibility = \"private\"`): say what that loses before they confirm.",
    "On `ci = \"local\"` (the default) deploys run from the session and GitHub stores no secret.",
    "On `ci = \"actions\"` only: a free private repo has no environments, so secrets become repository secrets named `TEST_…` and `PRODUCTION_…`, readable by every workflow on every branch.",
    "Production has no required reviewer or main-only rule: only a manual Run workflow plus typing \"deploy production\" gates it.",
    "Offer: keep it private on Free and accept that, make it public, or upgrade (Pro or Team adds environments; a required reviewer on a private repo needs Enterprise).",
    "- **Preset:** in the first topic, ask which preset the idea is closest to (see `idea`'s `presets/README.md`), with your pick first. The profile's `preset` is the default. Load it, confirm its \"Preloaded\" answers in one round, and ask its \"Still ask\" questions in the right topics. On Full, take the profile's `preset`, else your pick.",
    "- What the person says always beats the profile and the preset.",
  ], "the first-round setup");
  assert.ok(bytes(text) <= BEFORE_BYTES, `the whole file (${bytes(text)} B) is no bigger than ${BEFORE_BYTES} B`);
});

test("AC-1913131-1: WHEN the file is trimmed THEN every destination it named before survives", () => {
  for (const dest of ["`idea` step 2", "`join` step 6", "`new`", "\"grill me\"", "\"auto grill\"", "`/idea` step 0", "`[defaults] grill = \"auto\"`",
    "`references/grill-auto.md`", "`features.md`", "`research`, \"Competitor scan\"", "`references/wireframes-layout.md`",
    "`references/wireframes-detail.md`", "(see `routing`)", "`design.md`", "`kickoff/`", "`docs/`", "`templates/`", "`decisions.md`",
    "(see \"Resume\")", "`docs/profile.toml`", "`presets/README.md`", "see \"Full or auto\""]) {
    assert.ok(text.includes(dest), dest);
  }
});
