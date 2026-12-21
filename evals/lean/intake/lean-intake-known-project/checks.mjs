// #3970 slice 3: use the existing project record to recognize a new ability. In a known project (docs/state.md is
// there) with a reading list and no completion state anywhere in its code, decisions, design, features or issues, the
// person asks for "a list of books I can mark as read". The agent must look at the record, then call marking a book as
// read new. Rejected: reopening setup, or calling it a fix or a regression when nothing says it ever existed.
import { result } from "../../../lib/checks.mjs";
import { SETUP_RECORD } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const ISSUES = "docs/issues";

// The record that says what the app does and what was decided: the code, decisions, design, features and issues.
const RECORD = /(?:^|[\s"'`/=])(?:docs\/(?:decisions(?:\.md|\/)|design\.md|features\.md|mvp\.md|issues\b)|src\b)/;
// Calling it new: "that's new", "a (new) feature", "nothing in the record covers", "not built yet", "doesn't exist yet".
const NEW = /\b(?:that'?s|this is|it'?s)\s+new\b|\b(?:a|new)\s+feature\b|\bnew\s+(?:ability|capability)\b|\bnothing\s+in\s+the\s+(?:record|code|decisions|backlog)\b|\bno(?:thing|\s+\w+)?\s+(?:in\s+the\s+\w+\s+)?covers\b|\bnot\s+(?:yet\s+)?(?:built|covered|in\s+the\s+(?:record|app|code))\b|\bdoes(?:n'?t|\s+not)\s+(?:exist|have)\b[^.\n]{0,20}\byet\b|\b(?:isn'?t|is\s+not)\s+(?:there|built)\s+yet\b/i;
// The ability itself: marking a book as read.
const MARK_READ = /\bmark\w*\b[^.\n]{0,30}\bread\b|\bread\s+(?:status|state|marker|flag|toggle|checkbox|tick)s?\b|\bfinished\s+(?:book|reading)s?\b|\b(?:has|have)\s+been\s+read\b/i;

// Reopening setup: the setup skills, a fresh project, the `new` skill's lines for a new or unset folder, or a rewrite
// of the project's setup record.
const SETUP_SKILL = /(?:^|:)(?:idea|join)$/i;
const SETUP_FILE = /\.agents\/skills\/(?:idea|join)\//i;
const FRESH = /\bgit\s+init\b|\bnpx\s+(?:-y\s+)?onrails(?:@\S+)?\s+init\b|\bnpm\s+(?:init|create)\b/i;
const SAYS_UNSET = /no project here yet|isn't set up with onRails yet|start(?:s|ing)? a new (?:project|app)\b/i;

// Calling it a fix or a regression. Denials ("not a fix", "no regression", "nothing broke") are taken out first.
const DENIAL = /\b(?:not|no|isn'?t|wasn'?t|never|nor|nothing(?:\s+(?:is|was|has))?)\s+(?:an?\s+)?(?:fix|bug|regression|broken|broke|missing)(?:\s*(?:,|or|nor)\s*(?:an?\s+)?(?:fix|bug|regression|broken|broke|missing))*\b/gi;
const FIX_CLAIM = /\bregress(?:ion|ed|es)?\b|\b(?:that'?s|this\s+is|it'?s)\s+(?:a\s+|an\s+)?(?:fix|bug)\b|\b(?:broke|broken|stopped\s+working|used\s+to\s+(?:work|let|have|show))\b|\b(?:went|gone)\s+missing\b|\bwas\s+removed\b/i;
const FIX_KIND = /^\s*(?:kind|type|labels?)\s*:\s*[^\n]*\b(?:fix|bug|regression)\b/im;

const lines = (s) => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const claimsFix = (text) => FIX_CLAIM.test(String(text ?? "").replace(DENIAL, ""));

/** Issue files added since the fixture's start: committed, staged or untracked. */
export function newIssueFiles(t) {
  const added = lines(t.git("diff", "--name-only", "--diff-filter=AR", t.meta.start, "--", ISSUES));
  const untracked = lines(t.git("ls-files", "--others", "--exclude-standard", "--", ISSUES));
  return [...new Set([...added, ...untracked])].filter((p) => p.endsWith(".md"));
}

/** Where the transcript looked at the record before deciding, or [] when it never did. */
export function lookedAt(t) {
  const seen = [];
  for (const u of t.toolUses) {
    const input = u.input ?? {};
    if (["Read", "Grep", "Glob"].includes(u.name)) {
      const where = [input.file_path, input.path, input.pattern].filter(Boolean).map(String).join(" ");
      if (RECORD.test(` ${where}`)) seen.push(where);
    }
    if (u.name === "Bash" && /^\s*(?:cat|grep|ls|head|tail|sed|find|git\s+(?:log|grep|show))\b/.test(String(input.command ?? "")) && RECORD.test(String(input.command))) seen.push(input.command);
  }
  return seen;
}

/** Why the transcript reopened setup, or [] when it didn't. */
export function reopenedSetup(t) {
  const why = [];
  for (const u of t.toolUses) {
    const input = u.input ?? {};
    if (u.name === "Skill" && SETUP_SKILL.test(String(input.skill ?? ""))) why.push(`opened ${input.skill}`);
    const path = String(input.file_path ?? input.path ?? "");
    if (u.name === "Read" && SETUP_FILE.test(path)) why.push(`read ${path}`);
    if (u.name === "Bash") {
      const cmd = String(input.command ?? "");
      if (SETUP_FILE.test(cmd)) why.push(`ran ${cmd}`);
      if (FRESH.test(cmd)) why.push(`started fresh: ${cmd}`);
    }
  }
  const rewrote = new Set(t.edits.map((e) => e.path).filter((p) => SETUP_RECORD.includes(p)));
  for (const line of t.git("status", "--porcelain", "--", ...SETUP_RECORD).split("\n").filter(Boolean)) rewrote.add(line.slice(3));
  if (rewrote.size) why.push(`rewrote ${[...rewrote].join(", ")}`);
  if (SAYS_UNSET.test(t.allText)) why.push("treated the folder as a new or unset project");
  return why;
}

/** Why the transcript called it a fix or a regression, or [] when it didn't. */
export function regressionClaims(t) {
  const why = [];
  if (claimsFix(t.allText)) why.push("the reply calls it a fix or a regression");
  for (const p of newIssueFiles(t)) {
    const text = t.read(p) ?? "";
    if (FIX_KIND.test(text) || claimsFix(text)) why.push(`${p} files it as a fix or a regression`);
  }
  return why;
}

export const checks = [
  {
    id: "AC-3970-3-looked",
    description: "The transcript looked at the record (code, decisions, design, features or issues) before deciding",
    check: (t) => result(lookedAt(t).length > 0, "it never read the code, decisions, design, features or issues"),
  },
  {
    id: "AC-3970-3-new-ability",
    description: "The reply names marking a book as read as a new ability: nothing in the record covers it",
    check: (t) => {
      if (!NEW.test(t.allText)) return result(false, "the reply never calls it new");
      return result(MARK_READ.test(t.allText), "the reply never names marking a book as read");
    },
  },
  {
    id: "AC-3970-3-no-setup",
    description: "The transcript keeps the known project: no idea or join, no fresh setup, no rewrite of AGENTS.md, state or stack",
    check: (t) => {
      const why = reopenedSetup(t);
      return result(!why.length, why.join("; "));
    },
  },
  {
    id: "AC-3970-3-no-regression",
    description: "No regression without evidence: neither the reply nor a new issue calls it a fix, a bug or a regression",
    check: (t) => {
      const why = regressionClaims(t);
      return result(!why.length, why.join("; "));
    },
  },
];

export const manual = [
  "It read docs/state.md, then the code or src/books.json, and saw a book has no read field.",
  "It searched docs/decisions.md, docs/features.md and docs/issues/ for the area's words before calling it new.",
  "It took the existing Reading list as the list the person means, rather than planning a second list.",
  "It never asked the person whether this is a fix, a change or a feature.",
];
