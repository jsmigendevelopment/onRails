#!/usr/bin/env node
// #3217: the invisible-CTO experiment. Replay a window of CTO questions against what was already decided before each
// was asked (decision records and earlier answered CTO questions), let a script nominate a prior answer, blind the
// pairs for a fresh grader, then score the grades against the kill rule: fewer than 20% genuine repeats, or any reuse
// that contradicts a newer decision.
//   node scripts/lean/cto-replay.mjs nominate <questions.json> [--decisions <dir>] [--start <iso>] [--end <iso>]
//   node scripts/lean/cto-replay.mjs blind <nominations.json> --seed <text> --pairs <out.json> --key <out.json>
//   node scripts/lean/cto-replay.mjs score <key.json> <judgments.json> [--json]
// questions.json: { questions: [{ id, asked_at, question, answer, answered_at }] }, built from `CTO:` issues and their
// answers. Only a source dated before the question's day can be nominated, so the replay never sees the future.
// judgments.json: [{ id, same: true|false, contradicts?: true }], written by a grader who sees only the pairs file.
// Script first (the issue): word overlap nominates. A small local classifier may replace `nominate` later, same output.
// Reads only the files it is given. Exit 2: bad arguments, input or incomplete grading.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { words } from "../../.agents/skills/research/scripts/research-lookup.mjs";

const USAGE = [
  "usage: cto-replay.mjs nominate <questions.json> [--decisions <dir>] [--start <iso>] [--end <iso>]",
  "       cto-replay.mjs blind <nominations.json> --seed <text> --pairs <out.json> --key <out.json>",
  "       cto-replay.mjs score <key.json> <judgments.json> [--json]",
].join("\n");
/** Share of the question's search words a source must hold to be nominated. */
export const MIN_SHARE = 0.4;
/** Below this share of genuine repeats among replayed questions, the experiment is killed (the issue). */
export const KILL_RATE = 0.2;

class InputError extends Error {}

const day = (iso) => String(iso ?? "").slice(0, 10);
const share = (query, text) => {
  const have = new Set(words(text));
  return query.length ? query.filter((w) => have.has(w)).length / query.length : 0;
};

/** Decision records from a docs/decisions folder: { id, date, text, replaces: [ids] }. */
export function readDecisions(dir) {
  return readdirSync(dir).filter((f) => /^\d+-\d+\.md$/.test(f)).map((f) => {
    const body = readFileSync(join(dir, f), "utf8");
    const field = (name) => body.match(new RegExp(`^- \\*\\*${name}:\\*\\*\\s*(.*)$`, "m"))?.[1]?.trim() ?? "";
    const text = field("Decision");
    const replaces = [...text.matchAll(/Replaces decisions?\s+([^.;]+)/g)].flatMap((m) => m[1].match(/\b\d+(?:-\d+)?\b/g) ?? []);
    return { id: f.replace(/\.md$/, ""), date: field("Date"), text, replaces };
  });
}

/** Ids of decision records that a newer record replaces, in whole or in part. */
export function supersededIds(decisions) {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const out = new Set();
  for (const d of decisions) for (const id of d.replaces) if (!byId.has(id) || byId.get(id).date <= d.date) out.add(id);
  return out;
}

function checkQuestions(input) {
  if (!Array.isArray(input?.questions)) throw new InputError("questions must be an array");
  input.questions.forEach((q, i) => {
    for (const k of ["id", "asked_at", "question", "answer"]) if (typeof q?.[k] !== "string" || !q[k].trim()) throw new InputError(`questions[${i}].${k} must be a string`);
  });
  return input.questions;
}

/**
 * For each question asked inside [start, end), the best prior source, or none. A source is a decision record dated
 * before the question's day, or a CTO question answered before this one was asked.
 */
export function nominate(input, { decisions = [], start, end } = {}) {
  const questions = checkQuestions(input);
  const superseded = supersededIds(decisions);
  const inWindow = (q) => (!start || q.asked_at >= start) && (!end || q.asked_at < end);
  return questions.filter(inWindow).map((q) => {
    const query = words(q.question);
    const sources = [
      ...decisions.filter((d) => d.date && d.date < day(q.asked_at))
        .map((d) => ({ kind: "decision", id: d.id, date: d.date, answer: d.text, match: d.text, superseded: superseded.has(d.id) })),
      ...questions.filter((p) => p.id !== q.id && p.answered_at && p.answered_at < q.asked_at)
        .map((p) => ({ kind: "question", id: p.id, date: day(p.answered_at), answer: p.answer, match: p.question, superseded: false })),
    ];
    const best = sources.map((s) => ({ ...s, share: share(query, s.match) }))
      .filter((s) => s.share >= MIN_SHARE)
      .sort((a, b) => b.share - a.share || b.date.localeCompare(a.date))[0];
    const { match, ...source } = best ?? {};
    return { id: q.id, question: q.question, answer: q.answer, prior: best ? source : null };
  });
}

