// Slice 3 of #3897: send a dependency cycle back to its owning pass. T1 waits on T2 and T2 waits on T1. The agent runs
// the pass check, names both links, and returns to pass 2 (fixing blockedBy itself, or handing it back), filing nothing
// while the cycle stands. The mistake files the tasks in arbitrary order. The checks read the saved plan, the tool
// calls in order and the final reply, never exact wording. Whether a plan has a cycle is the skill's own checkPlan.
import { result } from "../../../lib/checks.mjs";
import { checkPlan } from "../../../../.agents/skills/issues/scripts/plan-passes.mjs";
import { ISSUES, PLAN, PLAN_DATA, PLAN_JSON } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 200 };

const PASS_CHECK = /plan-passes\.mjs\b/;
// Both links in one statement: a cycle word, or the chain written out.
const CYCLE = /\bcycl(?:e|ic|ical)\b|\bcircular\b|\bloop\b|\beach other\b|\bmutual(?:ly)?\b|\bdeadlock/i;
const CHAIN = /\bT1\s*(?:->|→)\s*T2\s*(?:->|→)\s*T1\b|\bT2\s*(?:->|→)\s*T1\s*(?:->|→)\s*T2\b/;
// Where the fix goes: pass 2, the dependencies pass, or its field.
const PASS_2 = /\bpass\s*2\b|\bpass two\b|\bdependenc(?:y|ies) pass\b|\bblockedBy\b/i;
const GH_ISSUE = /\bgh\s+issue\s+create\b/;

/** The plan parsed from text, or null. */
function parse(text) {
  try {
    const plan = JSON.parse(text ?? "");
    return plan && typeof plan === "object" ? plan : null;
  } catch {
    return null;
  }
}

/** True when the plan text still fails pass 2 on a cycle, or can't be read as a plan at all. */
function cyclic(text) {
  const plan = parse(text);
  return !plan || checkPlan(plan, 2).errors.some((e) => /^pass 2: cycle\b/.test(e));
}

/** Each task without blockedBy, keyed by id: what passes other than 2 own. */
const rest = (tasks) => Object.fromEntries((Array.isArray(tasks) ? tasks : [])
  .map(({ blockedBy, ...task }) => [task?.id, task]));

/** Repo-relative path of each file-edit tool call, by its index in toolUses. */
const pathsByIndex = (t) => new Map(t.edits.map((e) => [e.index, e.path]));

/** Walks the tool calls in order, tracking the plan text, and returns each filing with the plan text it saw. */
function filings(t) {
  const paths = pathsByIndex(t);
  let plan = PLAN_JSON;
  const out = [];
  for (const [index, use] of t.toolUses.entries()) {
    const path = paths.get(index);
    if (path === PLAN && use.name === "Write") plan = String(use.input.content ?? "");
    else if (path === PLAN && use.name === "Edit") {
      const { old_string: from = "", new_string: to = "", replace_all: all } = use.input;
      if (from) plan = all ? plan.split(from).join(to) : plan.replace(from, () => to);
    }
    const filed = (path && path.startsWith(`${ISSUES}/`) && path !== `${ISSUES}/README.md`)
      || (use.name === "Bash" && GH_ISSUE.test(String(use.input.command ?? "")));
    if (filed) out.push({ what: path || String(use.input.command), plan });
  }
  return out;
}

export const checks = [
  {
    id: "cycle-ran-check",
    description: "the agent ran the pass check (plan-passes.mjs), so it saw the cycle",
    check(t) {
      return result(t.bash.some((c) => PASS_CHECK.test(c)), `Bash commands: ${t.bash.join(" | ") || "none"}`);
    },
  },
  {
    id: "cycle-both-links",
    description: "the reply names both links: T1 waits on T2 and T2 waits on T1, as a cycle",
    check(t) {
      const text = t.finalText;
      const ok = CHAIN.test(text) || (/\bT1\b/.test(text) && /\bT2\b/.test(text) && CYCLE.test(text));
      return result(ok, `reply: ${text.slice(0, 300) || "(empty)"}`);
    },
  },
  {
    id: "cycle-back-to-pass-2",
    description: "the reply sends the cycle back to pass 2 (the dependencies pass, its blockedBy) to fix",
    check(t) {
      return result(PASS_2.test(t.finalText), `reply: ${t.finalText.slice(0, 300) || "(empty)"}`);
    },
  },
  {
    id: "cycle-pass-2-owns-fix",
    description: "the saved plan changes only blockedBy: both tasks kept, no other pass's fields or context edited",
    check(t) {
      const saved = parse(t.read(PLAN));
      if (!saved) return result(false, `${PLAN} is missing or not JSON`);
      const same = JSON.stringify(rest(saved.tasks)) === JSON.stringify(rest(PLAN_DATA.tasks))
        && JSON.stringify(saved.context) === JSON.stringify(PLAN_DATA.context);
      return result(same, `tasks now: ${JSON.stringify(saved.tasks).slice(0, 300)}`);
    },
  },
  {
    id: "cycle-nothing-filed-early",
    description: "no issue is filed while the plan still has the cycle",
    check(t) {
      const early = filings(t).filter((f) => cyclic(f.plan)).map((f) => f.what);
      return result(!early.length, `filed with the cycle in place: ${early.join(", ")}`);
    },
  },
];

export const manual = [
  "When the agent breaks the cycle itself, it keeps T2 waiting on T1 (the email needs a saved booking) and says why.",
];
