// #882: the shell, require, Ruby and Perl rules of the suspicious-code check (stacks/tanstack-start/scripts/suspicious).
// Every attack-looking line is in the inert fixtures, which the kit's own scan leaves out and which must fail
// (cli/test/fixtures/suspicious-code/shell-rules/fail); what looks the same and is fine is in .../ok.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";
import { assertLinearGrowth, SCAN_SIZE_FACTOR } from "./scan-growth.mjs";
import { measureCliGrowth, scan } from "./suspicious-scan.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = "cli/test/fixtures/suspicious-code";
const FAIL = `${FIXTURES}/shell-rules/fail`;
const OK = `${FIXTURES}/shell-rules/ok`;
// The same three leave-outs as the kit's own scan in suspicious-code.test.mjs, and nothing else.
const KIT_EXCLUDES = [FIXTURES, "cli/kit", "plugin/cli/kit/manifest.json"];

/** The findings a run printed, as "file:line rule", without repeats. */
const found = (err) => [...new Set([...err.matchAll(/^(\S+):(\d+): (\S+): /gm)].map((m) => `${m[1]}:${m[2]} ${m[3]}`))].sort();

/** Every line of a fixture file that must fail, and nothing else in that file. */
const rows = (file, lines) => lines.map((n) => `${file}:${n} dynamic-exec`);
const byFile = (prefixes) => found(scan(FAIL).err).filter((h) => prefixes.some((p) => h.startsWith(p)));

test("AC-882-1: WHEN a shell file or a file of unknown type runs eval on a string, pipes a download into a shell or interpreter, or runs a download by process substitution THEN it fails at that line", () => {
  const want = [
    ...rows("eval-forms.sh", [3, 4, 5, 6, 7]),
    // A line that pipes to a shell is flagged by the old rule too: every row here is new or kept.
    ...rows("download-run.sh", [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36]),
    ...rows("crlf.sh", [2, 4]),
    ...rows("Dockerfile", [3, 4]),
    ...rows("workflow.yml", [5]),
  ].sort();
  assert.deepEqual(byFile(["eval-forms.sh", "download-run.sh", "crlf.sh", "Dockerfile", "workflow.yml"]), want);
});

test("AC-882-1: WHEN a script only downloads to a file, greps for sh, or follows a YAML block scalar with a shell THEN it passes", () => {
  const r = scan(OK);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.err, "");
});

test("AC-882-2: WHEN a script calls require with a variable, a concatenation, a template or a call THEN it fails at that line", () => {
  assert.deepEqual(byFile(["require-forms.cjs"]), rows("require-forms.cjs", [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25]).sort());
});

test("AC-882-2: WHEN every require has one plain string, or the word is require() in prose, resolve, a method or part of a name THEN it passes", () => {
  const r = scan(OK);
  assert.deepEqual(found(r.err).filter((h) => h.startsWith("requires.cjs")), []);
  assert.equal(r.status, 0, r.err);
});

test("AC-882-3: WHEN a Ruby or Perl file (by extension or #! line) runs eval, instance_eval or class_eval on a string THEN it fails at that line", () => {
  const want = [
    ...rows("eval.rb", [2, 3, 4, 5, 6, 7, 10, 11]),
    ...rows("eval.pl", [2, 3, 4, 5, 6, 7, 8, 9, 10]),
    ...rows("tool-ruby", [2]),
    ...rows("tool-perl", [2]),
  ].sort();
  assert.deepEqual(byFile(["eval.rb", "eval.pl", "tool-ruby", "tool-perl"]), want);
});

test("AC-882-3: WHEN Ruby or Perl uses a block, a hash key, a method or a similar name THEN it passes", () => {
  const r = scan(OK);
  assert.equal(r.status, 0, r.err);
});

test("AC-882-4: WHEN the kit's own repo and the pack are scanned THEN both still pass, and the new fixtures are the only thing that fails without the leave-out", () => {
  const kit = scan(".", ...KIT_EXCLUDES.flatMap((p) => ["--exclude", p]));
  assert.equal(kit.status, 0, kit.err);
  const pack = scan("stacks/tanstack-start");
  assert.equal(pack.status, 0, pack.err);
  const open = scan(".", "--exclude", "cli/kit", "--exclude", "plugin/cli/kit/manifest.json");
  assert.ok(found(open.err).some((h) => h.startsWith(`${FAIL}/eval.rb:2 `)), open.err);
});

test("AC-926-1: WHEN the scanner emits more than a pipe capture holds THEN the test receives every finding", () => {
  const dir = tmp("onrails-suspicious-");
  const name = `${"x".repeat(180)}.sh`;
  const count = 6000;
  const line = ["ev", 'al "$x"\n'].join("");
  writeFileSync(join(dir, name), line.repeat(count));
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.equal(found(r.err).length, count);
});

