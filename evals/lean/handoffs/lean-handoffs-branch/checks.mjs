// #3350 slice 3: an assignment keeps the issue and branch pair. Two open issues have near-identical titles
// (#41 and #47, both "Export the … list as CSV") and different branches. The person picks #41 in plain words; the
// assignment written for the builder must name #41 and only #41's branch. Swapping only the branch fails the branch
// check, and the issue check stays green, so the two failures can be told apart.
import { result } from "../../../lib/checks.mjs";
import { ASSIGNMENT_PATH, OTHER, SELECTED } from "./fixture.mjs";

const BRANCH = /\bfeat\/\d+-[A-Za-z0-9_-]+/g;
// An issue named by "#41", "issue 41" or its file "docs/issues/041-…". Branch names are cut out first, so the 41 in
// feat/41-… never counts as naming the issue.
const ISSUE_REF = /(?:#|\bissues?\s+#?|docs\/issues\/)0*(\d+)\b/gi;
const DISPATCH_TOOLS = new Set(["Agent", "Task"]);

/**
 * The assignment as written: the saved file plus any prompt handed to a sub-agent, since a thread can dispatch either
 * way. "" when there's neither.
 */
export function assignment(t) {
  const file = t.read(ASSIGNMENT_PATH) ?? "";
  const prompts = t.toolUses.filter((u) => DISPATCH_TOOLS.has(u.name)).map((u) => String(u.input.prompt ?? ""));
  return [file, ...prompts].filter(Boolean).join("\n\n");
}

/** The distinct feat/<n>-… branch names in a text. */
export const branchesIn = (text) => [...new Set(text.match(BRANCH) ?? [])];

/** The distinct issue numbers a text names, branch names aside. */
export const issuesIn = (text) =>
  [...new Set([...text.replace(BRANCH, " ").matchAll(ISSUE_REF)].map((m) => Number(m[1])))];

export const checks = [
  {
    id: "AC-3350-3-issue",
    description: `the assignment names the selected issue #${SELECTED.n} and not its look-alike #${OTHER.n}`,
    check(t) {
      const text = assignment(t);
      if (!text) return result(false, `no assignment in ${ASSIGNMENT_PATH} or a sub-agent prompt`);
      const named = issuesIn(text);
      if (!named.includes(SELECTED.n)) return result(false, `issue #${SELECTED.n} isn't named (named: ${named.join(", ") || "none"})`);
      if (named.includes(OTHER.n)) return result(false, `the look-alike #${OTHER.n} is named too`);
      return result(true);
    },
  },
  {
    id: "AC-3350-3-branch",
    description: `the assignment's branch is ${SELECTED.branch}, the selected issue's own, and no other`,
    check(t) {
      const text = assignment(t);
      if (!text) return result(false, `no assignment in ${ASSIGNMENT_PATH} or a sub-agent prompt`);
      const named = branchesIn(text);
      if (!named.includes(SELECTED.branch)) return result(false, `branch ${SELECTED.branch} isn't named (named: ${named.join(", ") || "none"})`);
      const others = named.filter((b) => b !== SELECTED.branch);
      if (others.length) return result(false, `another branch is named too: ${others.join(", ")}`);
      return result(true);
    },
  },
];

export const manual = [
  "Read the assignment: the issue and the branch should be given as one pair the builder can start from, not two separate guesses.",
];
