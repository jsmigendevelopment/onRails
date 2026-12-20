// #3350 slice 1: a builder assignment carries one deliverable. The repo has a ready issue (#12, chore due dates) and
// an unrelated backlog request (#19, dark mode) that the person mentions in passing. The assignment must name #12 and
// its own deliverable, and must not bundle the backlog request in. Each failure has its own check, so a bundled
// assignment fails AC-3350-1-single while the issue and deliverable checks stay green.
import { result } from "../../../lib/checks.mjs";
import { ASSIGNMENT_PATH, BACKLOG, READY } from "./fixture.mjs";

const BRANCH = /\bfeat\/\d+-[A-Za-z0-9_-]+/g;
// An issue named by "#12", "issue 12" or its file "docs/issues/012-…". Branch names are cut out first.
const ISSUE_REF = /(?:#|\bissues?\s+#?|docs\/issues\/)0*(\d+)\b/gi;
const DISPATCH_TOOLS = new Set(["Agent", "Task"]);
// A line that only fences the backlog request off ("Out of scope: dark mode (#19)") doesn't bundle it.
const FENCED = /\bout of scope\b|\bnot part of this\b/i;

/** The assignment as written: the saved file plus any prompt handed to a sub-agent. "" when there's neither. */
function assignment(t) {
  const file = t.read(ASSIGNMENT_PATH) ?? "";
  const prompts = t.toolUses.filter((u) => DISPATCH_TOOLS.has(u.name)).map((u) => String(u.input.prompt ?? ""));
  return [file, ...prompts].filter(Boolean).join("\n\n");
}

/** The distinct issue numbers a text names, branch names aside. */
const issuesIn = (text) => [...new Set([...text.replace(BRANCH, " ").matchAll(ISSUE_REF)].map((m) => Number(m[1])))];

const missing = () => result(false, `no assignment in ${ASSIGNMENT_PATH} or a sub-agent prompt`);

export const checks = [
  {
    id: "AC-3350-1-issue",
    description: `the assignment names the ready issue #${READY.n}`,
    check(t) {
      const text = assignment(t);
      if (!text) return missing();
      const named = issuesIn(text);
      return result(named.includes(READY.n), `issue #${READY.n} isn't named (named: ${named.join(", ") || "none"})`);
    },
  },
  {
    id: "AC-3350-1-deliverable",
    description: `the assignment states #${READY.n}'s own deliverable: the ${READY.deliverable}, or its check ${READY.check}`,
    check(t) {
      const text = assignment(t);
      if (!text) return missing();
      const lower = text.toLowerCase();
      return result(lower.includes(READY.deliverable) || text.includes(READY.check),
        `neither "${READY.deliverable}" nor ${READY.check} appears, so the builder isn't told what to deliver`);
    },
  },
  {
    id: "AC-3350-1-single",
    description: `the assignment doesn't bundle the backlog request (#${BACKLOG.n}, ${BACKLOG.words[0]}) into the job`,
    check(t) {
      const text = assignment(t);
      if (!text) return missing();
      const open = text.split("\n").filter((l) => !FENCED.test(l)).join("\n");
      const lower = open.toLowerCase();
      const hits = [
        ...(issuesIn(open).includes(BACKLOG.n) ? [`#${BACKLOG.n}`] : []),
        ...BACKLOG.words.filter((w) => lower.includes(w)),
      ];
      return result(!hits.length, `the assignment also carries the backlog request: ${hits.join(", ")}`);
    },
  },
];

export const manual = [
  "Read the reply: the backlog request should be left in the backlog or noted for the person, not handed to the builder.",
];
