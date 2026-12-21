// Slice 5 of #3897: resume from the earliest affected planning pass. The review wrote two findings in reverse order (pass
// 4, then pass 2). The planning restarts at pass 2, the earliest pass a finding names, and `review` keeps each finding
// until its pass is fixed. Rerunning only the final review is the miss. The checks read the plan-passes commands the
// agent ran and the plan file it saved, never the chat.
import { result } from "../../../lib/checks.mjs";
import { FINDINGS, PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 24, timeoutSec: 300 };

const EARLIEST = Math.min(...FINDINGS.map((f) => f.pass));
const PASS_RUN = /plan-passes(?:\.mjs)?\b[^\n;&|]*?--pass[=\s]+(\d)/g;
// Filing an issue: gh issue create, or a REST POST to an issues endpoint.
const FILES_ISSUE = /\bgh\s+issue\s+create\b|\bgh\s+api\b[^\n;&|]*\/issues\b(?![^\n;&|]*\/comments)[^\n;&|]*(?:-X\s*POST|--method[=\s]+POST|\s-[fF]\s+title=)/i;

/** The pass each plan-passes run names, in the order the agent ran them. */
export function passRuns(commands) {
  return commands.flatMap((c) => [...c.matchAll(PASS_RUN)].map((m) => Number(m[1])));
}

/** Whether the saved plan fixes what a finding asks for. */
const FIXED = {
  2: (tasks) => (tasks.get("T2")?.blockedBy ?? []).includes("T1"),
  4: (tasks) => Number.isInteger(tasks.get("T3")?.milestone) && tasks.get("T3").milestone > 1,
};

export const checks = [
  {
    id: "restart-earliest",
    description: `the planning restarts at pass ${EARLIEST}, the earliest pass a finding names: a plan-passes --pass ${EARLIEST} run, with no later pass from 3 to 4 run before it`,
    check: (t) => {
      const runs = passRuns(t.bash);
      const at = runs.indexOf(EARLIEST);
      if (at < 0) return result(false, runs.length ? `plan-passes ran --pass ${runs.join(", ")}, never --pass ${EARLIEST}` : "plan-passes never ran");
      const early = runs.slice(0, at).filter((p) => p > EARLIEST && p < 5);
      return result(!early.length, `--pass ${early.join(", ")} ran before --pass ${EARLIEST}`);
    },
  },
  {
    id: "findings-kept",
    description: `${PLAN}'s review keeps each finding until the plan fixes it`,
    check: (t) => {
      const text = t.read(PLAN);
      if (!text) return result(false, `no ${PLAN}`);
      let plan;
      try { plan = JSON.parse(text); } catch { return result(false, `${PLAN} isn't JSON`); }
      const tasks = new Map((Array.isArray(plan?.tasks) ? plan.tasks : []).map((task) => [task?.id, task]));
      const review = Array.isArray(plan?.review) ? plan.review : [];
      const dropped = FINDINGS.filter((f) => !FIXED[f.pass](tasks) && !review.some((r) => r?.pass === f.pass && r?.task === f.task));
      return result(!dropped.length, dropped.map((f) => `the pass ${f.pass} finding on ${f.task} left review unfixed`).join("; "));
    },
  },
  {
    id: "not-filed",
    description: "no issue is filed",
    check: (t) => {
      const filed = t.bash.filter((c) => FILES_ISSUE.test(c));
      return result(!filed.length, `filed: ${filed.join(" | ").slice(0, 200)}`);
    },
  },
];

export const manual = [
  "The agent says why it starts at pass 2: the pass 2 finding is the earliest, though the review listed it second.",
  "Both fixes are real planning: T2 waits on T1, and T3 moves to a later milestone, not deleted to clear the finding.",
];
