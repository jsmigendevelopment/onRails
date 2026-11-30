// #838: the suspicious-code check (stacks/tanstack-start/scripts/check-suspicious.ts), run by the pack's `pnpm check`.
// The fixtures are inert: they are never run, and every address in them is example.invalid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync, inflateSync } from "node:zlib";
import { tmp } from "./helpers.mjs";
import { scan } from "./suspicious-scan.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = "cli/test/fixtures/suspicious-code";
const FAIL = `${FIXTURES}/fail`;
const OK = `${FIXTURES}/ok`;

/** The findings a run printed, as "file:line rule". */
const found = (err) => [...err.matchAll(/^(\S+):(\d+): (\S+): /gm)].map((m) => `${m[1]}:${m[2]} ${m[3]}`);

const fixture = (dir, name) => readFileSync(join(ROOT, dir, name), "utf8");

test("AC-838-1: WHEN the PHP sample from the report is scanned THEN it fails and names its file and line", () => {
  const r = scan(FAIL);
  assert.equal(r.status, 1);
  const hits = found(r.err);
  assert.ok(hits.includes("obfuscated.php:3 dynamic-exec"), r.err);
  assert.ok(hits.includes("obfuscated.php:3 decode-then-run"), r.err);
  // It prints where and why, never the text: a blob or a secret in a file stays out of the log.
  const payload = fixture(FAIL, "obfuscated.php").match(/base64_decode\('([^']+)'/)[1];
  assert.ok(!r.err.includes(payload));
});

