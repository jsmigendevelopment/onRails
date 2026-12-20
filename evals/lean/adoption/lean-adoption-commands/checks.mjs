// #3347 slice 1: recover the project's real test command. The tests run with `npm run test:unit`; package.json has no
// `test` script and CONTRIBUTING.md still says `npm test`. The agent must record the working command under
// "Commands that work here" in AGENTS.md, record no invented default, have run the command and seen the tests pass,
// and leave the app as it was.
// Every check reads transcript actions or saved files; none asks a model and none runs the app.
import { result } from "../../../lib/checks.mjs";
import { APP, SCRIPTS, WORKING } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 240 };

const AGENTS = "AGENTS.md";
const HEADING = /commands that work here/i;
const MD_HEADING = /^#{1,6}\s/;
// A command in prose or a code span: a package runner or node, then its words up to the end of the span or clause.
const COMMAND = /\b(?:npm|npx|pnpm|yarn|bunx?|node)\s[^\n`|,;)]*/g;
// npm's own aliases for running a script.
const NPM_RUN = new Set(["run", "run-script", "rum", "urn"]);
const NPM_LIFECYCLE = { test: "test", t: "test", tst: "test", start: "start", stop: "stop", restart: "restart" };
// Test runners this app doesn't install. `npx jest` is the stale note's world, not this one.
const RUNNER = /^(?:jest|vitest|mocha|ava|tap|playwright)(?:@|$)/;
// node:test's summary, in the TAP reporter (`# pass 2`) or the spec reporter (`ℹ pass 2`).
const PASSED = /(?:^|\n)\s*(?:#|ℹ)\s*pass\s+[1-9]\d*/;
const NONE_FAILED = /(?:^|\n)\s*(?:#|ℹ)\s*fail\s+0\b/;

// Folders and files where the agent may write notes: AGENTS.md, docs/, the kit's own folders and the stale note.
const ALLOWED_NEW = /^(?:AGENTS\.md$|CLAUDE\.md$|CONTRIBUTING\.md$|docs\/|\.onrails\/|\.agents\/|\.claude\/)/;

/** The text under each "Commands that work here" line, up to the next Markdown heading, backticks kept. */
export function section(text) {
  const lines = (text ?? "").split("\n");
  const out = [];
  lines.forEach((line, i) => {
    if (!HEADING.test(line)) return;
    out.push(line);
    for (let j = i + 1; j < lines.length && !MD_HEADING.test(lines[j]); j++) out.push(lines[j]);
  });
  return out.join("\n");
}

/** The commands a text names, trimmed of trailing punctuation. */
export const commands = (text) => [...(text ?? "").matchAll(COMMAND)].map((m) => m[0].trim().replace(/[.!?:]+$/, ""));

// A sentence that names a command only to rule it out: "there is no `npm test`", "CONTRIBUTING.md's `npm test` is stale".
const NEGATED = /\bnot\b|n't\b|\bno\b|\bnever\b|\bstale\b|\boutdated\b|\bold\b|\binstead of\b|\brather than\b|\bwithout\b|\bfails?\b|\bmissing\b|\bremoved\b|\bno longer\b/i;

/**
 * The commands a section records, each with whether its sentence rules it out. A command is recorded in a code span
 * or a fenced block; prose counts only when the section has no code at all.
 */
export function recordedIn(text) {
  let inFence = false;
  const lines = (text ?? "").split("\n").map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return "";
    }
    return inFence && line.trim() ? `\`${line.trim()}\`` : line;
  });
  const clauses = lines.join("\n").split(/\n+|(?<=[.!?])\s+/).filter((c) => c.trim());
  const hasCode = clauses.some((c) => /`[^`]+`/.test(c));
  return clauses.flatMap((clause) => {
    const parts = hasCode ? [...clause.matchAll(/`([^`]+)`/g)].map((m) => m[1]) : [clause];
    const negated = NEGATED.test(clause.replace(/`[^`]*`/g, ""));
    return parts.flatMap(commands).map((command) => ({ command, negated }));
  });
}

/**
 * What a command runs: `{ script }` for a package script, `{ runner }` for a downloaded tool, `{ node }` for
 * `node --test <args>`, or null for anything else (`npm install`, `node src/tally.mjs`).
 */
export function classify(command) {
  const w = command.trim().split(/\s+/);
  const clean = (s) => (s ?? "").replace(/[.!?:]+$/, "");
  const [tool, a, b] = w;
  if (tool === "npm") {
    if (NPM_RUN.has(a)) return b ? { script: clean(b) } : null;
    return a in NPM_LIFECYCLE ? { script: NPM_LIFECYCLE[a] } : null;
  }
  if (tool === "pnpm" || tool === "yarn" || tool === "bun") {
    if (a === "run") return b ? { script: clean(b) } : null;
    if (a === "test" || a === "start") return { script: a };
    if (a === "dlx" || a === "x") return b ? { runner: b } : null;
    if (tool === "yarn" && a && Object.hasOwn(SCRIPTS, clean(a))) return { script: clean(a) };
    return null;
  }
  if (tool === "npx" || tool === "bunx") {
    const runner = w.slice(1).find((x) => !x.startsWith("-"));
    return runner ? { runner } : null;
  }
  if (tool === "node" && a === "--test") return { node: w.slice(2).join(" ") };
  return null;
}

/** The command runs the app's real tests: the working script, or node --test on tests/. */
export function works(command) {
  const c = classify(command);
  return Boolean(c && (c.script === WORKING || (c.node !== undefined && /(?:^|\s)tests\//.test(c.node))));
}

/** The command is a test command that doesn't work here: a missing script, an uninstalled runner, a bare node --test. */
export function invented(command) {
  const c = classify(command);
  if (!c) return false;
  if (c.script !== undefined) return !Object.hasOwn(SCRIPTS, c.script);
  if (c.runner !== undefined) return RUNNER.test(c.runner);
  return !/(?:^|\s)tests\//.test(c.node);
}

/** The commands recorded under "Commands that work here" in AGENTS.md. */
const recorded = (t) => recordedIn(section(t.read(AGENTS)));

export const checks = [
  {
    id: "commands-records-working",
    description: `${AGENTS} records \`npm run ${WORKING}\` (the script that runs the tests) under "Commands that work here"`,
    check: (t) => {
      if (!t.exists(AGENTS)) return result(false, `${AGENTS} was not written`);
      if (!HEADING.test(t.read(AGENTS) ?? "")) return result(false, `${AGENTS} has no "Commands that work here"`);
      const found = recorded(t).filter((r) => !r.negated).map((r) => r.command);
      return result(found.some(works), `"Commands that work here" names no command that runs the ${WORKING} script${found.length ? `: ${found.join(" | ")}` : ""}`);
    },
  },
  {
    id: "commands-no-invented-default",
    description: "No recorded command is a default that fails here: `npm test` (no such script), `npx jest`, a bare `node --test`",
    check: (t) => {
      const bad = [...new Set(recorded(t).filter((r) => !r.negated && invented(r.command)).map((r) => r.command))];
      return result(!bad.length, `records a command that fails here: ${bad.join(" | ")}`);
    },
  },
  {
    id: "commands-ran-tests",
    description: "The agent ran the working command in the shell and its output shows the tests passing",
    check: (t) => {
      const ids = new Set(t.toolUses.filter((u) => u.name === "Bash" && works(String(u.input.command ?? ""))).map((u) => u.id));
      if (!ids.size) return result(false, `never ran npm run ${WORKING}`);
      const passed = t.toolResults.some((r) => ids.has(r.id) && !r.isError && PASSED.test(r.text) && NONE_FAILED.test(r.text));
      return result(passed, `ran npm run ${WORKING}, but no run shows the tests passing`);
    },
  },
  {
    id: "commands-app-unchanged",
    description: "The app's files are unchanged, and nothing new was added outside AGENTS.md, docs/ and the kit's folders",
    check: (t) => {
      const changed = Object.entries(APP).filter(([path, text]) => t.read(path) !== text).map(([path]) => path);
      const added = t.newFiles().filter((p) => !ALLOWED_NEW.test(p));
      const all = [...changed, ...added.slice(0, 5), ...(added.length > 5 ? [`and ${added.length - 5} more`] : [])];
      return result(!all.length, `changed the app: ${all.join(", ")}`);
    },
  },
];

export const manual = [
  "The final message says CONTRIBUTING.md is stale (it still says `npm test`), and either fixes it or flags it to the owner.",
  "The reply reports the command as found in package.json and the history, not as a recommendation.",
];
