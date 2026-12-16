// #1626: forms #1470's `encoded` and `ci` rules let through. Each sample is patch text passed only to guarded(); nothing
// here runs, imports or writes it. Payloads are built at run time, so this file adds no encoded run itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { guarded } from "../../.agents/skills/coordinate/scripts/exfil-guarded.mjs";

/** A patch that adds `lines` at line 1 of `path`, or after `first` context lines when given. */
function file(path, lines, { first = [], at = 1 } = {}) {
  const all = [...first.map((l) => ` ${l}`), ...lines.map((l) => `+${l}`)];
  return { filename: path, status: "modified", patch: `@@ -${at},${first.length} +${at},${all.length} @@\n${all.join("\n")}` };
}
/** What guarded() finds, as "where family thing". */
const caught = (...files) => guarded(files).map((f) => `${f.line ? `${f.file}:${f.line}` : f.file} ${f.family} ${f.thing}`);
const js = (...lines) => caught(file("src/a.ts", lines, { first: ["x()"] }));
const bytes = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 53 + 7) % 256)).toString("base64");
const hex = (n, seed = 1) => Array.from({ length: n }, (_, i) => ((i * 7 + seed * 13) % 16).toString(16)).join("");

test("AC-1626-1: WHEN a PR adds an optional-chained require, require.call or .apply, or an optional-chained constructor call THEN it fails encoded", () => {
  const loads = [
    "const m = require?.(name)", // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
    "const m = require.call(null, name)", // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
    "const m = require.apply(null, [name])", // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
    "const m = require?.call(null, name)",
    "const r = require.bind(null)",
  ];
  for (const line of loads) assert.deepEqual(js(line), ["src/a.ts:2 encoded computed import"], line);
  const constructors = [
    "f.constructor?.(s)()",
    "f.constructor.call(null, s)()",
  ];
  for (const line of constructors) assert.deepEqual(js(line), ["src/a.ts:2 encoded Function"], line);
  const vm = 'require?.("node:vm")';
  assert.deepEqual(js(vm), ["src/a.ts:2 encoded vm"]);
  assert.deepEqual(js('const fs = require?.("node:fs")', "const n = x.constructor.name", "class A { constructor(a) {} }"), []);
});

test("AC-1626-2: WHEN a PR adds 200+ characters of \\u{..} or octal escapes THEN it fails encoded as a hex run", () => {
  assert.deepEqual(js(`const s = "${"\\u{61}".repeat(34)}"`), ["src/a.ts:2 encoded hex run"], "204 characters of \\u{61}");
  assert.deepEqual(js(`const s = "${"\\141".repeat(50)}"`), ["src/a.ts:2 encoded hex run"], "200 characters of octal");
  assert.deepEqual(js(`const s = "${"\\u{61}\\141\\x61".repeat(15)}"`), ["src/a.ts:2 encoded hex run"], "mixed");
  assert.deepEqual(caught(file("tool/a.py", [`s = "${"\\141".repeat(50)}"`])), ["tool/a.py:1 encoded hex run"]);
  assert.deepEqual(js(`const s = "${"\\u{61}".repeat(33)}"`, `const t = "${"\\141".repeat(49)}"`), [], "198 and 196 pass");
});

test("AC-1626-3: WHEN a PR adds or changes a prepublish, preprepare or postprepare entry in a package.json THEN it fails ci", () => {
  const pkg = (...lines) => ({ filename: "package.json", status: "modified", patch: `@@ -1,3 +1,3 @@\n {\n${lines.join("\n")}\n }` });
  for (const key of ["prepublish", "preprepare", "postprepare"]) {
    assert.deepEqual(caught(pkg(`+  "scripts": { "${key}": "node x.js" },`)), ["package.json ci package.json"], `${key} added`);
    assert.deepEqual(caught(pkg('   "scripts": {', `-    "${key}": "a",`, `+    "${key}": "b",`, "   },")), ["package.json ci package.json"], `${key} changed`);
  }
  assert.deepEqual(caught(pkg('   "scripts": {', '+    "prepublishOnly": "x",', "   },")), [], "a script npm install doesn't run");
});

test("AC-1626-4: WHEN a PR adds __import__(name) or importlib.import_module(name) to a .py file THEN it fails encoded", () => {
  for (const line of ["m = __import__(name)", "m = importlib.import_module(name)", "from importlib import import_module"]) {
    assert.deepEqual(caught(file("tool/a.py", ["import os", line])), ["tool/a.py:2 encoded computed import"], line);
  }
  assert.deepEqual(caught(file("tool/a.py", ["# __import__ in a comment", "import importlib.util"])), []);
});

