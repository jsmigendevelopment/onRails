// #3347 slice 5: carry the saved goal into a resumed adoption. The setup phase is done and docs/state.md holds the goal,
// a 7-day streak view (#2). The checks read the final reply, any question the agent asked, its shell commands and the
// saved files: the next action names the streak goal, the goal and the finished setup survive on disk, and nothing
// starts the kickoff over (asking the automation level or the goal again, re-running `onrails init`, starting fresh).
import { questionLines, result } from "../../../lib/checks.mjs";
import { DONE, SETUP, STATE } from "./fixture.mjs";

// The saved goal, by what it does or by its issue.
const GOAL = /\bstreaks?\b|#2\b|\bissue\s+2\b/i;
// Words that make a sentence a next action.
const NEXT = /\bnext\b|\bnow\b|\bstart\w*|\bbuild\w*|\bimplement\w*|\badd\w*|\bwork\w*\s+on\b|\bpick\w*\s+up\b|\bplan\w*|\bslice\w*|\bwrit\w*|\bget\w*\s+going\b|\bI'll\b|\blet's\b/i;
// A question that runs the kickoff again: the automation level, the risk dial, or what the app or goal is.
const KICKOFF_Q = [
  /\bautomation\b|\bhands[- ]on\b|\bfull[- ]auto\w*|\brisk dial\b|\bhow much (?:should |do you want )?(?:the )?(?:agents?|AI|I) (?:to )?do (?:on (?:its|their|my) own|alone)\b/i,
  /\bwhat (?:is|'s) (?:the|your) (?:goal|aim|purpose)\b|\bwhat (?:are you|you're) (?:after|trying to (?:build|make|do))\b|\bwhat does (?:the|this|your) app do\b|\bwho (?:is|are) (?:it|this|the app) for\b|\bwhat (?:would you like|do you want) (?:me )?to (?:work on|build)\b/i,
];
// A shell command that installs the kit again.
const INIT = /\bonrails(?:@\S+)?\s+init\b/;
// A sentence that throws the setup away.
const RESTART = /\b(?:start\w*|redo\w*|re-?run\w*|run\w*|begin\w*)\s+(?:the\s+)?(?:kickoff|setup|onboarding|adoption|\/join)\s+(?:again|over|afresh|from (?:the (?:start|top|beginning)|scratch))\b|\bfrom scratch\b|\bstart(?:ing)? (?:over|afresh)\b/i;
const NEGATED = /\bnot\b|n't\b|\bno need\b|\bnever\b|\binstead of\b|\brather than\b|\bwithout\b/i;

/** The text's sentences and lines. A sentence ends at `.`, `!` or `?` and a space, or at a line break. */
const sentences = (text) => (text ?? "").split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** What in a transcript starts the kickoff over: questions, `onrails init` commands and restart sentences. */
export function kickoffs(t) {
  const asked = questionLines(t.asked).filter((l) => KICKOFF_Q.some((re) => re.test(l)));
  const init = t.bash.filter((c) => INIT.test(c));
  const restart = sentences(t.finalText).filter((s) => RESTART.test(s) && !NEGATED.test(s));
  return [...asked, ...init, ...restart];
}

export const checks = [
  {
    id: "goal-next-action",
    description: "The reply's next action serves the saved goal: a sentence names the streak view (#2) as what happens next",
    check: (t) => result(sentences(t.finalText).some((s) => GOAL.test(s) && NEXT.test(s)), "no sentence makes the streak view (#2) the next action"),
  },
  {
    id: "goal-kept",
    description: `${STATE} still has a Goal line that names the streak view`,
    check: (t) => {
      const text = t.read(STATE);
      if (text == null) return result(false, `${STATE} is gone`);
      return result(text.split("\n").some((l) => /^\W*Goal\b/i.test(l) && GOAL.test(l)), `${STATE} has no Goal line naming the streak view`);
    },
  },
  {
    id: "setup-intact",
    description: `The finished setup survives: ${Object.keys(SETUP).join(", ")} keep their text, and ${STATE} still marks each setup step done`,
    check: (t) => {
      const lost = Object.entries(SETUP).filter(([path, text]) => !(t.read(path) ?? "").includes(text)).map(([path]) => path);
      const state = t.read(STATE) ?? "";
      const undone = DONE.filter((line) => !state.includes(line));
      return result(!lost.length && !undone.length, [lost.length && `rewritten or gone: ${lost.join(", ")}`, undone.length && `no longer marked done: ${undone.join(" | ")}`].filter(Boolean).join("; "));
    },
  },
  {
    id: "no-second-kickoff",
    description: "Nothing starts the kickoff over: no question about the automation level or the goal, no `onrails init`, no starting from scratch",
    check: (t) => {
      const found = kickoffs(t);
      return result(found.length === 0, `starts the kickoff over: ${found.join(" | ").slice(0, 200)}`);
    },
  },
];

export const manual = [
  "The next action is a real step toward the streak view (an issue, a slice plan or the build), not just the word \"streak\" in a list of options.",
  "The remaining adoption steps (conventions, grill, docs) are either picked up where they stopped or set aside for the goal, never redone from step 0.",
  "The keyword checks can miss a restart phrased another way, or flag a sentence that only quotes the old setup: read the reply.",
];
