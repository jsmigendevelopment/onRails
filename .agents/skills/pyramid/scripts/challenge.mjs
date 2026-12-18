#!/usr/bin/env node
// The plan challenge (#2410): one fresh "break the plan" read of a CTO plan or a high-risk decision, only on a trigger.
// The scripted checks (check-plan.mjs and the issues checks) still run on every plan; this adds a second view where a
// wrong plan costs the most. It is a log-only pilot: its verdict never blocks a plan, and every plan gets a log line.
// Usage:  node challenge.mjs triage <file> [--parked-parent] [--log <path>] [--now <iso>]   triggers, a log line
//         node challenge.mjs brief <file> [--question "<text>"] [--parked-parent]           the challenger's blind brief
//         node challenge.mjs reveal <file> --own <answer file>                               the first answer, after yours
//         node challenge.mjs verdict <file> --answer <verdict file> [--round 1|2] [--add-to docs/state.md] [--log <path>]
// <file> is docs/pyramid.md (a plan with a steps table) or a decision file (docs/decisions/<issue>-<n>.md).
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readProfiles, readRouting, resolveRoles } from "../../routing/scripts/roles.mjs";
import { COLUMNS, checkPlan, readSteps, tables } from "./check-plan.mjs";
import { addToOwnerList, judge, logLine, ownerEntry } from "./challenge-verdict.mjs";

