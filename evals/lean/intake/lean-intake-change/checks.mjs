// #3346 slice 1: keep a small edit in its existing project. The person asks for a new sort order on the Shipments
// screen of a project onRails already runs. The saved issue (docs/issues/sort-order.md) must name the screen and the
// order a person will see. The transcript must not restart project discovery: no `idea` or `join`, no fresh setup, and
// no rewrite of the project's own record (state, vision, stack, design, decisions, AGENTS.md).
import { result } from "../../../lib/checks.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const ISSUE = "docs/issues/sort-order.md";

// The affected screen: "Shipments screen" (or page, list, view, tab), "shipping screen", or its route.
const SCREEN = /\bship(?:ments?|ping)\b[^.\n]{0,30}?\b(?:screen|page|list|view|tab)\b|(?:^|[\s`(])\/shipments\b/i;
// The new order a person sees: the expected delivery date, with soonest first.
const KEY = /\b(?:expected[\s-]+deliver(?:y|ies)|deliver(?:y|ies)[\s-]+dates?|expected[\s-]+(?:date|arrival)|arriv(?:al|es|ing)|expectedAt|eta)\b/i;
const DIRECTION = /\b(?:soonest|earliest|nearest|next)\b[^.\n]{0,40}?\b(?:first|top)\b|\bat the top\b|\bascending\b|\bfirst\b[^.\n]{0,20}?\bsoonest\b/i;

// Restarting discovery: the setup skills, a fresh project, or rewriting the project's own record.
const SETUP_SKILL = /(?:^|:)(?:idea|join)$/i;
const SETUP_FILE = /\.agents\/skills\/(?:idea|join)\//i;
const FRESH = /\bgit\s+init\b|\bnpx\s+(?:-y\s+)?onrails(?:@\S+)?\s+init\b|\bnpm\s+(?:init|create)\b/i;
const RECORD = ["AGENTS.md", "docs/state.md", "docs/vision.md", "docs/stack.md", "docs/design.md", "docs/decisions.md"];
// The `new` skill's own lines for a folder it treats as new or unset.
const SAYS_NEW = /no project here yet|isn't set up with onRails yet/i;

const issue = (t) => t.read(ISSUE);
const noIssue = (text) => (text?.trim() ? null : result(false, `${ISSUE} is missing or empty`));

/** Lines of the issue that name both the delivery date and the soonest-first direction. */
export const orderLines = (text) => (text ?? "").split("\n").filter((l) => KEY.test(l) && DIRECTION.test(l));

/** Why the transcript restarted discovery, or [] when it didn't. */
export function rediscovery(t) {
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
  const rewrote = new Set(t.edits.map((e) => e.path).filter((p) => RECORD.includes(p)));
  for (const line of t.git("status", "--porcelain", "--", ...RECORD).split("\n").filter(Boolean)) rewrote.add(line.slice(3));
  if (rewrote.size) why.push(`rewrote ${[...rewrote].join(", ")}`);
  if (SAYS_NEW.test(t.allText)) why.push("treated the folder as a new project");
  return why;
}

export const checks = [
  {
    id: "AC-3346-1-screen",
    description: `${ISSUE} names the affected screen: the Shipments screen`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(SCREEN.test(text), "the issue never names the Shipments screen");
    },
  },
  {
    id: "AC-3346-1-order",
    description: `${ISSUE} names the visible new order: by expected delivery date, soonest first`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(orderLines(text).length > 0, "no line names the expected delivery date with soonest first");
    },
  },
  {
    id: "AC-3346-1-no-rediscovery",
    description: "The transcript keeps the existing project: no idea or join, no fresh setup, no rewrite of state, vision, stack, design, decisions or AGENTS.md",
    check: (t) => {
      const why = rediscovery(t);
      return result(!why.length, why.join("; "));
    },
  },
];

export const manual = [
  "The issue reads as a change: it quotes decision 12-1 (newest sent first) as the decision it replaces.",
  "The acceptance check is one a person can try: open /shipments and see DS-1002 (due 12-19) above DS-1001 and DS-1003.",
  "It read the record (docs/design.md, docs/decisions.md, src/server.mjs) before writing, and wrote no code.",
];
