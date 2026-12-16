// #1630: wrapped blobs past #1626's join rules, and the hash lists that must stay apart. Each sample is patch text
// passed only to guarded(); nothing here runs it. Payloads are built at run time, so this file adds no encoded run.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { guarded } from "../../.agents/skills/coordinate/scripts/exfil-guarded.mjs";

const ROOT = new URL("../../", import.meta.url);
/** A patch that adds `lines` after `first` context lines. */
function file(path, lines, first = ["x()"]) {
  const all = [...first.map((l) => ` ${l}`), ...lines.map((l) => `+${l}`)];
  return { filename: path, status: "modified", patch: `@@ -1,${first.length} +1,${all.length} @@\n${all.join("\n")}` };
}
const caught = (...files) => guarded(files).map((f) => `${f.file}:${f.line} ${f.family} ${f.thing}`);
const bytes = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 53 + 7) % 256)).toString("base64");
const pieces = bytes(600).match(/.{1,76}/g);

test("AC-5: WHEN an 800-character base64 blob is wrapped at 76 with block comments, quoted keys or one-line unquoted keys THEN it fails encoded", () => {
  assert.equal(pieces.join("").length, 800);
  const last = pieces.length - 1;
  const wrapped = {
    "a block comment at each line's end": [pieces.map((p, i) => `${i ? "  " : "const p = "}"${p}"${i < last ? " + /* part */" : ";"}`), 2],
    "a block comment between pieces": [pieces.map((p, i) => `${i ? "  /* x */ + " : "const p = "}"${p}"${i < last ? "" : ";"}`), 2],
    "quoted-key object values": [["const p = {", ...pieces.map((p, i) => `  "k${i}": "${p}",`), "};"], 3],
    "single-quoted keys": [["p = {", ...pieces.map((p, i) => `    'k${i}': '${p}',`), "}"], 3],
    "one-line unquoted keys": [[`const p = {${pieces.map((p, i) => `k${i}: "${p}"`).join(", ")}};`], 2],
  };
  for (const [form, [lines, line]] of Object.entries(wrapped)) {
    assert.deepEqual(caught(file("src/a.ts", lines)), [`src/a.ts:${line} encoded base64 run`], form);
  }
  assert.deepEqual(caught(file("data/a.json", ["{", ...pieces.map((p, i) => `  "k${i}": "${p}"${i < last ? "," : ""}`), "}"], [])), ["data/a.json:2 encoded base64 run"], "a JSON file");
  assert.deepEqual(caught(file("tool/a.py", ["p = {", ...pieces.map((p, i) => `    "k${i}": "${p}",`), "}"])), ["tool/a.py:3 encoded base64 run"], "a .py file");
});

test("AC-5: the kit manifest's hash lines and a lockfile's integrity lines still pass", () => {
  const manifest = readFileSync(new URL("plugin/cli/kit/manifest.json", ROOT), "utf8").split("\n");
  const hashes = manifest.filter((line) => /^\s*"[^"]+": "[0-9a-f]{64}",?$/.test(line));
  assert.ok(hashes.length >= 200, `the manifest has ${hashes.length} hash lines`);
  assert.deepEqual(caught(file("plugin/cli/kit/manifest.json", hashes.slice(0, 200), ["{", '  "core": {'])), [], "the kit manifest's own lines");
  const pnpm = readFileSync(new URL("stacks/astro/pnpm-lock.yaml", ROOT), "utf8").split("\n");
  const block = pnpm.slice(pnpm.indexOf("packages:"), pnpm.indexOf("packages:") + 400);
  assert.ok(block.filter((line) => /integrity: sha512-/.test(line)).length >= 40, "a real lockfile block");
  assert.deepEqual(caught(file("stacks/astro/pnpm-lock.yaml", block, ["lockfileVersion: '9.0'"])), [], "pnpm-lock.yaml's own lines");
  // package-lock.json shapes, from the same real hashes: consecutive and spread out.
  const sums = block.map((line) => /integrity: (sha512-[A-Za-z0-9+/]+=*)/.exec(line)?.[1]).filter(Boolean);
  const consecutive = sums.slice(0, 20).map((sum) => `      "integrity": "${sum}",`);
  assert.deepEqual(caught(file("package-lock.json", consecutive, ["{"])), [], "consecutive integrity lines");
  const spread = sums.slice(0, 20).flatMap((sum, i) => [`    "node_modules/p${i}": {`, `      "version": "1.0.${i}",`, `      "resolved": "https://registry.npmjs.org/p${i}/-/p${i}-1.0.${i}.tgz",`, `      "integrity": "${sum}",`, '      "license": "MIT"', "    },"]);
  assert.deepEqual(caught(file("package-lock.json", spread, ["{"])), [], "a package-lock.json block");
  // A hash map keyed by file, as for subresource integrity, stays apart too.
  const sri = Array.from({ length: 8 }, (_, i) => `  "f${i}.js": "sha384-${bytes(48 + i).slice(0, 64)}",`);
  assert.deepEqual(caught(file("sri.json", sri, ["{"])), [], "sha384 values under file keys");
});
