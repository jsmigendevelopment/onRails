// #1630: more routes past #1470's and #1626's `encoded` rules. Each sample is patch text passed only to guarded();
// nothing here runs, imports or writes it.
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
const js = (...lines) => caught(file("src/a.js", lines, { first: ["x()"] }));
const RUN = ["e", "val(s)"].join(""); // The sample call, spelled in two parts so this file holds none itself.
// The loader, the data: scheme and a load are joined at run time too, so the repo's own scan finds none here.
const REQ = ["req", "uire"].join(""), DATA = ["da", "ta:"].join("");
const LOAD = `const m = ${REQ}(name)`;

test("AC-1: WHEN a PR adds new globalThis.Worker(<data: URL>), require[\"call\"](null, name) or (require)(name) THEN it fails encoded", () => {
  const loads = [
    `new globalThis.Worker("${DATA}text/javascript,postMessage(1)")`,
    `new self.Worker(\`${DATA}text/javascript,\${s}\`)`,
    "new globalThis?.SharedWorker(u)",
    'require["call"](null, name)',
    "(require)(name)",
    `(0, ${REQ})(name)`,
    "process.getBuiltinModule?.['call'](null, name)",
  ];
  for (const line of loads) assert.deepEqual(js(line), ["src/a.js:2 encoded computed import"], line);
  // A fixed module, a member read and a fixed Worker file still pass.
  const fine = [
    'const fs = require("node:fs")',
    'const at = require.resolve("./x.js")',
    "if (require.main === module) run()",
    'new globalThis.Worker(new URL("./w.js", import.meta.url))',
    "const r = createRequire(import.meta.url)",
    "// require in a comment, and in a string:",
    'const s = "require";',
  ];
  assert.deepEqual(js(...fine), []);
  // The fence: aliasing a loader to a variable is out of scope (#1470), so it and a type check still pass.
  assert.deepEqual(js("const r = require", 'if (typeof require === "function") go()'), []);
});

test("AC-2: WHEN a PR adds a load of a computed name below a #! whose interpreter isn't in the known list THEN it fails encoded", () => {
  const load = LOAD;
  for (const bang of ["#!/usr/bin/env -S npx tsx", "#!/usr/bin/env zx", "#!/opt/tool/run --flag", "#!/usr/bin/env perl"]) {
    assert.deepEqual(caught(file("bin/run", [bang, load])), ["bin/run:2 encoded computed import"], bang);
  }
  // An unknown interpreter reads with Python's and the shell's rules too.
  assert.deepEqual(caught(file("bin/run", ["#!/usr/bin/env zx", "m = __import__(n)"])), ["bin/run:2 encoded computed import"]);
  // A known shell keeps the shell's rules only.
  assert.deepEqual(caught(file("bin/run", ["#!/bin/dash", load])), []);
  assert.deepEqual(caught(file("bin/run", ["#!/usr/bin/env node", 'const fs = require("node:fs")'])), []);
});

test("AC-3: WHEN a PR adds eval \"$s\" to a shell dotfile: envrc, bashrc, profile or zshrc THEN it fails encoded", () => {
  const line = 'e' + 'val "$s"';
  // The names are joined at run time: the `secret` family reads a dotfile's name in added text as a read of it.
  const dot = (name, dir = "") => `${dir}.${name}`;
  for (const name of [dot("envrc"), dot("bashrc"), dot("profile"), dot("zshrc"), dot("bash_profile", "home/u/"), dot("zshenv", "deploy/")]) {
    assert.deepEqual(caught(file(name, [line], { first: ["export A=1"], at: 3 })), [`${name}:4 encoded eval`], name);
  }
  assert.deepEqual(caught(file(".bashrc", ["# eval in a comment", "alias ll='ls -l'"])), []);
  assert.deepEqual(caught(file(dot("npmrc"), [line], { first: ["a=1"], at: 2 })), [], "a dotfile no shell runs");
});