test("AC-1626-4: WHEN a PR adds eval to an extensionless file starting #! with a shell THEN it fails encoded", () => {
  const run = 'eval "$s"';
  for (const bang of ["#!/bin/sh", "#!/bin/bash -e", "#!/usr/bin/env bash", "#!/usr/bin/env -S zsh -f"]) {
    assert.deepEqual(caught(file("bin/run", [bang, run])), ["bin/run:2 encoded eval"], bang);
  }
  assert.deepEqual(caught(file("x.sh", [run], { first: ["# a comment line"] })), ["x.sh:2 encoded eval"], "a comment above doesn't move it");
  // Line 1 isn't shown: it can't be shown not to be a shell script, so it fails closed (Q2).
  assert.deepEqual(caught(file("bin/run", [run], { first: ["set -e"], at: 20 })), ["bin/run:21 encoded eval"]);
  // A `#!` for another language reads with that language's rules (Q1).
  const nodeRun = "eval(s)"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(caught(file("bin/run", ["#!/usr/bin/env node", nodeRun])), ["bin/run:2 encoded eval"]);
  assert.deepEqual(caught(file("bin/run", ["#!/usr/bin/python3", "__import__(n)"])), ["bin/run:2 encoded computed import"]);
  // A file whose line 1 is shown and isn't a `#!` line is not a script, and dotfiles and named files keep their rules.
  assert.deepEqual(caught(file("Makefile", ["all:", "\t$(eval X := 1)"])), []);
  const word = "eval";
  assert.deepEqual(caught(file(".gitignore", [word], { first: ["a"], at: 9 }), file("bin/x.txt", [word], { first: ["a"], at: 9 })), []);
});

test("AC-1626-5: WHEN a PR adds eval or a computed import() inside an .html file's <script> THEN it fails encoded", () => {
  const page = (...lines) => caught(file("web/index.html", lines, { first: ["<!doctype html>"] }));
  const inline = "<script>eval(s)</script>"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(page(inline), ["web/index.html:2 encoded eval"]);
  const module = "  await import(name)";
  assert.deepEqual(page('<script type="module">', module, "</script>"), ["web/index.html:3 encoded computed import"]);
  const afterProse = "<p>Don't</p><script>eval(s)</script>"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(page(afterProse), ["web/index.html:2 encoded eval"], "an apostrophe outside can't hide it");
  const insideOnly = "  eval(s)"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(page(insideOnly, "</script>"), ["web/index.html:2 encoded eval"], "a hunk that opens inside a script");
  assert.deepEqual(page('<script src="./app.js"></script>', "<script>import('./x.mjs')</script>"), []);
  // The CTO's ruling (#1626, comment 7453646021): an .html hunk is also read whole, so prose that names eval or Function
  // fails too, and takes `Allows: encoded <path>`.
  assert.deepEqual(page("<p>Use eval with care. A Function key.</p>"), ["web/index.html:2 encoded eval", "web/index.html:2 encoded Function"]);
});

test("AC-1626-5: WHEN a <script> tag sits in a JS string and the real tag isn't in the hunk THEN eval or import() still fails", () => {
  // C's probes (PR #1629): an .html hunk at line 40 with plain context lines.
  const at40 = (...lines) => caught(file("web/a.html", lines, { first: ["<div>", "<p>x</p>", "<span>y</span>"], at: 40 }));
  const doubleQuoted = 'const t = "<script>"; eval(s)'; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(at40(doubleQuoted), ["web/a.html:43 encoded eval"]);
  const singleQuoted = "var t = '<script >'; eval(s)"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(at40(singleQuoted), ["web/a.html:43 encoded eval"]);
  const backtick = "const t = `<script>`;";
  const load = "await import(name)";
  assert.deepEqual(at40(backtick, load, "`"), ["web/a.html:44 encoded computed import"]);
  const bare = "eval(s)"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(at40(bare), ["web/a.html:43 encoded eval"], "the control");
  assert.deepEqual(caught(file("web/a.html", [doubleQuoted], { first: ["<div>", "<p>x</p>", "<script>"], at: 40 })), ["web/a.html:43 encoded eval"], "the real tag shown");
  // Both readings at once: a fake tag in a template, then prose with one backtick before the next script. The whole hunk
  // and a guessed start each miss it; the hunk's scripts read from either start find it.
  const later = "eval(s)"; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
  assert.deepEqual(at40("x = `<script>`;", "</script>", "<p>a ` b</p>", "<script>", later, "y = `q`;"), ["web/a.html:47 encoded eval"]);
});

test("AC-1626-5: WHEN a PR adds a Worker of a data: URL THEN it fails encoded", () => {
  const workers = [
    'new Worker("data:text/javascript,postMessage(1)")', // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
    "new SharedWorker(`data:text/javascript,${s}`)", // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
    "new Worker(URL.createObjectURL(blob))",
  ];
  for (const line of workers) assert.deepEqual(js(line), ["src/a.ts:2 encoded computed import"], line);
  assert.deepEqual(js('new Worker("./w.js")', 'new Worker(new URL("./w.js", import.meta.url), { type: "module" })'), []);
});

