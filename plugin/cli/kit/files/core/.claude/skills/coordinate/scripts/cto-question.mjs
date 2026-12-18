#!/usr/bin/env node
// A CTO question (#2390): the PM never decides a CTO kind (who-decides.md) the library doesn't cover. It files a
// `CTO: <question>` issue instead, and the CTO answers only an issue that shows the library was checked.
//   node cto-question.mjs draft <request.json>   prints { title, body, labels } for `gh issue create`
//   node cto-question.mjs check <body-file>      refuses a question with no Library checked line
// A request is { question, kind, context, options: [..], decides, library: { entries: [..], why }, covered? }. `draft`
// refuses a kind that isn't the CTO's (the PM or the owner decides it) and a covered one (apply the entry, cite it).
// The label is `[cto] label` in docs/profile.toml, else research:astra.
// Exit 0: drafted, or the question may be answered. 1: refused, with why (for `check`, the comment to post). 2: a
// usage error or a file it can't read.
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseToml } from "../../research/scripts/prose-toml.mjs";
import { route } from "./who-decides.mjs";

const USAGE = "Usage: cto-question.mjs draft <request.json> | check <body-file>";
export const DEFAULT_LABEL = "research:astra";
// `Library checked: <entries searched> - not covered because <why>`, with a hyphen or a dash.
const LIBRARY = /^Library checked:[ \t]*(\S.*?)[ \t]+[-–—][ \t]+not covered because[ \t]+(\S.*)$/m;
export const REFUSAL = "Refused: a CTO question needs a `Library checked: <entries searched> - not covered because <why>` line, so the CTO never answers what the research library already decides (#2390). Add the line, then ask again.";

/** The CTO question label from profile text: `[cto] label`, else research:astra. */
export function ctoLabel(profile = "") {
  const label = profile ? parseToml(profile)?.cto?.label : undefined;
  return typeof label === "string" && label.trim() ? label.trim() : DEFAULT_LABEL;
}

const text = (value, name) => {
  if (typeof value !== "string" || !value.trim()) throw new Error(`the request needs ${name}`);
  return value.trim();
};

/** { title, body, labels } for a CTO question, or throws why the PM mustn't file one. */
export function draft(request, { label = DEFAULT_LABEL, kinds } = {}) {
  const kind = text(request.kind, "a kind");
  const where = route(kind, {}, kinds);
  if (where.who !== "CTO") throw new Error(`${kind} isn't a CTO kind: ${where.next}`);
  if (request.covered) throw new Error(`the library covers it (${request.covered}): apply that entry and cite it, with no CTO question`);
  const options = Array.isArray(request.options) ? request.options.map((o, i) => text(o, `option ${i + 1}`)) : [];
  if (options.length < 2) throw new Error("the request needs at least two options");
  const entries = Array.isArray(request.library?.entries) ? request.library.entries.map((e) => text(e, "a library entry")) : [];
  if (!entries.length) throw new Error("the request needs the library entries searched");
  const body = [
    `Kind: ${kind}`,
    "",
    "## Context",
    text(request.context, "the context"),
    "",
    "## Options",
    ...options.map((o, i) => `${i + 1}. ${o}`),
    "",
    "## What it decides",
    text(request.decides, "what the answer decides"),
    "",
    `Library checked: ${entries.join(", ")} - not covered because ${text(request.library.why, "why the library doesn't cover it")}`,
  ].join("\n");
  return { title: `CTO: ${text(request.question, "the question")}`, body: `${body}\n`, labels: [label] };
}

/** Null when a CTO question's body has its Library checked line; otherwise the refusal comment to post. */
export const checkProblem = (body) => (LIBRARY.test(String(body).replace(/\r\n?/g, "\n")) ? null : REFUSAL);

function profileText() {
  try {
    return readFileSync(join(process.cwd(), "docs", "profile.toml"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

export function main(argv) {
  const [verb, file] = argv;
  if (argv.length !== 2 || !["draft", "check"].includes(verb)) {
    console.error(USAGE);
    return 2;
  }
  let input;
  try {
    input = readFileSync(file, "utf8");
  } catch (error) {
    console.error(`Couldn't read ${file}: ${error.message}`);
    return 2;
  }
  if (verb === "check") {
    const why = checkProblem(input);
    console.log(why ?? "The CTO question shows its library check: answer it.");
    return why ? 1 : 0;
  }
  let label;
  try {
    label = ctoLabel(profileText());
  } catch (error) {
    console.error(`Couldn't read [cto] label in docs/profile.toml: ${error.message}`);
    return 2;
  }
  try {
    console.log(JSON.stringify(draft(JSON.parse(input), { label }), null, 2));
    return 0;
  } catch (error) {
    console.error(`No CTO question: ${error.message}.`);
    return error instanceof SyntaxError ? 2 : 1;
  }
}

/** True when node started this file, also through a symlink (#439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