test("AC-4: WHEN a PR adds eval in an HTML on… attribute, a javascript: URL or an .svg <script> THEN it fails encoded", () => {
  const page = (...lines) => caught(file("web/index.html", lines, { first: ["<!doctype html>"] }));
  const sample = {
    "a double-quoted handler": `<button onclick="${RUN}">Go</button>`,
    "a single-quoted handler": `<img src=x onerror='${RUN}'>`,
    "a handler after an apostrophe in prose": `<p>Don't</p><body onload="${RUN}">`,
    "a handler with a coded name": `<a onmouseover="&#101;val(s)">x</a>`,
    "a handler whose comment a coded line break ends": `<a onclick="//&#10;${RUN}">x</a>`,
    "a javascript: URL": `<a href="javascript:${RUN}">x</a>`,
    "a javascript: URL with a coded scheme and a tab": `<a href="java&#x09;script&colon;${RUN}">x</a>`,
    "a javascript: URL with percent escapes": `<a href='JavaScript:%65val(s)'>x</a>`,
    "a handler over two lines": `<div onclick="a();\n${RUN}">`,
  };
  for (const [form, line] of Object.entries(sample)) {
    const lines = line.split("\n");
    assert.deepEqual(page(...lines), [`web/index.html:${lines.length + 1} encoded eval`], form);
  }
  const loaded = `<button onclick="import(name)">Go</button>`;
  assert.deepEqual(page(loaded), ["web/index.html:2 encoded computed import"]);
  const svg = (...lines) => caught(file("art/logo.svg", lines, { first: ['<svg xmlns="http://www.w3.org/2000/svg">'] }));
  assert.deepEqual(svg("<script>", `  ${RUN}`, "</script>"), ["art/logo.svg:3 encoded eval"], "an .svg <script>");
  assert.deepEqual(svg("<svg:script><![CDATA[", `const t = "x"; ${RUN}`, "]]></svg:script>"), ["art/logo.svg:3 encoded eval"], "a prefixed tag");
  assert.deepEqual(svg(`<rect onload="${RUN}"/>`), ["art/logo.svg:2 encoded eval"], "an .svg handler");
  // Plain attributes, links and drawings still pass.
  const fine = ['<a href="https://example.com/a?b=1">x</a>', '<button onclick="go()" title="Run it">Go</button>', '<input value="javascript tips">'];
  assert.deepEqual(page(...fine), []);
  assert.deepEqual(svg('<path d="M0 0 L10 10" fill="#fff"/>'), []);
});

test("AC-6: WHEN a PR adds <!-- `, then a call that runs a string, then // ` to a .js or .html file THEN it fails encoded", () => {
  const hidden = ["<!-- `", RUN, "// `"];
  assert.deepEqual(js(...hidden), ["src/a.js:3 encoded eval"]);
  assert.deepEqual(caught(file("src/a.cjs", hidden)), ["src/a.cjs:2 encoded eval"]);
  const page = caught(file("web/a.html", ["<script>", ...hidden, "</script>"], { first: ["<p>x</p>"], at: 40 }));
  assert.deepEqual(page, ["web/a.html:43 encoded eval"]);
  // A line-start `-->` is a comment too.
  assert.deepEqual(js("  --> `", RUN, "// `"), ["src/a.js:3 encoded eval"]);
  const load = LOAD;
  assert.deepEqual(js("x = 1 <!-- `", load, "// `"), ["src/a.js:3 encoded computed import"]);
  // A `-->` after a block comment can't be placed in one pass, so it is a finding itself.
  const closeAfter = ["/* a *", "/ --> `"].join(""); // Joined at run time, so this file adds no such line itself.
  assert.deepEqual(js(closeAfter, "x()", "// `"), ["src/a.js:2 encoded HTML-like comment"]);
  // Ordinary code and markup with these marks still pass.
  assert.deepEqual(js('const open = "<!--";', "if (a --> 0) go()", "const close = '-->';"), []);
  assert.deepEqual(caught(file("web/a.html", ["<!-- a note -->", "<p>Hi</p>"], { first: ["<!doctype html>"] })), []);
});