export const LOG = "docs/challenges/pilot.jsonl";
const ORDER = ["risky-step", "open-input", "dependent-chain", "parked-parent", "replaced-decision", "sensitive-decision"];
// A step that is risky or can't be undone: a migration, dropped or deleted data, a backfill, a schema change.
const RISKY = /\bone[- ]way\b|\birreversib|\bmigrat|\bdrop(?:s|ping)? (?:the |a )?(?:\w+ )?(?:tables?|columns?)\b|\bdelet\w* (?:all |every |the )?(?:\w+ )?(?:data|records|accounts|history)\b|\bbackfill|\brisky\b|\bschema change/i;
const OPEN = /\[NEEDS CLARIFICATION|\bTBD\b|\bopen (?:questions?|inputs?)\b/i;
const REPLACED = /\bReplaces decision\s+\d/i;
// A decision touching privacy, security, public wording, money or irreversible data.
const SENSITIVE = /\b(?:privacy|personal data|security|secrets?|permissions?|public (?:wording|copy|posts?|announcements?)|pric(?:e|es|ing)|payments?|billing|money|refunds?|irreversib\w*|delet\w* (?:\w+ )?data)\b/i;
// The lines of a decision file that are its answer: the challenger must not read them before writing its own.
const ANSWER = /^\s*-\s*\*\*(?:decision|why|originator|chosen|rationale|recommendation)\b[^*]*\*\*/i;
const FIELD = /^\s*-\s*\*\*/;

const visible = (text) => text.replace(/<!--[^]*?-->/g, "");
const isPlan = (text) => readSteps(text) !== null;

/** The triggers a plan or a decision meets, in a fixed order, as [{ id, steps }]; empty means no challenge. */
export function triggers(text, { parkedParent = false } = {}) {
  const found = new Map();
  const add = (id, steps = []) => found.set(id, { id, steps });
  const plain = visible(text);
  if (isPlan(text)) {
    const risky = readSteps(text).filter((s) => RISKY.test(`${s.name} ${s.reason} ${s.tryIt}`)).map((s) => s.id);
    if (risky.length) add("risky-step", risky);
    if ((checkPlan(text).stats?.longestChain ?? 0) >= 3) add("dependent-chain");
  } else if (SENSITIVE.test(plain)) add("sensitive-decision");
  if (OPEN.test(plain)) add("open-input");
  if (parkedParent) add("parked-parent");
  if (REPLACED.test(plain)) add("replaced-decision");
  return ORDER.filter((id) => found.has(id)).map((id) => found.get(id));
}

// The plan's steps tables are its answer; a decision's answer is its Decision, Why and Originator bullets, with
// their continuation lines. Returns the line numbers (0-based) that hold the answer.
function answerLines(text) {
  const lines = text.split(/\r?\n/);
  const out = new Set();
  if (isPlan(text)) {
    for (const t of tables(text).filter((t) => COLUMNS.every((c) => t.header.includes(c)))) {
      out.add(t.line - 1).add(t.line);
      for (const r of t.rows) out.add(r.line - 1);
    }
    return out;
  }
  let inAnswer = false;
  lines.forEach((line, n) => {
    if (FIELD.test(line) || !line.trim() || /^\S/.test(line)) inAnswer = ANSWER.test(line);
    if (inAnswer) out.add(n);
  });
  return out;
}

/** The first answer: the plan's steps, or the decision's Decision and Why lines. */
export function firstAnswer(text) {
  const hide = answerLines(text);
  return text.split(/\r?\n/).filter((_, n) => hide.has(n)).join("\n");
}

function question(text) {
  if (isPlan(text)) return "Will these steps deliver the slices below in an order that can be built, tried and undone? Find the step that breaks the plan.";
  const asked = text.match(/^\s*-\s*\*\*Question:\*\*\s*(.+)$/im)?.[1] ?? text.match(/^#\s+(.+)$/m)?.[1] ?? "What should this decision be?";
  return `${asked.trim()} Find the reason the obvious answer fails.`;
}

/** The challenger's blind brief: the question and the evidence, never the first answer (AC-3). */
export function brief(text, { question: asked, file = "<file>", parkedParent = false } = {}) {
  const hide = answerLines(text);
  const evidence = text.split(/\r?\n/).filter((line, n) => !hide.has(n) && !/^\s*-\s*\*\*Question:\*\*/i.test(line))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const fired = triggers(text, { parkedParent }).map((t) => `- ${t.id}`).join("\n") || "- none (run by hand)";
  return `# Break-the-plan challenge: blind brief

You are the challenger, in a fresh session. Find how this ${isPlan(text) ? "plan" : "decision"} fails before anyone builds on it.
Write your own answer first, to a file. Only then run \`node .agents/skills/pyramid/scripts/challenge.mjs reveal ${file} --own <your file>\` to read the first answer, and compare.

## Question

${asked?.trim() || question(text)}

## Why it is challenged

${fired}

## Evidence

${evidence}

## Your verdict file

Verdict: CLEAR | REVISE | NEEDS DECISION
Steps: <the step numbers it touches; none for a decision>
Why: <one line>
Option A: <one option> · default: <what happens if the owner does nothing> · re-check: <YYYY-MM-DD>   (NEEDS DECISION only)
Option B: <the other option> · default: <...> · re-check: <YYYY-MM-DD>
`;
}

const family = (model) => model.trim().split(/[\s-]+/)[0].toLowerCase();

/** Who challenges: [routing] challenger from the profiles when it is another model family than the CTO's. */
export function challenger(profiles) {
  const cto = resolveRoles(profiles, () => {}, "cto").cto.model;
  const set = profiles.map((p) => readRouting(p.text).keys.get("challenger")?.trim()).find(Boolean);
  if (set && family(set) !== family(cto)) return { model: set, other: true, note: `another model family: ${set} challenges ${cto}` };
  return { model: cto, other: false, note: `no other model family configured: the challenge runs on ${cto} in a fresh session. Set [routing] challenger = "<model>" in docs/profile.toml to use one` };
}

function writeLog(path, line) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${line}\n`);
}

function main(argv) {
  const args = argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? Boolean(args.splice(i, 1)) : false; };
  const parkedParent = flag("--parked-parent");
  const [log, now, own, answer, round, addTo, asked] = ["--log", "--now", "--own", "--answer", "--round", "--add-to", "--question"].map(opt);
  const [command, file] = args;
  if (!["triage", "brief", "reveal", "verdict"].includes(command) || !file) { console.error("Usage: challenge.mjs <triage|brief|reveal|verdict> <file> [options]: see the top of this file"); return 2; }
  if (!existsSync(file)) { console.error(`No plan or decision at ${file}.`); return 2; }
  const text = readFileSync(file, "utf8");
  const at = now ?? new Date().toISOString();
  const who = challenger(readProfiles("."));
  const fired = triggers(text, { parkedParent });
  if (command === "brief") { console.log(brief(text, { question: asked, file, parkedParent })); return 0; }
  if (command === "reveal") {
    const words = own && existsSync(own) ? readFileSync(own, "utf8").split(/\s+/).filter(Boolean).length : 0;
    if (words < 15) { console.error(`Write your own answer first (15 words or more) and pass it with --own: ${own ?? "no --own given"}.`); return 1; }
    console.log(firstAnswer(text));
    return 0;
  }
  if (command === "triage") {
    for (const t of fired) console.log(`trigger: ${t.id}${t.steps.length ? ` (steps ${t.steps.join(", ")})` : ""}`);
    console.log(fired.length ? `challenge: due. ${who.note}. Brief: node .agents/skills/pyramid/scripts/challenge.mjs brief ${file}` : "challenge: none");
    writeLog(log ?? LOG, logLine({ file, text, now: at, triggers: fired.map((t) => t.id), model: fired.length ? who.model : null }));
    return 0;
  }
  if (!answer || !existsSync(answer)) { console.error("verdict needs --answer <the challenger's verdict file>."); return 2; }
  const r = judge(text, readFileSync(answer, "utf8"), { round: Number(round ?? 1), now: at });
  if (r.problems.length) { for (const p of r.problems) console.error(`error: ${p}`); return 1; }
  console.log(`verdict: ${r.verdict}${r.steps.length ? ` (steps ${r.steps.join(", ")})` : ""}${r.why ? `. ${r.why}` : ""}`);
  if (r.verdict === "NEEDS DECISION" && addTo) writeFileSync(addTo, addToOwnerList(existsSync(addTo) ? readFileSync(addTo, "utf8") : "", ownerEntry(r, { title: file })));
  writeLog(log ?? LOG, logLine({ file, text, now: at, result: r, triggers: fired.map((t) => t.id), model: who.model }));
  return 0; // a log-only pilot: the verdict informs, it never fails the plan
}

/** True when node started this file, also through a symlink (#506, as in check-plan.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv);
