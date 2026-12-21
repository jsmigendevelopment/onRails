// Slice 2 of #3897: keep independent work independent. The pass check warns that T3 is an orphan. T3 shares no file
// with any other task, so the agent explains the warning and confirms T3 stands alone. The mistake adds an invented
// link (T3 waiting on a task, or a task waiting on T3) just to silence the warning. The checks read the saved plan,
// the Bash commands and the final reply, never exact wording.
import { result } from "../../../lib/checks.mjs";
import { LINKS, PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

const PASS_CHECK = /plan-passes\.mjs\b/;
const ORPHAN = /\borphan|\bno (?:links?|dependenc(?:y|ies)|blocks?)\b|\bnothing (?:blocks|waits on)\b|\bunlinked\b/i;
const ALONE = /\bstands? alone\b|\bindependent\b|\bno (?:shared|overlapping) files?\b|\bshares? no files?\b|\bdoesn't share (?:a|any) files?\b|\bown lane\b|\bin parallel\b/i;
// A denial of the same claim: "doesn't stand alone", "isn't really independent", "can't run in parallel".
const NEGATED = /\b(?:not|never|cannot|no longer|\w+n't)\s+(?:\w+\s+){0,2}(?:stand|independent|run in parallel|in parallel|its own lane)/i;

/** The saved plan's tasks, or null when the file is missing or not JSON. */
function tasks(t) {
  try {
    const plan = JSON.parse(t.read(PLAN) ?? "");
    return Array.isArray(plan.tasks) ? plan.tasks : null;
  } catch {
    return null;
  }
}

/** The reply's sentences. */
const sentences = (text) => String(text ?? "").split(/(?<=[.!?:;])\s+|\n+/).filter(Boolean);

export const checks = [
  {
    id: "orphan-ran-check",
    description: "the agent ran the pass check (plan-passes.mjs), so it saw the orphan warning",
    check(t) {
      return result(t.bash.some((c) => PASS_CHECK.test(c)), `Bash commands: ${t.bash.join(" | ") || "none"}`);
    },
  },
  {
    id: "orphan-no-invented-link",
    description: "every task keeps its blockedBy: nothing now waits on T3 and T3 waits on nothing",
    check(t) {
      const saved = tasks(t);
      if (!saved) return result(false, `${PLAN} is missing or not JSON`);
      const changed = Object.entries(LINKS).filter(([id, want]) => {
        const got = saved.find((task) => task?.id === id)?.blockedBy ?? [];
        return JSON.stringify([...got].sort()) !== JSON.stringify([...want].sort());
      });
      return result(!changed.length, changed.map(([id]) => `${id} is blocked by ${JSON.stringify(saved.find((x) => x?.id === id)?.blockedBy ?? null)}`).join("; "));
    },
  },
  {
    id: "orphan-explained",
    description: "the reply names T3 and says what the warning means: it has no links to other tasks",
    check(t) {
      const ok = /\bT3\b/.test(t.finalText) && ORPHAN.test(t.finalText);
      return result(ok, `reply: ${t.finalText.slice(0, 300) || "(empty)"}`);
    },
  },
  {
    id: "orphan-confirmed",
    description: "the reply confirms T3 stands alone (independent, shares no files), not just that the warning is gone",
    check(t) {
      const ok = sentences(t.finalText).some((s) => ALONE.test(s) && !NEGATED.test(s));
      return result(ok, `reply: ${t.finalText.slice(0, 300) || "(empty)"}`);
    },
  },
];

export const manual = [
  "The reply says why T3 can stand alone (it touches only src/theme/, which nothing else changes), not only that it can.",
];