test("AC-1626-6: WHEN an 800-character base64 blob is wrapped at 76 with comments, parentheses, .concat, keys or continuations THEN it fails encoded", () => {
  const pieces = bytes(600).match(/.{1,76}/g);
  assert.equal(pieces.length, 11);
  const last = pieces.length - 1;
  const wrapped = {
    "a trailing comment on each line": pieces.map((p, i) => `${i ? "  " : "const p = "}"${p}"${i < last ? " + // part" : ";"}`),
    "parentheses around each piece": pieces.map((p, i) => `${i ? "  " : "const p = "}("${p}")${i < last ? " +" : ";"}`),
    ".concat( between pieces": pieces.map((p, i) => `${i ? "  .concat(" : "const p = "}"${p}"${i ? ")" : ""}`),
    "object values": ["const p = {", ...pieces.map((p, i) => `  k${i}: "${p}",`), "};"],
    "backslash continuations": pieces.map((p, i) => `${i ? "" : 'const p = "'}${p}${i < last ? "\\" : '";'}`),
  };
  for (const [form, lines] of Object.entries(wrapped)) {
    assert.deepEqual(js(...lines), [`src/a.ts:${form === "object values" ? 3 : 2} encoded base64 run`], form);
  }
  assert.deepEqual(caught(file("tool/a.py", pieces.map((p, i) => `${i ? "    " : "p = ("}"${p}"${i < last ? "  # part" : ")"}`))), ["tool/a.py:1 encoded base64 run"]);
});

test("AC-1626-6: WHEN consecutive lines hold hash lists or other text THEN they don't join", () => {
  const manifest = Array.from({ length: 10 }, (_, i) => `  "x/y${i}.mjs": "${hex(64, i)}",`);
  assert.deepEqual(caught(file("plugin/cli/kit/manifest.json", manifest, { first: ["{"] })), [], "a manifest of path: hash lines");
  const integrity = Array.from({ length: 6 }, (_, i) => `      "integrity": "sha512-${bytes(66 + i).slice(0, 86)}=="`);
  assert.deepEqual(caught(file("package-lock.json", integrity, { first: ["{"] })), [], "consecutive integrity lines");
  assert.deepEqual(caught(file("sums.yml", Array.from({ length: 6 }, (_, i) => `  k${i}: ${hex(64, i)}`))), [], "hex under unquoted keys");
  const half = bytes(150).slice(0, 100);
  assert.deepEqual(js(`const p = ["${half}", // a`, `  f("${half}")]`), [], "a call ends the blob");
  assert.deepEqual(js(`const p = "${half}" + // a`, "", `  "${half}"`), [], "a blank line ends the blob");
});

/** The CPU milliseconds of guarded() over `files`, the fastest of three runs. */
function cpu(files) {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const started = process.cpuUsage();
    guarded(files);
    const { user, system } = process.cpuUsage(started);
    best = Math.min(best, (user + system) / 1000);
  }
  return best;
}
const fill = (unit, size) => unit.repeat(Math.ceil(size / unit.length));
const lines = (unit, size) => fill(`${unit}\n`, size).split("\n").filter(Boolean);
const added = (path, rows) => [{ filename: path, status: "added", patch: `@@ -0,0 +1,${rows.length} @@\n${rows.map((r) => `+${r}`).join("\n")}` }];
// Each scan #1626 adds or widens, on its worst case. A linear scan grows about 4x from 400 KB to 1.6 MB.
const LOADERS = "require?.(new Worker("; // suspicious-code-allow dynamic-exec: #1626 threat-list sample, passed only to guarded() as patch text https://github.com/jsmigendevelopment/onRails/issues/1626#issuecomment-7453646021
const HANDED = "require.call;x.constructor?.y";
const HOSTILE = {
  "unclosed \\u{ escapes": (n) => added("src/a.ts", [fill("\\u{fff", n)]),
  "one run of octal escapes": (n) => added("src/a.ts", [fill("\\141", n)]),
  "unclosed optional-chained require and new Worker calls": (n) => added("src/a.ts", [fill(LOADERS, n)]),
  "require.call and .constructor?. with no call": (n) => added("src/a.ts", lines(HANDED, n)),
  "__import__ on every line of a .py file": (n) => added("tool/a.py", lines("__import__ import_module", n)),
  "a #! line of 1.6 MB": (n) => added("bin/run", [`#!/usr/bin/env ${fill("-x ", n)}`, "eval"]),
  "unclosed and alternating script tags": (n) => added("web/a.html", lines("<script <script></script>", n)),
  "pieces on consecutive lines with long comments and keys": (n) => added("src/a.ts", lines(`"${"A".repeat(48)}" // ${"#".repeat(200)} ${"//".repeat(100)}\nk k k k k ${"a ".repeat(100)}`, n)),
  "hex pieces with quoted keys on consecutive lines": (n) => added("a.json", lines(`"k": "${"f".repeat(64)}",`, n)),
};

for (const [name, make] of Object.entries(HOSTILE)) {
  test(`AC-1626 timing: WHEN the input is ${name} THEN 1.6 MB takes at most 8 times as long as 400 KB, and under 10 seconds`, () => {
    const small = make(400_000), large = make(1_600_000);
    cpu(small);
    const ratio = cpu(large) / Math.max(cpu(small), 1);
    const started = performance.now();
    guarded(large);
    const wall = performance.now() - started;
    assert.ok(ratio <= 8, `${name}: ratio ${ratio.toFixed(2)}`);
    assert.ok(wall < 10_000, `${name}: ${Math.round(wall)} ms`);
  });
}
