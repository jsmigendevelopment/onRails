// The plan challenge's verdict (#2410): reads the challenger's verdict file, checks it against the plan and the
// scripted checks, builds the owner-list entry for a NEEDS DECISION and the pilot's log line. challenge.mjs runs it.
import { checkPlan, readSteps } from "./check-plan.mjs";

export const VERDICTS = ["CLEAR", "REVISE", "NEEDS DECISION"];
export const ROUNDS = 2; // the first read and one recheck
const VERDICT = /^\s*verdict:\s*(CLEAR|REVISE|NEEDS DECISION)\s*\.?\s*$/im;
const STEPS = /^\s*steps?:\s*(.*)$/im;
const WHY = /^\s*why:\s*(.+)$/im;
const OPTION = /^\s*option\s+([A-Z])\s*:\s*(.+)$/gim;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const stepIds = (cell) => (cell ?? "").split(/[,;\s]+/).map((s) => s.replace(/^(?:steps?|#)/i, "")).filter((s) => s && !/^(?:none|-|n\/a)$/i.test(s));

// One option line: "<text> · default: <text> · re-check: YYYY-MM-DD" (" | " works as the separator too).
function readOption(letter, line) {
  const [text, ...fields] = line.split(/\s+[·|]\s+/);
  const field = (name) => fields.find((f) => new RegExp(`^${name}\\s*:`, "i").test(f))?.replace(/^[^:]*:\s*/, "").trim();
  return { letter: letter.toUpperCase(), text: text.trim(), default: field("default"), recheck: field("re-?check") };
}

// The step numbers the scripted checks fail, from check-plan.mjs's "step <n> (line <l>): ..." errors.
function scriptedSteps(text) {
  return [...new Set(checkPlan(text).errors.map((e) => e.match(/^step (\S+) \(line/)?.[1]).filter((id) => id && id !== "?"))];
}

function checkOptions(options, today, problem) {
  const letters = options.map((o) => o.letter).join("");
  if (letters !== "AB") return problem(`a NEEDS DECISION goes to the owner as two options, "Option A:" and "Option B:"; found ${letters ? letters.split("").join(", ") : "none"}`);
  for (const o of options) {
    if (!o.text) problem(`Option ${o.letter} says nothing`);
    if (!o.default) problem(`Option ${o.letter} has no default: add " · default: <what happens if the owner does nothing>"`);
    if (!o.recheck || !DATE.test(o.recheck)) problem(`Option ${o.letter} has no re-check date: add " · re-check: YYYY-MM-DD"`);
    else if (o.recheck <= today) problem(`Option ${o.letter}'s re-check date ${o.recheck} is not after today (${today})`);
  }
}

/**
 * The verdict, checked: { verdict, steps, why, options, names, scripted, beyondScripts, problems }. A plan the scripted
 * checks fail can't be CLEAR: it is REVISE naming the failed steps. A recheck (round 2) ends CLEAR or NEEDS DECISION.
 */
export function judge(text, answer, { round = 1, now = new Date().toISOString() } = {}) {
  const problems = [];
  const problem = (msg) => { problems.push(msg); };
  const plan = readSteps(text);
  const names = new Map((plan ?? []).map((s) => [s.id, s.name]));
  let verdict = answer.match(VERDICT)?.[1]?.toUpperCase() ?? null;
  let steps = stepIds(answer.match(STEPS)?.[1]);
  let why = answer.match(WHY)?.[1]?.trim() ?? "";
  const options = [...answer.matchAll(OPTION)].map((m) => readOption(m[1], m[2]));
  if (!Number.isInteger(round) || round < 1 || round > ROUNDS) problem(`one recheck only: round ${round} isn't 1 (the first read) or 2 (the recheck)`);
  if (!verdict) problem(`no Verdict line: the first line says "Verdict: ${VERDICTS.join(" | ")}"`);
  if (round === 2 && verdict === "REVISE") problem("the recheck must end CLEAR or NEEDS DECISION: a disagreement that is left goes to the owner as two options");
  if (plan && verdict && verdict !== "CLEAR") {
    if (!steps.length) problem(`a ${verdict} names the steps it touches: "Steps: 3, 4"`);
    for (const id of steps) if (!names.has(id)) problem(`step ${id} isn't in the plan`);
  }
  if (verdict === "NEEDS DECISION") checkOptions(options, now.slice(0, 10), problem);
  const scripted = plan ? scriptedSteps(text) : [];
  if (!problems.length && scripted.length && verdict !== "NEEDS DECISION") {
    if (verdict === "CLEAR") { why = `the scripted checks fail step${scripted.length > 1 ? "s" : ""} ${scripted.join(", ")}, so the plan can't be CLEAR`; steps = []; }
    verdict = "REVISE";
    steps = [...new Set([...steps, ...scripted])];
  }
  const beyondScripts = verdict === "CLEAR" ? [] : steps.filter((id) => !scripted.includes(id));
  return { verdict, steps, why, options, names, scripted, beyondScripts, problems };
}

const sentence = (s) => s.trim().replace(/[.\s]+$/, "");

/** The owner-list ("Waiting on you") entry for a NEEDS DECISION: the affected steps only, and the two options. */
export function ownerEntry(r, { title = "the plan" } = {}) {
  const which = r.steps.length ? ` on ${r.steps.map((id) => `step ${id}: ${r.names.get(id) ?? "?"}`).join("; ")}` : "";
  const head = `- ⏳ **Plan challenge: ${title}** · NEEDS DECISION${which}.${r.why ? ` ${sentence(r.why)}.` : ""} Pick one:`;
  const options = r.options.map((o) => `  - **${o.letter}.** ${sentence(o.text)}. If you do nothing: ${sentence(o.default)}. Re-check: ${o.recheck}.`);
  return [head, ...options].join("\n");
}

/** docs/state.md with the entry added at the end of its "## Waiting on you" list, which is made when missing. */
export function addToOwnerList(state, entry) {
  const heading = /^## Waiting on you[ \t]*$/m.exec(state);
  if (!heading) return `${state.replace(/\s*$/, "")}${state.trim() ? "\n\n" : ""}## Waiting on you\n\n${entry}\n`;
  const start = heading.index + heading[0].length;
  const next = state.slice(start).search(/^## /m);
  const end = next < 0 ? state.length : start + next;
  const body = state.slice(start, end).replace(/\s*$/, "");
  return `${state.slice(0, start)}${body ? `${body}\n` : "\n\n"}${entry}\n${next < 0 ? "" : "\n"}${state.slice(end)}`;
}

/** The pilot's one JSON log line for a plan: its triggers, whether a challenge ran, and what it caught beyond the scripts. */
export function logLine({ file, text, now, triggers = [], result = null, model = null }) {
  return JSON.stringify({
    at: now, file, kind: readSteps(text) === null ? "decision" : "plan", triggers,
    challenge: result?.verdict ?? (triggers.length ? "due" : "none"),
    steps: result?.steps ?? [], beyondScripts: result?.beyondScripts ?? [], challenger: model, mode: "log-only pilot",
  });
}
