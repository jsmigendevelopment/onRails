#!/usr/bin/env node
// #2318: the build check on a pull request body, from a file or stdin, run before the pull request opens. The body needs
// one "Counterexample tried: <case>. Result: <held | fixed ...>" line. A found defect is fixed before the pull request
// opens, so any result but "held" or "fixed" fails. Exit 0 when it passes, 1 when it fails, 2 for a usage or read error.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "Usage: node check-counterexample.mjs [<body-file>|-]";
const HIDDEN = /<!--[\s\S]*?(?:-->|$)|^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm;
const LINE = /^[ \t]*(?:[-*+][ \t]+)?[*_]*counterexample tried[*_]*[ \t]*:[*_]*(.*)$/im;
const RESULT = /(?<![\p{L}\p{N}])result[*_]*[ \t]*:[*_]*/iu;
const EDGE = /^[\s.;,·—–-]+|[\s.;,·—–-]+$/g;
// "fixed" names the defect and its fix after it, so a reviewer can find the test that covers it.
const OUTCOME = /^(?:held\b|fixed\b[\s:;,·—–-]*[^\s:;,·—–-])/i;
const FORMAT = 'Write "Counterexample tried: <the case you tried>. Result: held" or "... Result: fixed: <the defect and its fix>".';

/** What is wrong with the body's counterexample line, or null when it names a case and an allowed result. */
export function counterexampleProblem(body) {
  const line = LINE.exec(body.replace(HIDDEN, ""))?.[1] ?? "";
  if (!line.trim()) return `Missing "Counterexample tried:" line. ${FORMAT}`;
  const result = RESULT.exec(line);
  const tried = (result ? line.slice(0, result.index) : line).replace(EDGE, "");
  const outcome = result ? line.slice(result.index + result[0].length).replace(EDGE, "") : "";
  if (!tried) return `Counterexample without a case: name the input, caller or state you tried. ${FORMAT}`;
  if (!outcome) return `Counterexample without a result: say what happened. ${FORMAT}`;
  if (!OUTCOME.test(outcome)) return `Counterexample result is "${outcome}": a found defect is fixed before the pull request opens, then the result says "fixed" and names the defect. ${FORMAT}`;
  return null;
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (args.length > 1) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let body;
  try {
    body = readFileSync(args.length && args[0] !== "-" ? args[0] : 0, "utf8").replaceAll("\r\n", "\n");
  } catch (error) {
    process.stderr.write(`check-counterexample: could not read the body (${error.code}).\n`);
    return 2;
  }
  const problem = counterexampleProblem(body);
  if (problem) process.stderr.write(`${problem}\n`);
  return Number(Boolean(problem));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}
if (isMainModule()) process.exitCode = main(process.argv.slice(2));
