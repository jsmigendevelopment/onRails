import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3052 slice 2: afk/SKILL.md reads the short-break route first (duration, the gate, presence, the state note, the
// loop and the return) and stops at "**Short break: stop here.**". The long-only parts (the Recommended question and
// the safety basics) and the References table that loads references/overnight.md come after it. A shorter short-break
// read must not lose a duration branch, a stop check, the return step or the pointer to the overnight rules.
const SOURCE = ".agents/skills/afk/SKILL.md";
const COPY = ".claude/skills/afk/SKILL.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 57f67e9e): a short break read all of it.
const BEFORE_BYTES = 6590;
const STOP = "**Short break: stop here.** A long break reads on.";

const text = read(SOURCE);
const cut = text.indexOf(STOP);
const short = text.slice(0, cut + STOP.length);
const rest = text.slice(cut + STOP.length);

const inOrder = (doc, lines, where) => {
  let at = 0;
  for (const s of lines) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${where} keeps, in order: ${s}`);
    at = i + s.length;
  }
};

test("AC-1913022-1: WHEN the person steps away for lunch THEN the short read keeps the duration, return and stop checks and points to the overnight rules", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "afk has the short-break stop line");
  // Duration: every branch of "How long?", so lunch lands on the short break and the others still route away.
  inOrder(short, [
    "1. **How long?** Below Full, ask, or read it from what the person said (\"going to lunch\" is a short break, \"good night\" is the night). On Full, don't ask: read it from what they said, and if they said nothing, it's long with no hard stop.",
    "**\"brb\", \"hold on\" or \"pause\" on its own** is a pause, not this skill: follow \"Pause and stop\" in `ask`. \"I'm done for the day\" with no loop to keep going is a stop.",
    "**Short break** (under about 2 hours): the loop keeps going as normal. Below Full, anything that needs the person waits for them. On Full, only the exceptions in `automation`'s `references/full.md` wait.",
    // The overnight rules are a separate file, named but not part of the short read.
    "**Long** (the night, or longer): the full unattended rules, watchdog and hard stop in `references/overnight.md`. Load it now.",
    "**Hands-on:** no loop. Write the state note (step 4) and stop.",
    "**Recommended:** the overnight loop is off. For a long break, ask the question in \"Long break only\".",
    "**Full:** keep building. Ask nothing in this skill",
  ], "the short read");
  // Stop checks: the identity gate and its verdicts, the step a short break skips, the hard stop and stopping what started.
  inOrder(short, [
    "verdict=$(node .agents/skills/ask/scripts/preflight-identity.mjs --unattended) || {",
    "'GitHub agent identity · narrow') ;;",
    "*) printf '%s\\n' 'GitHub agent identity check returned no usable verdict.'; exit 1 ;;",
    "**Done when** the exit is zero and the checker prints an explicit verdict.",
    "Any other result ends `/afk` before changing presence or timers.",
    "2. **Long only:** confirm the safety basics in \"Long break only\" below. A short break skips this step.",
    "--until <the hard stop, ISO time in UTC>",
    "No hard stop (Full automation, none set)? Pass `--open-ended` instead of `--until`: that away never goes stale.",
    "- the hard stop, or \"none\".",
    "`node .agents/skills/ask/scripts/procs.mjs list --mine`, then `procs.mjs stop <id>` for each.",
    "Long: under `references/overnight.md`. Short: as normal (step 1).",
    "it starts no work of its own while the person is away.",
  ], "the short read");
  // Return: how /afk closes when the person is back.
  assert.match(short, /When the person returns, `back` closes this section: the live thread never edits `docs\/state\.md`, it hands the closure to the loop as a pull request and reports "Asked the loop to close \/afk by PR" with the link\./);
  // The long-only parts are not in the short read.
  assert.doesNotMatch(short, /test credentials only|Keep building while you're away, or finish|`git rev-parse origin\/main`|\| `references\/overnight\.md` \|/);
  const bytes = Buffer.byteLength(short, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `the short-break read is ${bytes} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913022-1: WHEN the break is long THEN the rest keeps the Recommended question, the safety basics and the overnight load", () => {
  inOrder(rest, [
    "## Long break only",
    "**Recommended level:** ask *\"Keep building while you're away, or finish what's in flight and stop?\"* Recommend keep building if main is green (the `Main's checks:` line in `docs/state.md` says pass).",
    "**Step 2, the safety basics:**",
    "agents have **test credentials only;**",
    "main's checks are green: the `Main's checks:` line in `docs/state.md` says `Checks: pass @` main's current full sha (`git rev-parse origin/main`). Missing, older or a fail? Run \"Check main\" (`coordinate` step 8) in a background sub-agent (rule 17), or pass it to the loop; don't wait for it.",
    "## References",
    "| `references/overnight.md` | Long break only (the night, or longer): the unattended rules, the watchdog and the hard stop. Never for a short break. |",
  ], "the long-break rest");
});

test("AC-1913022-1: WHEN the file is reordered THEN every destination and presence rule it named before survives", () => {
  const destinations = [
    "`references/overnight.md`", "`automation`'s `references/full.md`", "`docs/stack.md`", "`docs/state.md`",
    "\"Pause and stop\" in `ask`", "`../coordinate/board.md`", "\"The Presence tab\"", "`~/.onrails/presence.json`",
    "`~/.onrails/boards/<project>.md`", "`node .agents/skills/coordinate/scripts/board.mjs path`",
    "`node .agents/skills/afk/scripts/worklog.mjs presence afk", "`worklog.mjs pending`", "`worklog.mjs pending --mark`",
    "`ListAgents`", "`SendMessage`", "(`coordinate`, \"Where this runs\")", "\"Merged while away\"", "\"To try\" line",
    "`[board] sheet`", "`[worklog] sheet`", "(rule 17)", "`coordinate` step 8",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `afk still names ${d}`);
  inOrder(text, [
    "--merge \"normal lane, to test\" --pings \"critical only\"",
    "logs the time only if the profile turns the work log on, never inside the repo.",
    "A failed write is an ℹ️ FYI, never a blocker.",
    "**No sheet:** say in one line that cloud sessions on other machines won't know you're away.",
    "Skip any that can't be reached; don't wait for replies.",
    "Follow the afk skill's unattended rules until they're back.",
    "While away, only critical blockers ping; everything else waits on the board for `/back`.",
    "their local log disappears with the container.",
  ], "afk");
});
