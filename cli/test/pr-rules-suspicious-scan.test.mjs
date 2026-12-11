// #1867: pr-rules.mjs runs the gate's suspicious-code scan (AC-838-7) on the files a pull request adds or changes, so a
// builder sees a hit before the gate. Main's checkout is a temp repo that holds the kit's scanner; the head is a real
// commit on top of it. Every hit below is built from pieces at run time, so this file is not a hit itself.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { put, tmp, unixOnly } from "./helpers.mjs";
import { checkout, git, patchedFile, rules } from "./pr-rules-fakes.mjs";
import { scan } from "./suspicious-scan.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCANNER = "stacks/tanstack-start/scripts";
// The leave-outs of the kit's own scan in AC-838-7 and AC-882-4.
const KIT_EXCLUDES = ["cli/test/fixtures/suspicious-code", "cli/kit", "plugin/cli/kit/manifest.json"];

// Four hash-like values on lines in a row: 256 hex digits the scan reads as one blob (#1865). Each is its own statement,
// so the exfil check's `encoded` family, which joins only pieces with nothing but quotes and commas between, passes them.
const HASHES = `${[1, 2, 3, 4].map((n) => `export const hash${n} = "${"0123456789abcdef".repeat(4)}";`).join("\n")}\n`;
// A timer given a string: the scan's dynamic-exec, which the exfil check doesn't read.
const RUNS = `export const later = () => ${"set"}${"Timeout"}("tick()", 10);\n`;
const ALLOW = `${"suspicious-code-"}allow dynamic-exec: reviewed`;
const REVIEW = "https://github.com/example-org/example-app/pull/7";

/** The findings a run printed, as "file:line rule". */
const found = (err) => [...err.matchAll(/^(\S+):(\d+): (\S+): /gm)].map((m) => `${m[1]}:${m[2]} ${m[3]}`);

/** Main's checkout with the kit's scanner committed, or without it. */
function main({ scanner = true } = {}) {
  const dir = checkout();
  if (scanner) {
    mkdirSync(join(dir, SCANNER), { recursive: true });
    cpSync(join(ROOT, SCANNER, "check-suspicious.ts"), join(dir, SCANNER, "check-suspicious.ts"));
    cpSync(join(ROOT, SCANNER, "suspicious"), join(dir, SCANNER, "suspicious"), { recursive: true });
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "scanner");
  }
  return dir;
}

/** Runs main's pr-rules.mjs on pull request 9, whose head commit adds `added` ({ path: text }) on top of `dir`. The
 * patch GitHub sends is the text's lines, or `patches[path]` when given. */
function pullRequest(added, { dir = main(), patches = {} } = {}) {
  const base = git(dir, "rev-parse", "HEAD").trim();
  for (const [path, text] of Object.entries(added)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "head");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const files = Object.entries(added).map(([path, text]) =>
    patchedFile(path, (patches[path] ?? text.replace(/\n$/, "")).split("\n").map((line) => `+${line}`), { status: "added" }));
  return { head, ...rules({ dir, sha: head, base, files, args: ["9", "--repo", "acme/app", "--head", head] }) };
}

/** The findings the gate's scanner prints for the same files in a folder of their own. */
function gateFindings(added) {
  const dir = tmp("onrails-scan-");
  for (const [path, text] of Object.entries(added)) put(dir, path, text);
  return found(scan(dir).err);
}

test("AC-1867-1: WHEN a pull request adds four hash values on lines in a row THEN pr-rules exits 1 and names the file, the line and encoded-blob, as the gate's scan does", unixOnly, () => {
  const added = { "cli/test/hashes.test.mjs": HASHES };
  const r = pullRequest(added);
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(found(r.stderr), ["cli/test/hashes.test.mjs:1 encoded-blob"], r.stderr);
  assert.deepEqual(found(r.stderr), gateFindings(added));
  assert.equal(r.stdout, "", "no pass line beside a fail");
});

test("AC-1867-1: WHEN a flagged file's name holds a tab or a quote THEN pr-rules still reads it and names it", unixOnly, () => {
  for (const path of ["src/a\tb.js", 'src/say "hi".js']) {
    const r = pullRequest({ [path]: HASHES });
    assert.equal(r.status, 1, `${JSON.stringify(path)}: ${r.stdout}${r.stderr}`);
    assert.ok(r.stderr.includes(`${path}:1: encoded-blob: `), r.stderr);
  }
});

test("AC-1867-1: WHEN a pull request adds code that runs a string THEN pr-rules fails on the same dynamic-exec hit as the gate's scan", unixOnly, () => {
  const added = { "src/run.js": `// a helper\n${RUNS}` };
  const r = pullRequest(added);
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(found(r.stderr), ["src/run.js:2 dynamic-exec"], r.stderr);
  assert.deepEqual(found(r.stderr), gateFindings(added));
});