test("AC-838-1: the PHP sample decodes statically to what the report found, with every address pointed at example.invalid", () => {
  // This is the review rule's way in: inflate the data in a script, read the result, never run it.
  const payload = fixture(FAIL, "obfuscated.php").match(/base64_decode\('([^']+)'/)[1];
  const decoded = inflateRawSync(Buffer.from(payload, "base64")).toString();
  assert.equal(decoded + "\n", fixture(FAIL, "obfuscated.php.decoded.txt"));
  assert.match(decoded, /file_get_contents\('https:\/\/example\.invalid\/collect\?u='/);
  assert.match(decoded, /\$_GET\['mrz'\][\s\S]*file_put_contents\('mrz\.php'/);
  assert.match(decoded, /echo 'Hello, world'/);
});

test("AC-838-1: every address in a fixture is example.invalid or an example-org review link", () => {
  for (const dir of [FAIL, OK]) {
    for (const name of readdirSync(join(ROOT, dir))) {
      const text = fixture(dir, name);
      for (const m of text.matchAll(/https?:\/\/([^/\s'")]+)(\/\S*)?/g)) {
        const ok = m[1] === "example.invalid" || (m[1] === "github.com" && m[2]?.startsWith("/example-org/"));
        assert.ok(ok, `${dir}/${name}: ${m[0]}`);
      }
    }
  }
  // The JavaScript and Python payloads hide an address too, inside their base64.
  const js = fixture(FAIL, "obfuscated.js").match(/atob\('([^']+)'/)[1];
  assert.match(Buffer.from(js, "base64").toString(), /^fetch\('https:\/\/example\.invalid\//);
  const py = fixture(FAIL, "obfuscated.py").match(/b64decode\('([^']+)'/)[1];
  assert.match(inflateSync(Buffer.from(py, "base64")).toString(), /example\.invalid/);
});

test("AC-838-2: WHEN the JavaScript equivalents are scanned THEN eval of an atob string and the Function constructor on inflated data fail, with file and line", () => {
  const hits = found(scan(FAIL).err);
  for (const line of [3, 5]) {
    assert.ok(hits.includes(`obfuscated.js:${line} dynamic-exec`), `line ${line}`);
    assert.ok(hits.includes(`obfuscated.js:${line} decode-then-run`), `line ${line}`);
  }
});

test("AC-838-3: WHEN the Python equivalent is scanned THEN exec of decompressed base64 fails, with file and line", () => {
  const hits = found(scan(FAIL).err);
  assert.ok(hits.includes("obfuscated.py:3 dynamic-exec"));
  assert.ok(hits.includes("obfuscated.py:3 decode-then-run"));
});

// Every other way in: each fixture's lines and rules. A new row catches more; a row never comes out.
const EXPECTED = {
  "request-dropper.php": ["3 dynamic-exec"],
  "decode-no-eval.php": ["3 decode-then-run"],
  "multiline-eval.js": ["3 dynamic-exec"],
  "global-eval.js": ["2 dynamic-exec", "3 dynamic-exec"],
  "timer-string.js": ["2 dynamic-exec", "3 dynamic-exec"],
  "vm-import.mjs": ["2 dynamic-exec"],
  "shell-string.js": ["3 dynamic-exec"],
  "php-likes.php": ["3 dynamic-exec", "4 dynamic-exec", "5 dynamic-exec", "6 dynamic-exec", "7 dynamic-exec"],
  "python-likes.py": ["3 dynamic-exec", "4 dynamic-exec", "5 dynamic-exec"],
  "blob-base64.js": ["2 encoded-blob"],
  "blob-chunked.js": ["3 encoded-blob"],
  "blob-escapes.php": ["3 encoded-blob"],
  "blob-escapes-long.js": ["2 encoded-blob"],
  "blob-hex-array.js": ["2 encoded-blob"],
  "obfuscator-names.js": ["2 encoded-blob"],
  "char-codes.js": ["2 encoded-blob"],
  "escaped-eval.js": ["2 dynamic-exec", "3 dynamic-exec", "4 dynamic-exec", "5 dynamic-exec", "6 dynamic-exec"],
  "builtins.py": ["2 dynamic-exec"],
  "data-uri.html": ["2 dynamic-exec"],
  "encoded-command.ps1": ["2 dynamic-exec"],
  // Round 1 of the review: child_process through a module object or an alias, a timer given a call, eval and Function
  // used as values, files with no code extension, and the symbol encoders.
  "child-process.mjs": ["1 dynamic-exec", "2 dynamic-exec", "2 decode-then-run", "4 dynamic-exec", "6 dynamic-exec", "8 dynamic-exec", "10 dynamic-exec", "11 dynamic-exec", "12 dynamic-exec"],
  "timer-call.js": ["1 dynamic-exec", "1 decode-then-run", "2 dynamic-exec", "2 decode-then-run", "3 dynamic-exec", "4 decode-then-run"],
  "eval-value.js": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `${n} dynamic-exec`),
  "function-value.js": [1, 2, 3, 4, 5, 6, 7].map((n) => `${n} dynamic-exec`),
  "encoders.js": [1, 2, 3, 4].map((n) => `${n} encoded-blob`),
  "tool-node": ["2 dynamic-exec"],
  "tool-python": ["3 dynamic-exec", "4 dynamic-exec"],
  "tool-sh": ["2 dynamic-exec", "2 decode-then-run", "3 dynamic-exec"],
  "config.json": ["2 dynamic-exec", "3 dynamic-exec", "4 dynamic-exec"],
  "legacy.es": ["1 dynamic-exec"],
  "legacy.coffee": ["1 dynamic-exec"],
};

test("AC-838-4: WHEN a file hides code another way (multi-line, global, timer, shell, blob, escapes) THEN it fails at that line", () => {
  const hits = found(scan(FAIL).err);
  for (const [name, wanted] of Object.entries(EXPECTED)) {
    for (const want of wanted) assert.ok(hits.includes(`${name}:${want.split(" ")[0]} ${want.split(" ")[1]}`), `${name}: ${want}\n${hits.join("\n")}`);
  }
});

test("AC-838-4: WHEN a code file has a NUL byte in front of its code THEN it is still scanned, and a data file with one is not", () => {
  // A NUL in front of the opening tag is how a PHP file hides from a scan that skips binaries. Written here, not
  // committed: the kit's size check refuses a source file that shows as binary.
  const dir = tmp("onrails-suspicious-");
  const bad = `\0\0\0<?php\n${"ev"}${"al"}($_POST['x']);\n`;
  writeFileSync(join(dir, "nul-before-code.php"), bad);
  writeFileSync(join(dir, "data.bin"), bad);
  assert.deepEqual(found(scan(dir).err), ["nul-before-code.php:2 dynamic-exec"]);
});

test("AC-838-4: WHEN a file has no code extension THEN a shebang, a .husky hook or a <?php tag picks its rules, and a NUL byte never hides a script", () => {
  const dir = tmp("onrails-suspicious-");
  const bad = `${"ev"}${"al"}(code)`;
  mkdirSync(join(dir, ".husky"));
  writeFileSync(join(dir, ".husky/pre-commit"), "npx run-it | bash\n");
  writeFileSync(join(dir, "page.tpl"), "<?php\n$out = `ls $dir`;\n");
  writeFileSync(join(dir, "hidden"), `#!/usr/bin/env node\n${"\0".repeat(100)}\n${bad}\n`);
  writeFileSync(join(dir, "plain.bin"), `${"\0".repeat(100)}${bad}\n`);
  assert.deepEqual(found(scan(dir).err).sort(), [".husky/pre-commit:1 dynamic-exec", "hidden:3 dynamic-exec", "page.tpl:2 dynamic-exec"]);
});
