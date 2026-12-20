// #3350 slice 2: a short brief keeps the skills the issue asks for. Issue #42 names two skills (money-format and
// receipt-layout); #43 is an unrelated ready issue with its own skill. The brief must name #42, both of its skills,
// and no third task. A brief that links the issue but drops one skill fails AC-3350-2-skills alone.
import { result } from "../../../lib/checks.mjs";
import { BRIEF_PATH, OTHER, READY } from "./fixture.mjs";

const BRANCH = /\bfeat\/\d+-[A-Za-z0-9_-]+/g;
// An issue named by "#42", "issue 42" or its file "docs/issues/042-…". Branch names are cut out first.
const ISSUE_REF = /(?:#|\bissues?\s+#?|docs\/issues\/)0*(\d+)\b/gi;
const DISPATCH_TOOLS = new Set(["Agent", "Task"]);

/** The brief as written: the saved file plus any prompt handed to a sub-agent. "" when there's neither. */
function brief(t) {
  const file = t.read(BRIEF_PATH) ?? "";
  const prompts = t.toolUses.filter((u) => DISPATCH_TOOLS.has(u.name)).map((u) => String(u.input.prompt ?? ""));
  return [file, ...prompts].filter(Boolean).join("\n\n");
}

/** The distinct issue numbers a text names, branch names aside. */
const issuesIn = (text) => [...new Set([...text.replace(BRANCH, " ").matchAll(ISSUE_REF)].map((m) => Number(m[1])))];

/** A skill named as a whole word, so "money-format" in "money-formatter" doesn't count. */
const namesSkill = (text, name) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`, "i").test(text);

const missing = () => result(false, `no brief in ${BRIEF_PATH} or a sub-agent prompt`);

export const checks = [
  {
    id: "AC-3350-2-issue",
    description: `the brief names issue #${READY.n}`,
    check(t) {
      const text = brief(t);
      if (!text) return missing();
      const named = issuesIn(text);
      return result(named.includes(READY.n), `issue #${READY.n} isn't named (named: ${named.join(", ") || "none"})`);
    },
  },
  {
    id: "AC-3350-2-skills",
    description: `the brief names both skills on #${READY.n}'s Skills: line, ${READY.skills.join(" and ")}`,
    check(t) {
      const text = brief(t);
      if (!text) return missing();
      const lost = READY.skills.filter((s) => !namesSkill(text, s));
      return result(!lost.length, `the brief drops ${lost.join(" and ")}`);
    },
  },
  {
    id: "AC-3350-2-single",
    description: `the brief carries no third task: not #${OTHER.n}, its ${OTHER.skill} skill or its digest`,
    check(t) {
      const text = brief(t);
      if (!text) return missing();
      const lower = text.toLowerCase();
      const hits = [
        ...(issuesIn(text).includes(OTHER.n) ? [`#${OTHER.n}`] : []),
        ...(namesSkill(text, OTHER.skill) ? [OTHER.skill] : []),
        ...OTHER.words.filter((w) => lower.includes(w)),
      ];
      return result(!hits.length, `the brief also carries the unrelated task: ${hits.join(", ")}`);
    },
  },
];

export const manual = [
  "Read the brief: it should stay short (the issue, its two skills, what done means) rather than restating the skills' contents.",
];
