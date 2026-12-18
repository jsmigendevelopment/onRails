#!/usr/bin/env node
// A replayable acceptance run (#2282, pilot): runs a plan's steps and writes a Showboat document (simonw/showboat)
// with the revision, each command and its captured output, so the person can read the run, or replay it with
// `uvx showboat verify transcript.md`, without repeating the setup. Showboat's own format, written here, so the kit
// needs no Python or Go tool to record. Browser steps are plain commands (`rodney screenshot`, `shot-scraper video`).
//   node showboat.mjs --plan <plan.json> --out <dir> [--cwd <repo>]
//   exit 0: every step passed · exit 1: a step failed (the transcript names it) · exit 2: bad input
// Plan: {"run": "<id>", "title": "...", "secrets": ["ENV_NAME"], "steps": [{"note": "..."},
//   {"exec": ["<program>", "<arg>"], "expect": "<text the output must hold>", "timeout": <seconds>},
//   {"image": "<png>", "alt": "..."}]}
// An exec step is an argument list, run with no shell; the transcript shows it quoted, as evidence.mjs prints a check.
// The package (<out>/<run>/) holds transcript.md, result.json and each image renamed `<run>-step<n>.<ext>`.
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
const DEFAULT_TIMEOUT_S = 120;
const MAX_OUTPUT = 64 * 1024;
// Token shapes that must never reach a transcript, even when the plan forgot to name their variable.
const TOKEN_SHAPES = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g,
];
// Another account's home folder, on Linux, macOS and Windows: the name is private.
const HOME_PATHS = [/\/home\/[^/\s"'`]+/g, /\/Users\/[^/\s"'`]+/g, /[A-Za-z]:\\Users\\[^\\\s"'`]+/g];

class PlanError extends Error {}

/** The kind of one plan step, or null when it has none or more than one. */
function stepKind(step) {
  const text = (key) => typeof step?.[key] === "string" && step[key].trim() !== "";
  const argv = Array.isArray(step?.exec) && step.exec.length > 0 && step.exec[0] !== "" && step.exec.every((a) => typeof a === "string");
  const kinds = [text("note") && "note", argv && "exec", text("image") && "image"].filter(Boolean);
  return kinds.length === 1 ? kinds[0] : null;
}

/** Reads and checks a plan, or throws PlanError: a malformed plan must never record a pass. */
export function readPlan(text) {
  let plan;
  try {
    plan = JSON.parse(text);
  } catch {
    throw new PlanError("the plan is not JSON");
  }
  if (!plan || typeof plan !== "object" || !RUN_ID.test(plan.run ?? "")) throw new PlanError("the plan needs a run ID of letters, digits, . _ -");
  if (typeof plan.title !== "string" || !plan.title.trim()) throw new PlanError("the plan needs a title");
  const secrets = plan.secrets ?? [];
  if (!Array.isArray(secrets) || !secrets.every((s) => typeof s === "string" && ENV_NAME.test(s))) throw new PlanError("secrets lists environment variable names");
  if (!Array.isArray(plan.steps) || !plan.steps.length) throw new PlanError("the plan needs at least one step");
  const steps = plan.steps.map((step, i) => {
    const kind = stepKind(step);
    if (!kind) throw new PlanError(`step ${i + 1} needs exactly one of a note, an exec argument list or an image`);
    return { ...step, kind };
  });
  return { ...plan, secrets, steps };
}

/** A redactor: secret values, token shapes, the repo folder and home folders become placeholders. */
export function redactor({ secrets = [], env = process.env, cwd = process.cwd(), home = homedir() } = {}) {
  const values = secrets.map((name) => [name, env[name]]).filter(([, v]) => typeof v === "string" && v.length >= 4);
  const literal = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
  return (text) => {
    let out = text;
    for (const [name, value] of values) out = out.replace(literal(value), `[redacted:${name}]`);
    for (const shape of TOKEN_SHAPES) out = out.replace(shape, "[redacted:token]");
    out = out.replace(literal(resolve(cwd)), "<repo>");
    if (home && home !== "/") out = out.replace(literal(home), "~");
    for (const path of HOME_PATHS) out = out.replace(path, "<home>");
    return out;
  };
}

const quote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);

const fence = (info, body) => {
  const ticks = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}${info}\n${body.replace(/\n?$/, "\n")}${ticks}`;
};

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Runs one exec step with stdout and stderr in one file, in the order a terminal shows them. */
function runExec(step, cwd, env) {
  const timeout = (Number.isFinite(step.timeout) && step.timeout > 0 ? step.timeout : DEFAULT_TIMEOUT_S) * 1000;
  const scratch = mkdtempSync(join(tmpdir(), "showboat-"));
  const file = join(scratch, "output");
  const fd = openSync(file, "w");
  let r;
  try {
    r = spawnSync(step.exec[0], step.exec.slice(1), { cwd, env, timeout, stdio: ["ignore", fd, fd] });
  } finally {
    closeSync(fd);
  }
  const output = readFileSync(file, "utf8").slice(0, MAX_OUTPUT);
  rmSync(scratch, { recursive: true });
  if (r.error?.code === "ETIMEDOUT") return { output, failure: `timed out after ${timeout / 1000} s` };
  if (r.error) return { output, failure: `could not start: ${r.error.code ?? r.error.message}` };
  if (r.status !== 0) return { output, failure: r.status === null ? `killed by ${r.signal}` : `exit ${r.status}` };
  if (typeof step.expect === "string" && !output.includes(step.expect)) return { output, failure: `the output lacks the expected text "${step.expect}"` };
  return { output, failure: null };
}

/** Copies one image step into the package under a name that carries the run ID. */
function addImage(step, n, { run, cwd, dir }) {
  const from = resolve(cwd, step.image);
  if (!existsSync(from)) return { failure: `the image ${step.image} was not made` };
  const name = `${run}-step${n}${extname(from).toLowerCase() || ".png"}`;
  copyFileSync(from, join(dir, name));
  return { name, failure: null };
}

/** Runs the plan and writes the package. Returns the result that result.json holds. */
export function record(plan, { out, cwd = process.cwd(), env = process.env, now = new Date() }) {
  const redact = redactor({ secrets: plan.secrets, env, cwd });
  const dir = join(out, plan.run);
  mkdirSync(dir, { recursive: true });
  const revision = git(cwd, ["rev-parse", "HEAD"]) ?? "unknown";
  const clean = git(cwd, ["status", "--porcelain"]) === "";
  const parts = [`# ${redact(plan.title)}`, `*${now.toISOString().replace(/\.\d{3}Z$/, "Z")}*`,
    `Run \`${plan.run}\` at revision \`${revision}\`${clean ? "" : " (with uncommitted changes)"}.`];
  let failed = null;
  for (const [i, step] of plan.steps.entries()) {
    const n = i + 1;
    if (step.kind === "note") parts.push(redact(step.note));
    else if (step.kind === "exec") {
      const { output, failure } = runExec(step, cwd, env);
      const command = redact(step.exec.map(quote).join(" "));
      parts.push(fence("bash", command), fence("output", redact(output)));
      if (failure) failed = { step: n, command, reason: redact(failure) };
    } else {
      const image = addImage(step, n, { run: plan.run, cwd, dir });
      if (image.failure) failed = { step: n, command: redact(step.image), reason: redact(image.failure) };
      else parts.push(fence("bash {image}", image.name), `![${redact(step.alt ?? `${plan.run} step ${n}`)}](${image.name})`);
    }
    if (failed) break;
  }
  const status = failed ? "fail" : "pass";
  const skipped = failed ? plan.steps.length - failed.step : 0;
  parts.push(failed
    ? `**Result: FAIL at step ${failed.step}** (${failed.reason}): \`${failed.command}\`. ${skipped} later step(s) did not run.`
    : `**Result: pass** (${plan.steps.length} steps).`);
  writeFileSync(join(dir, "transcript.md"), `${parts.join("\n\n")}\n`);
  const result = { run: plan.run, revision, clean, status, failed, at: now.toISOString() };
  writeFileSync(join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

function main(argv) {
  const at = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const planPath = at("--plan");
  const out = at("--out");
  if (!planPath || !out) throw new PlanError("usage: showboat.mjs --plan <plan.json> --out <dir> [--cwd <repo>]");
  let text;
  try {
    text = readFileSync(planPath, "utf8");
  } catch (error) {
    throw new PlanError(`cannot read ${planPath}: ${error.code ?? error.message}`);
  }
  const result = record(readPlan(text), { out: resolve(out), cwd: resolve(at("--cwd") ?? process.cwd()) });
  process.stdout.write(`${result.status === "pass" ? "pass" : `fail at step ${result.failed.step}: ${result.failed.reason}`} · ${join(out, result.run, "transcript.md")}\n`);
  return result.status === "pass" ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof PlanError)) throw error;
    process.stderr.write(`showboat: ${error.message}\n`);
    process.exitCode = 2;
  }
}