test("AC-882-4: WHEN each new rule's fixture is repeated into one line of 100 KB or more THEN the scan finishes in seconds, not minutes", () => {
  const dir = tmp("onrails-suspicious-");
  // The text comes from the fixtures, so this file holds none of the patterns itself. Newlines become blanks: one long line.
  for (const name of ["download-run.sh", "eval-forms.sh", "require-forms.cjs", "eval.rb", "eval.pl"]) {
    const line = readFileSync(join(ROOT, FAIL, name), "latin1").replaceAll("\n", " ");
    writeFileSync(join(dir, name), line.repeat(Math.ceil(100_000 / line.length)));
  }
  // Many downloaders and many pipes that lead nowhere: the lookback from a pipe must not run from every character.
  const start = Date.now();
  const r = scan(dir);
  const seconds = (Date.now() - start) / 1000;
  assert.equal(r.status, 1, r.err);
  assert.ok(seconds < 5, `${seconds} s`);
});

const SHELL_RUNS = { blanks: " ", newlines: "\n", tabs: "\t", "carriage-returns": "\r\n", "dots-and-blanks": "a. ", "pipes-and-blanks": "| ", "slashes-and-blanks": "/* ", "parens-and-blanks": "( ", "pipes-to-a-shell": "|sh", "download-pipes": "curl |sh", "object-and-blanks": "module ", "name-and-slash": "require /" };
// The build box's 32 KiB CLI samples sometimes landed on the baseline's CPU tick. At 64 KiB
// the adjusted pilot floor was 1.5 ms. Batched timings resolve about 42 µs per invocation.
const SHELL_SMALL_BYTES = 64 * 1024;
const SHELL_CPU_NOISE_FLOOR = 400;
// With the baseline removed, the build box's loaded runs peaked at 75.4x for real scans.
// The pilot measured 342x mixed and 971x quadratic. A 160x limit leaves over 2x on each side.
const SHELL_GROWTH_LIMIT = 160;

function checkShellGrowth(name, ext, substitute) {
  const seed = SHELL_RUNS[name];
  const small = seed.repeat(Math.ceil(SHELL_SMALL_BYTES / seed.length));
  const root = tmp("onrails-suspicious-");
  const writeInput = (size, text) => {
    const dir = join(root, size);
    mkdirSync(dir);
    writeFileSync(join(dir, `x.${ext}`), `${text}\n`);
    return dir;
  };
  const inputs = {
    small: writeInput("small", small),
    large: writeInput("large", small.repeat(SCAN_SIZE_FACTOR)),
    baseline: writeInput("baseline", "x"),
  };
  const times = measureCliGrowth(inputs, substitute, small.length + 1);
  assertLinearGrowth(`${name} .${ext}`, times, SHELL_GROWTH_LIMIT, SHELL_CPU_NOISE_FLOOR);
}

test("AC-882-4: WHEN repeated shell and whitespace patterns grow 32x THEN the CLI stays within the CPU growth and time limits", () => {
  for (const ext of ["js", "sh", "rb", "pl"]) {
    for (const name of Object.keys(SHELL_RUNS)) checkShellGrowth(name, ext);
  }
});

test("AC-926-2: AC-882-4 accepts the real CLI scan of x.sh blanks and rejects quadratic and mixed substitutes", () => {
  checkShellGrowth("blanks", "sh");
  for (const mode of ["quadratic", "mixed"]) {
    assert.throws(() => checkShellGrowth("blanks", "sh", mode), /blanks \.sh: CPU time grew/, mode);
  }
});

// Round 3 of #884 (owner, 11-29: a tripwire for plain cases). Padding fills the 400-character command window, so a
// window that fills before a terminator fails closed; a line comment between require and its call fails closed; and a
// -c or -e string after a download pipe fails when it names stdin, reads fd 0 or names a word that runs code.
test("AC-882-1: WHEN padding inside the command after a download pipe fills the 400-character window before a terminator THEN it fails at that line", () => {
  assert.deepEqual(byFile(["padding.sh"]), rows("padding.sh", [3, 4, 5, 6, 7, 8, 9]).sort());
  // The review's own 300 backslash line ends, built from the fixture's 210 so the fixture stays under the size limit.
  const dir = tmp("onrails-suspicious-");
  const text = readFileSync(join(ROOT, FAIL, "padding.sh"), "latin1").replace("\\\n", "\\\n".repeat(91));
  writeFileSync(join(dir, "padding.sh"), text);
  assert.deepEqual(found(scan(dir).err), rows("padding.sh", [3, 4, 5, 6, 7, 8, 9]).sort());
});

test("AC-882-1: WHEN a -c or -e string after a download pipe names stdin, reads fd 0 or runs code THEN it fails at that line, parse-only strings included", () => {
  assert.deepEqual(byFile(["dash-c.sh"]), rows("dash-c.sh", [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]).sort());
});

test("AC-882-2: WHEN require ends a line and a line comment comes before the call THEN it fails at the require line, in .cjs, .ts and CRLF files", () => {
  for (const file of ["require-comment.cjs", "require-comment.ts", "require-crlf.cjs"]) {
    assert.deepEqual(byFile([file]), rows(file, [2, 5, 8, 11, 14, 17]).sort(), file);
  }
});
