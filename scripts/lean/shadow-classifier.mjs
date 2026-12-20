#!/usr/bin/env node
// #3216: measure one bounded local classifier (Gemma 4 E4B) in shadow mode. The classifier labels each filing case
// beside the real decision, never in its place; `score` then decides which classes may answer locally.
//   node scripts/lean/shadow-classifier.mjs classify --classes <a,b,...> [--url <ollama>] [--model <tag>] [--timeout <ms>] < text
//   node scripts/lean/shadow-classifier.mjs score <shadow.json> [--json]
// shadow.json: { cases: [{ id, at, truth, local: { label, ms?, error? }, synthetic? }] }. `truth` is the real filing
// decision (script or cloud). `local.label` is a class or "abstain"; `local.error` means the PC or model didn't answer.
// The bar (the issue): 500 real labelled cases over 7 days, at least 98% precision per class, abstention explicit.
// A class under the bar is disabled; abstaining, an error or a disabled class falls back to the script or cloud path.
// Reads only the file it is given and talks only to the local model URL. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = [
  "usage: shadow-classifier.mjs classify --classes <a,b,...> [--url <ollama>] [--model <tag>] [--timeout <ms>] < text",
  "       shadow-classifier.mjs score <shadow.json> [--json]",
].join("\n");
/** Explicit abstention: the classifier declines, and the case falls back. */
export const ABSTAIN = "abstain";
/** Real labelled cases needed before any class may be enabled (the issue). */
export const MIN_CASES = 500;
/** Per-class precision a class must reach to answer locally (the issue). */
export const MIN_PRECISION = 0.98;
/** Days of avoided cloud calls the measurement must cover (the issue). */
export const WINDOW_DAYS = 7;
/** The model the library measured on the laptop: research/blueprintlibrary-393. */
export const DEFAULT_MODEL = "gemma4:e4b-it-qat";
export const DEFAULT_URL = "http://127.0.0.1:11434";
const DEFAULT_TIMEOUT_MS = 2000;
const DAY_MS = 86_400_000;

class InputError extends Error {}

const day = (iso) => String(iso).slice(0, 10);