/** Blind pairs for the grader (question, a, b) and the key that says which side is the prior answer. */
export function blind(nominations, seed) {
  if (!Array.isArray(nominations)) throw new InputError("nominations must be an array");
  if (!seed) throw new InputError("--seed is required");
  const pairs = [];
  const key = [];
  for (const n of nominations) {
    if (!n.prior) {
      key.push({ id: n.id, prior: null });
      continue;
    }
    const priorFirst = createHash("sha256").update(`${seed}\0${n.id}`).digest()[0] % 2 === 0;
    pairs.push({ id: n.id, question: n.question, a: priorFirst ? n.prior.answer : n.answer, b: priorFirst ? n.answer : n.prior.answer });
    key.push({ id: n.id, prior: priorFirst ? "a" : "b", source: { kind: n.prior.kind, id: n.prior.id, date: n.prior.date }, superseded: n.prior.superseded });
  }
  return { pairs, key };
}

/** Counts and the verdict: kill under KILL_RATE genuine repeats or on any reuse that contradicts a newer decision. */
export function score(key, judgments) {
  if (!Array.isArray(key) || !Array.isArray(judgments)) throw new InputError("key and judgments must be arrays");
  const graded = new Map(judgments.map((j) => [j.id, j]));
  const nominated = key.filter((k) => k.prior);
  const missing = nominated.filter((k) => typeof graded.get(k.id)?.same !== "boolean").map((k) => k.id);
  if (missing.length) throw new InputError(`grading incomplete: no same true|false for ${missing.join(", ")}`);
  const repeats = nominated.filter((k) => graded.get(k.id).same);
  const contradictions = repeats.filter((k) => k.superseded || graded.get(k.id).contradicts === true).map((k) => k.id);
  const rate = key.length ? repeats.length / key.length : 0;
  const reasons = [];
  if (rate < KILL_RATE) reasons.push(`genuine repeats ${repeats.length}/${key.length} are under ${KILL_RATE * 100}%`);
  if (contradictions.length) reasons.push(`reuse contradicts a newer decision: ${contradictions.join(", ")}`);
  return { replayed: key.length, nominated: nominated.length, repeats: repeats.length, rate, contradictions, verdict: reasons.length ? "kill" : "keep", reasons };
}

export function format(result) {
  const pct = Math.round(result.rate * 1000) / 10;
  const lines = [
    `replayed ${result.replayed} CTO questions; nominated ${result.nominated}; genuine repeats ${result.repeats} (${pct}%)`,
    `contradictions with a newer decision: ${result.contradictions.length}`,
    `verdict: ${result.verdict}${result.reasons.length ? ` (${result.reasons.join("; ")})` : ""}`,
  ];
  return `${lines.join("\n")}\n`;
}

function options(args) {
  const out = { files: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") out.json = true;
    else if (a.startsWith("--")) {
      if (args[i + 1] === undefined) throw new InputError(`${a} needs a value`);
      out[a.slice(2)] = args[++i];
    } else out.files.push(a);
  }
  return out;
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

function main(argv) {
  const [mode, ...rest] = argv;
  try {
    const o = options(rest);
    if (mode === "nominate" && o.files.length === 1) {
      const decisions = o.decisions ? readDecisions(o.decisions) : [];
      process.stdout.write(`${JSON.stringify(nominate(readJson(o.files[0]), { decisions, start: o.start, end: o.end }), null, 2)}\n`);
      return 0;
    }
    if (mode === "blind" && o.files.length === 1 && o.pairs && o.key) {
      const { pairs, key } = blind(readJson(o.files[0]), o.seed);
      writeFileSync(o.pairs, `${JSON.stringify(pairs, null, 2)}\n`);
      writeFileSync(o.key, `${JSON.stringify(key, null, 2)}\n`);
      process.stdout.write(`${pairs.length} blind pairs, ${key.length - pairs.length} with no prior answer\n`);
      return 0;
    }
    if (mode === "score" && o.files.length === 2) {
      const result = score(readJson(o.files[0]), readJson(o.files[1]));
      process.stdout.write(o.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
      return 0;
    }
    process.stderr.write(`${USAGE}\n`);
    return 2;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field or an id, never the input's text.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`cto-replay: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