test("AC-1867-1: WHEN the hit is in a path the kit's scan leaves out THEN pr-rules passes it, and the same file anywhere else fails", unixOnly, () => {
  for (const path of ["cli/test/fixtures/suspicious-code/fail/x.js", "cli/kit/files/x.js", "plugin/cli/kit/manifest.json"]) {
    const left = pullRequest({ [path]: HASHES });
    assert.equal(left.status, 0, `${path}: ${left.stderr}`);
  }
  const elsewhere = pullRequest({ "plugin/cli/kit/other.json": HASHES });
  assert.equal(elsewhere.status, 1, elsewhere.stdout);
  assert.deepEqual(found(elsewhere.stderr), ["plugin/cli/kit/other.json:1 encoded-blob"]);
});

test("AC-1867-1: WHEN an added allow comment names the rule and links a review THEN it clears the hit as the scanner does, and the lane line still names it; without the link the hit fails", unixOnly, () => {
  const reviewed = pullRequest({ "src/run.js": `// ${ALLOW} ${REVIEW}\n${RUNS}` });
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const lane = reviewed.stdout.split("\n").find((line) => line.startsWith("Lane: risky, needs `pr-security`"));
  assert.ok(lane?.includes(`src/run.js: adds a ${"suspicious-code-"}allow line`), reviewed.stdout);
  const unlinked = pullRequest({ "src/run.js": `// ${ALLOW}\n${RUNS}` });
  assert.equal(unlinked.status, 1, unlinked.stdout);
  assert.deepEqual(found(unlinked.stderr), ["src/run.js:2 dynamic-exec"]);
});

test("AC-1867-1: WHEN a pull request adds a file over 10 MB THEN pr-rules fails it as too big to scan, in seconds", unixOnly, () => {
  const start = Date.now();
  const r = pullRequest({ "src/big.js": `${"a".repeat(11 * 1024 * 1024)}\n` }, { patches: { "src/big.js": "export {};" } });
  const seconds = (Date.now() - start) / 1000;
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^src\/big\.js:1: encoded-blob: too big to scan/m);
  assert.ok(seconds < 60, `${seconds} s`);
});

/** Runs pr-rules on a head that adds src/a.js, made in `dir` or in another checkout. `drop` deletes the file's blob from
 * `dir` after the commit, so the head's tree is there and its content isn't. */
function headOf({ elsewhere = false, drop = false } = {}) {
  const dir = main();
  const base = git(dir, "rev-parse", "HEAD").trim();
  const at = elsewhere ? checkout() : dir;
  put(at, "src/a.js", "export const a = 1;\n");
  git(at, "add", "-A");
  git(at, "commit", "-qm", "head");
  const head = git(at, "rev-parse", "HEAD").trim();
  if (drop) {
    const blob = git(dir, "rev-parse", "HEAD:src/a.js").trim();
    rmSync(join(dir, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
  }
  return rules({ dir, sha: head, base, files: [patchedFile("src/a.js", ["+export const a = 1;"], { status: "added" })], args: ["9", "--repo", "acme/app", "--head", head] });
}

test("AC-1867-1: WHEN a file in the head can't be read from main's checkout THEN pr-rules can't scan it, so it exits 2, never a pass", unixOnly, () => {
  const r = headOf({ drop: true });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /^Couldn't run the suspicious-code scan on #9's files at [0-9a-f]{40}, so it can't pass: /m);
  assert.equal(r.stdout, "");
});

test("AC-1867-2: WHEN main's checkout doesn't hold the head THEN pr-rules gives main's result and says the scan didn't run", unixOnly, () => {
  const r = headOf({ elsewhere: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^#9 @ [0-9a-f]{40}: closes #5 from feat\/5-share, 1 changed lines\.$/m);
  assert.match(r.stderr, /^The suspicious-code scan didn't run: [0-9a-f]{40} isn't in this checkout\. Fetch it into this checkout/m);
});

test("AC-1867-2: WHEN a pull request adds nothing the scan flags THEN pr-rules gives the same result as a main without the scan", unixOnly, () => {
  // Prose is outside the scan, so hash values in a Markdown file pass as they do in the gate.
  const added = { "src/ok.ts": "export const sum = (a: number, b: number) => a + b;\n", "docs/hashes.md": HASHES };
  const scanned = pullRequest(added);
  const plain = pullRequest(added, { dir: main({ scanner: false }) });
  assert.equal(scanned.status, 0, scanned.stderr);
  assert.equal(scanned.stderr, plain.stderr);
  assert.equal(scanned.stdout.replaceAll(scanned.head, "HEAD"), plain.stdout.replaceAll(plain.head, "HEAD"));
});

test("AC-1867-3: WHEN the kit's own repo is scanned with the leave-outs AC-838-7 and AC-882-4 use THEN it passes, this pull request's files included", () => {
  const r = scan(".", ...KIT_EXCLUDES.flatMap((p) => ["--exclude", p]));
  assert.equal(r.status, 0, r.err);
});