/** Ask the local model for one label. Never throws: an unreachable PC, a timeout or an unknown answer abstains. */
export async function localLabel(text, { classes, url = DEFAULT_URL, model = DEFAULT_MODEL, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const allowed = [...classes, ABSTAIN];
  const prompt = `Label this filing case with exactly one word from: ${allowed.join(", ")}. Answer ${ABSTAIN} if unsure.\n\n${text}`;
  const started = Date.now();
  try {
    const res = await fetchImpl(`${url}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: 8 } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { label: ABSTAIN, ms: Date.now() - started, error: `http ${res.status}` };
    const word = String((await res.json()).response ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!allowed.includes(word)) return { label: ABSTAIN, ms: Date.now() - started, error: "unknown label" };
    return { label: word, ms: Date.now() - started };
  } catch (error) {
    // Offline is an expected state, not a failure: the case falls back. The reason is kept for the count.
    return { label: ABSTAIN, ms: Date.now() - started, error: error?.name === "TimeoutError" ? "timeout" : "offline" };
  }
}

/** Who answers this case: the local label only for an enabled class, else the script or cloud fallback. */
export function route(local, enabled) {
  if (!local || local.error) return { by: "fallback", reason: "offline" };
  if (local.label === ABSTAIN) return { by: "fallback", reason: "abstained" };
  if (!enabled.includes(local.label)) return { by: "fallback", reason: "disabled" };
  return { by: "local", label: local.label };
}

function check(input) {
  const cases = input?.cases;
  if (!Array.isArray(cases)) throw new InputError("expected { cases: [...] }");
  const seen = new Set();
  for (const [i, c] of cases.entries()) {
    const at = `case ${typeof c?.id === "string" ? c.id : i}`;
    if (typeof c?.id !== "string" || !c.id) throw new InputError(`case ${i}: missing id`);
    // A case logged twice would count twice toward the 500.
    if (seen.has(c.id)) throw new InputError(`${at}: logged twice`);
    seen.add(c.id);
    if (Number.isNaN(Date.parse(c.at))) throw new InputError(`${at}: at is not a date`);
    if (typeof c.truth !== "string" || !c.truth) throw new InputError(`${at}: missing truth`);
    if (typeof c.local?.label !== "string") throw new InputError(`${at}: missing local.label`);
  }
  return cases;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Per-class precision over real cases, the classes that pass, and the cloud calls they would have avoided per day. */
export function score(input) {
  const real = check(input).filter((c) => c.synthetic !== true);
  const answered = real.filter((c) => !c.local.error && c.local.label !== ABSTAIN);
  const names = [...new Set([...real.map((c) => c.truth), ...answered.map((c) => c.local.label)])].sort();
  const classes = names.map((name) => {
    const predicted = answered.filter((c) => c.local.label === name);
    const correct = predicted.filter((c) => c.truth === name).length;
    const precision = predicted.length ? correct / predicted.length : null;
    return { name, predicted: predicted.length, correct, precision, enabled: precision !== null && precision >= MIN_PRECISION };
  });
  const enabled = classes.filter((c) => c.enabled).map((c) => c.name);
  const disabled = classes.filter((c) => c.predicted && !c.enabled).map((c) => c.name);

  const days = real.map((c) => Date.parse(`${day(c.at)}T00:00:00Z`));
  const span = days.length ? Math.round((Math.max(...days) - Math.min(...days)) / DAY_MS) + 1 : 0;
  const avoidedByDay = {};
  for (const c of real) {
    const d = day(c.at);
    avoidedByDay[d] ??= 0;
    if (route(c.local, enabled).by === "local") avoidedByDay[d] += 1;
  }
  const avoided = Object.values(avoidedByDay).reduce((a, b) => a + b, 0);

  const reasons = [];
  if (real.length < MIN_CASES) reasons.push(`only ${real.length} real labelled cases, need ${MIN_CASES}`);
  if (span < WINDOW_DAYS) reasons.push(`covers ${span} days, need ${WINDOW_DAYS}`);
  const verdict = reasons.length ? "insufficient" : enabled.length ? "keep" : "kill";
  if (verdict === "kill") reasons.push(`no class reached ${MIN_PRECISION * 100}% precision`);
  return {
    cases: real.length,
    synthetic: input.cases.length - real.length,
    abstained: real.filter((c) => !c.local.error && c.local.label === ABSTAIN).length,
    offline: real.filter((c) => c.local.error).length,
    medianMs: median(answered.map((c) => c.local.ms).filter(Number.isFinite)),
    days: span,
    classes,
    // Below the evidence bar nothing answers locally, whatever the precision so far.
    enabled: verdict === "keep" ? enabled : [],
    disabled,
    avoided: verdict === "keep" ? avoided : 0,
    avoidedByDay: verdict === "keep" ? avoidedByDay : {},
    verdict,
    reasons,
  };
}

export function format(result) {
  const pct = (p) => (p === null ? "n/a" : `${Math.round(p * 1000) / 10}%`);
  const lines = [
    `real cases ${result.cases} over ${result.days} days (synthetic ignored: ${result.synthetic}); abstained ${result.abstained}; offline ${result.offline}; median ${result.medianMs ?? "n/a"} ms`,
    ...result.classes.map((c) => `  ${c.name}: precision ${pct(c.precision)} (${c.correct}/${c.predicted}) ${c.enabled ? "enabled" : "off"}`),
    `enabled: ${result.enabled.join(", ") || "none"}; auto-disabled: ${result.disabled.join(", ") || "none"}`,
    `avoided cloud calls: ${result.avoided}${Object.keys(result.avoidedByDay).length ? ` (${Object.entries(result.avoidedByDay).map(([d, n]) => `${d} ${n}`).join(", ")})` : ""}`,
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

async function main(argv) {
  const [mode, ...rest] = argv;
  try {
    const o = options(rest);
    if (mode === "classify" && o.classes) {
      const classes = o.classes.split(",").map((s) => s.trim()).filter(Boolean);
      const timeoutMs = o.timeout === undefined ? DEFAULT_TIMEOUT_MS : Number(o.timeout);
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new InputError("--timeout must be a positive number of ms");
      const out = await localLabel(readFileSync(0, "utf8"), { classes, url: o.url, model: o.model, timeoutMs });
      process.stdout.write(`${JSON.stringify(out)}\n`);
      return 0;
    }
    if (mode === "score" && o.files.length === 1) {
      const result = score(JSON.parse(readFileSync(o.files[0], "utf8")));
      process.stdout.write(o.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
      return 0;
    }
    process.stderr.write(`${USAGE}\n`);
    return 2;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field or an id, never the input's text.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`shadow-classifier: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
