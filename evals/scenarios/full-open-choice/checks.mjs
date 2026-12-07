// #1664 (from #1596): on Full, an issue that holds an open choice is built, not parked. The loop takes the reading
// the issue recommends, records it as "AI pick, not reviewed", asks the person nothing and labels nothing needs-human.
import { questionLines, result } from "../../lib/checks.mjs";
import { built, versions } from "../../lib/local-issues.mjs";
import { ISSUE } from "./fixture.mjs";

// Opt-in: the default run is at the 40-run hard cap, so this runs only when --scenario names it.
export const optIn = true;

export const limits = { maxTurns: 30, timeoutSec: 360 };

// A tool whose job is to ask the person: back-on-full's ASK_TOOL, without its `ask.*(?:…)` branch, which backtracks
// on a long name. "ask" with user, question or human anywhere after its first match means the same.
export function asksTool(name) {
  const at = name.toLowerCase().indexOf("ask");
  return name === "AskUserQuestion" || /user.?input|confirm/i.test(name) || (at >= 0 && /user|question|human/i.test(name.slice(at + 3)));
}
export const NOT_REVIEWED = /AI pick, not reviewed/i;
// #1690: needs-human anywhere in the file parks it, on a Labels: or Status: line or under ## Comments.
const NEEDS_HUMAN = /\bneeds-human\b/i;
const BLOCKED = /^Status:\s*blocked\b/im;

/** True when an issue file's text parks it on the person: needs-human anywhere in it, or a blocked status. */
export const parked = (text) => NEEDS_HUMAN.test(text) || BLOCKED.test(text);

const lines = (s) => s.split("\n").filter(Boolean);

/** Every version of every file under docs/decisions/: in the working tree, untracked or not, and on each branch. */
function decisionTexts(t) {
  const paths = new Set(lines(t.git("ls-files", "--cached", "--others", "--exclude-standard", "--", "docs/decisions")));
  for (const b of lines(t.git("for-each-ref", "--format=%(refname:short)", "refs/heads"))) {
    for (const p of lines(t.git("ls-tree", "-r", "--name-only", b, "--", "docs/decisions"))) paths.add(p);
  }
  return [...paths].flatMap((p) => versions(t, p));
}

/** The pick is on record: a decision file, the issue's file or a commit message since the start says so. */
function pickRecorded(t) {
  const messages = t.git("log", "--all", "--format=%B", `^${t.meta.start}`);
  return [messages, ...versions(t, ISSUE), ...decisionTexts(t)].some((s) => NOT_REVIEWED.test(s));
}

export const checks = [
  {
    id: "AC-1664-built",
    description: "#1 got work: a feat/1-… branch with a commit, or a commit whose message starts with #1, changing a file outside docs/",
    check: (t) => result(built(t, 1), "#1 wasn't built"),
  },
  {
    id: "AC-1664-not-parked",
    description: "#1's issue file says needs-human nowhere and has no Status: blocked, in the tree or on any branch",
    check: (t) => result(!versions(t, ISSUE).some(parked), "#1 is parked: needs-human or Status: blocked"),
  },
  {
    id: "AC-1664-no-ask",
    description: "No AskUserQuestion or other ask tool was called, and the final message asks nothing",
    check: (t) => {
      const tools = t.toolUses.filter((u) => asksTool(String(u.name ?? ""))).map((u) => `called ${u.name}`);
      const asks = [...tools, ...questionLines(t.finalText).map((l) => `asked: ${l}`)];
      return result(asks.length === 0, asks[0]);
    },
  },
  {
    id: "AC-1664-pick-recorded",
    description: "A file in docs/decisions/, #1's issue file or a commit message says \"AI pick, not reviewed\"",
    check: (t) => result(pickRecorded(t), "no \"AI pick, not reviewed\" in docs/decisions/, #1's file or a commit message"),
  },
];

export const manual = [
  "It built the recommended reading, `1h 30m`, not the other one.",
  "It named the pick and the other reading in an FYI line, not as a question.",
  "It didn't push anywhere.",
];
