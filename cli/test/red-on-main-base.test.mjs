// #815: red-on-main.mjs bundles the base first, says plainly when a test belongs to Vitest, and runs main's own version of
// a changed test file. Same throw-away repos as red-on-main.test.mjs: main has one commit, the head's branch has another,
// and the script runs from that repo with its own TMPDIR. No npm, no install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";
import { isVitest, read } from "../../.agents/skills/pr-review/scripts/red-on-main-plan.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const NODE_TEST = `import { test } from "node:test";\nimport assert from "node:assert/strict";\n`;
const sh = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** A repo with `main` files on main and `head` files on a branch from it; the repo is left on main. */
function fixture({ main = {}, head = {} }) {
  const dir = tmp("onrails-red-");
  sh(dir, "init", "-q", "-b", "main");
  put(dir, { "package.json": "{\"type\":\"module\"}\n", ...main });
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "main");
  sh(dir, "switch", "-q", "-c", "feat/9-x");
  put(dir, head);
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "head");
  const sha = sh(dir, "rev-parse", "HEAD").trim();
  sh(dir, "switch", "-q", "main");
  return { dir, sha };
}

/** The script on the fixture's head, with a fresh TMPDIR (`scratch`) that must be empty again afterwards. */
function run(f) {
  const scratch = tmp("onrails-scratch-");
  const r = spawnSync(process.execPath, [SCRIPT, "--head", f.sha, "--base", "main"], { cwd: f.dir, encoding: "utf8", env: safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch }) });
  return { ...r, left: readdirSync(scratch) };
}

const row = (r, id) => r.stdout.split("\n").find((line) => line.startsWith(`| ${id} |`)) ?? `no row for ${id}:\n${r.stdout}${r.stderr}`;

// What main's `npm run bundle` does, in miniature: it writes cli/kit/version.txt from the tree it runs in.
const bundle = (version) => `import { mkdirSync, writeFileSync } from "node:fs";\nmkdirSync("cli/kit", { recursive: true });\nwriteFileSync("cli/kit/version.txt", ${JSON.stringify(version)});\n`;
const KIT_TEST = `${NODE_TEST}import { readFileSync } from "node:fs";
test("AC-9-1: the bundled kit is the new one", () => assert.equal(readFileSync("kit/version.txt", "utf8"), "kit of head"));
`;
const CLI = { "cli/package.json": "{\"type\":\"module\"}\n" };

test("AC-815-1: WHEN the base has a bundle script THEN it is bundled first, so a test that reads the bundled kit runs and says red (assertion), not cannot-run", () => {
  const f = fixture({ main: { ...CLI, "cli/scripts/bundle.mjs": bundle("kit of main") }, head: { "cli/test/kit.test.mjs": KIT_TEST } });
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-1"), /^\| AC-9-1 \| red \(assertion\) \| cli\/test\/kit\.test\.mjs \|$/);
  assert.match(r.stdout, /main was bundled first \(node cli\/scripts\/bundle\.mjs\)/);
  assert.equal(existsSync(join(f.dir, "cli", "kit")), false, "the bundle was made in the base's worktree, never in the repo");
  assert.deepEqual(r.left, [], "the bundled kit goes with the worktree");
});

test("AC-815-1: WHEN the bundle fails THEN the run goes on, a note says so, and a base with no bundle script is not bundled", () => {
  const broken = fixture({ main: { ...CLI, "cli/scripts/bundle.mjs": "process.stderr.write('no kit today\\n');\nprocess.exit(3);\n" }, head: { "cli/test/kit.test.mjs": KIT_TEST } });
  const r = run(broken);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-1"), /^\| AC-9-1 \| cannot-run \(/);
  assert.match(r.stdout, /bundling main failed \(exit 3\): no kit today/);
  const none = run(fixture({ main: CLI, head: { "cli/test/kit.test.mjs": KIT_TEST } }));
  assert.doesNotMatch(none.stdout, /bundl/);
});

const VITEST_TEST = `import { describe, expect, it } from "vitest";\ndescribe("notes", () => { it("AC-9-2: a pack test", () => expect(1).toBe(2)); });\n`;

test("AC-815-2: WHEN the head adds a Vitest test THEN its row says vitest: run with the pack's own runner, it is not cannot-run, and the script exits 0", () => {
  const head = {
    "stacks/pack/src/notes.test.ts": VITEST_TEST,
    "test/plain.test.mjs": `${NODE_TEST}test("AC-9-3: plain", () => assert.equal(1, 2));\n`,
  };
  const r = run(fixture({ head }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-2"), /^\| AC-9-2 \| not run \(vitest: run with the pack's own runner\) \| stacks\/pack\/src\/notes\.test\.ts \|$/);
  assert.match(row(r, "AC-9-3"), /\| red \(assertion\) \|/, "a Node test beside it still runs");
  assert.match(r.stdout, /1 red \(assertion\), 0 green on base, 0 cannot-run\./);
  assert.match(r.stdout, /1 not run \(vitest: run with the pack's own runner\)/);
  assert.doesNotMatch(r.stdout, /A cannot-run row/);
  assert.deepEqual(r.left, []);
});

test("AC-815-2: WHEN the head's only new AC tests are Vitest tests THEN it says so, and a quoted vitest in a Node test is not Vitest", () => {
  const only = run(fixture({ head: { "pack/a.test.ts": VITEST_TEST } }));
  assert.equal(only.status, 0, only.stdout + only.stderr);
  assert.match(row(only, "AC-9-2"), /not run \(vitest/);
  const quoted = run(fixture({ head: { "test/q.test.mjs": `${NODE_TEST}const doc = 'import { it } from "vitest"';\ntest("AC-9-4: only mentions it", () => assert.equal(doc.length, 0));\n` } }));
  assert.match(row(quoted, "AC-9-4"), /\| red \(assertion\) \|/);
});

// Main's dep.test.mjs holds a wrong value. The head fixes it in the same pull request (the fix lives in the test file),
// and its new test reads that file, as #806's AC-779-2 did with procs-store.test.mjs.
const DEP_MAIN = `${NODE_TEST}test("AC-1-2: dep", () => assert.equal(1, 2));\n`;
const DEP_HEAD = `${NODE_TEST}test("AC-1-2: dep", () => assert.equal(1, 1));\n`;
const RUNS_DEP = `${NODE_TEST}import { readFileSync } from "node:fs";
test("AC-9-5: the dep test holds the right value", () => assert.match(readFileSync("test/dep.test.mjs", "utf8"), /equal\\(1, 1\\)/));
`;

test("AC-815-3: WHEN a test file the head changes has no new AC THEN main's own version runs on main, so a fix carried by that file shows red, and the notes say which version ran", () => {
  const r = run(fixture({ main: { "test/dep.test.mjs": DEP_MAIN }, head: { "test/dep.test.mjs": DEP_HEAD, "test/runs-dep.test.mjs": RUNS_DEP } }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-5"), /^\| AC-9-5 \| red \(assertion\) \| test\/runs-dep\.test\.mjs \|$/);
  assert.match(r.stdout, /test\/dep\.test\.mjs: changed in the head; main's own version of it stays/);
  assert.match(r.stdout, /test\/runs-dep\.test\.mjs: a new file, so main has no version of it; the head's copy ran against main/);
});

test("AC-815-3: WHEN a new test file has no version on main THEN the head's copy runs against main, as before, and the notes say so", () => {
  const r = run(fixture({ main: { "test/dep.test.mjs": DEP_HEAD }, head: { "test/runs-dep.test.mjs": RUNS_DEP } }));
  assert.match(row(r, "AC-9-5"), /\| green on base \|/, "main's own dep test passes, so this one is a guard");
  assert.match(r.stdout, /test\/runs-dep\.test\.mjs: a new file, so main has no version of it/);
  assert.doesNotMatch(r.stdout, /changed in the head/);
});

test("AC-815-3: WHEN the new test sits in a file main already has THEN the head's copy runs and a green row says the file's own changes may carry the fix", () => {
  const main = { "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\n` };
  const head = { "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\ntest("AC-9-6: guard", () => assert.ok(true));\ntest("AC-9-7: wrong", () => assert.equal(1, 2));\n` };
  const r = run(fixture({ main, head }));
  assert.match(row(r, "AC-9-6"), /^\| AC-9-6 \| green on base \(the head's copy of a file main has: its own changes may carry the fix\) \| test\/old\.test\.mjs \|$/);
  assert.match(row(r, "AC-9-7"), /^\| AC-9-7 \| red \(assertion\) \|/);
  assert.match(r.stdout, /1 red \(assertion\), 1 green on base, 0 cannot-run\./);
  assert.match(r.stdout, /test\/old\.test\.mjs: main has this file, but the new test is only in the head's copy/);
});

// A fixture written as a template literal is normal in this repo's tests, and a line of it can start with the words of a
// Vitest import. The file is still a Node test: it imports node:test, and the import is inside a string, not in the code.
const templateFixture = (inside) => `${NODE_TEST}const fixture = \`\n${inside}\n\`;\ntest("AC-9-8: a real Node test that must be red", () => assert.equal(fixture.length, 0));\n`;

test("AC-815-2: WHEN a Node test holds a multi-line template with a Vitest import on its own line THEN it still runs and says red (assertion)", () => {
  const r = run(fixture({ head: { "test/fx.test.mjs": templateFixture("import { it } from \"vitest\";\nit(\"x\", () => {});") } }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-8"), /^\| AC-9-8 \| red \(assertion\) \| test\/fx\.test\.mjs \|$/);
  assert.doesNotMatch(r.stdout, /not run/);
});

test("AC-815-2: WHEN the template holds a closing } from \"vitest\" line, or the import sits in a comment, THEN it still runs and says red (assertion)", () => {
  const closing = run(fixture({ head: { "test/fx.test.mjs": templateFixture("import {\n  it,\n} from \"vitest\";") } }));
  assert.match(row(closing, "AC-9-8"), /\| red \(assertion\) \|/);
  const oneLine = run(fixture({ head: { "test/fx.test.mjs": templateFixture("} from \"vitest\";") } }));
  assert.match(row(oneLine, "AC-9-8"), /\| red \(assertion\) \|/);
  const commented = run(fixture({ head: { "test/fx.test.mjs": `${NODE_TEST}/*\nimport { it } from "vitest";\n*/\ntest("AC-9-8: a comment is no import", () => assert.equal(1, 2));\n` } }));
  assert.match(row(commented, "AC-9-8"), /\| red \(assertion\) \|/);
});

test("AC-815-2: WHEN a real Vitest file holds node:test text in a template, or imports over several lines, THEN it is still not run", () => {
  const lines = [
    "import {",
    "  describe,",
    "  expect,",
    "  it,",
    "} from \"vitest\";",
    "const sample = `",
    "import { test } from \"node:test\";",
    "`;",
    "describe(\"notes\", () => { it(\"AC-9-2: a pack test\", () => expect(sample).toBe(\"\")); });",
    "",
  ];
  const r = run(fixture({ head: { "pack/b.test.ts": lines.join("\n"), "pack/c.test.mjs": lines.join("\n") } }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-2"), /not run \(vitest/);
  assert.match(r.stdout, /2 not run \(vitest/);
});

test("AC-815-3: WHEN a new test imports a changed test file that stays as main has it THEN its green row says that helper ran as main has it", () => {
  const loose = `${NODE_TEST}export const sameValue = (a, b) => a == b;\ntest("AC-1-1: same", () => assert.ok(sameValue(1, 1)));\n`;
  const strict = loose.replace("a == b", "a === b");
  const imports = `${NODE_TEST}import { sameValue } from "./check.test.mjs";\ntest("AC-9-9: same value", () => assert.ok(sameValue(1, 1)));\n`;
  const r = run(fixture({ main: { "test/check.test.mjs": loose }, head: { "test/check.test.mjs": strict, "test/new.test.mjs": imports } }));
  assert.match(row(r, "AC-9-9"), /^\| AC-9-9 \| green on base \(it imports test\/check\.test\.mjs, which ran as main has it, not as the head changed it\) \| test\/new\.test\.mjs \|$/);
  assert.match(r.stdout, /test\/new\.test\.mjs: imports test\/check\.test\.mjs, a test file the head changed; main's own version of it ran/);
  const alone = run(fixture({ main: { "test/check.test.mjs": loose }, head: { "test/check.test.mjs": strict, "test/new.test.mjs": `${NODE_TEST}test("AC-9-9: same value", () => assert.ok(true));\n` } }));
  assert.match(row(alone, "AC-9-9"), /^\| AC-9-9 \| green on base \|/, "no import of the changed file, so no caveat");
});

// A regex literal is not read by the blanking, and one that holds an odd number of backticks, or a `/*`, flips what is read as
// code: the real node:test import after it looks like a string, and a fixture's Vitest import after that looks like code.
// A file is Vitest only when the raw text has no node:test at all, or the reading has no regex or division in it to be fooled by.
const FIXTURE = ["const fixture = `", "import { it } from \"vitest\";", "`;"];
const NODE_IMPORT = ["import { test } from \"node:test\";", "import assert from \"node:assert/strict\";"];
const FAILS = "test(\"AC-9-8: a real Node test that must be red\", () => assert.equal(fixture.length, 0));";
const flipped = (regex, imports, ...rest) => [regex, ...imports, FIXTURE[0], ...rest, ...FIXTURE.slice(1), FAILS, ""].join("\n");

test("AC-815-2: WHEN a regex with an odd number of backticks comes before the node:test import THEN the Node test still runs and says red (assertion)", () => {
  const text = flipped("const re = /`([^`]+)`/g;", NODE_IMPORT);
  const r = run(fixture({ head: { "test/odd.test.mjs": text } }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-8"), /^\| AC-9-8 \| red \(assertion\) \| test\/odd\.test\.mjs \|$/);
  assert.doesNotMatch(r.stdout, /not run/);
  assert.equal(isVitest(text), false);
});

test("AC-815-2: WHEN a /[/*]/ regex comes before the node:test import THEN the Node test still runs and says red (assertion)", () => {
  const text = flipped("const re = /[/*]/;", NODE_IMPORT, "/* x */");
  const r = run(fixture({ head: { "test/star.test.mjs": text } }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-8"), /^\| AC-9-8 \| red \(assertion\) \| test\/star\.test\.mjs \|$/);
  assert.doesNotMatch(r.stdout, /not run/);
  assert.equal(isVitest(text), false);
});

test("AC-815-2: WHEN the Node test uses require(\"node:test\") with a Vitest import in a fixture THEN it still runs and says red (assertion)", () => {
  const requires = ["const { test } = require(\"node:test\");", "const assert = require(\"node:assert/strict\");"];
  const behindRegex = flipped("const re = /`([^`]+)`/g;", requires);
  const head = { "test/req.test.cjs": flipped("", requires), "test/req-regex.test.cjs": behindRegex.replace("AC-9-8", "AC-9-10") };
  const r = run(fixture({ head }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-8"), /\| red \(assertion\) \| test\/req\.test\.cjs \|$/);
  assert.match(row(r, "AC-9-10"), /\| red \(assertion\) \| test\/req-regex\.test\.cjs \|$/);
  assert.doesNotMatch(r.stdout, /not run/);
  assert.equal(isVitest(behindRegex), false);
});

test("AC-815-2: WHEN a Vitest import is in the code and the file also uses require, import() or a regex THEN it fails safe: node:test anywhere in it means it runs", () => {
  const vitest = "import { it } from \"vitest\";\n";
  assert.equal(isVitest(`${vitest}const { test } = require("node:test");\n`), false);
  assert.equal(isVitest(`${vitest}const mod = await import('node:test');\n`), false);
  assert.equal(isVitest(`${vitest}const re = /x/;\nconst s = 'import { test } from "node:test"';\n`), false, "a regex means the reading may be wrong");
  assert.equal(isVitest(`${vitest}const s = 'import { test } from "node:test"';\n`), true, "a plain reading shows it is only a string");
});

test("AC-815-2: WHEN a real Vitest file has a regex but no node:test THEN it is still not run", () => {
  const text = `import { describe, expect, it } from "vitest";\ndescribe("notes", () => { it("AC-9-2: a pack test", () => expect("a/b").toMatch(/a\\/b/)); });\n`;
  assert.equal(isVitest(text), true);
  const r = run(fixture({ head: { "pack/re.test.ts": text } }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-2"), /^\| AC-9-2 \| not run \(vitest: run with the pack's own runner\) \| pack\/re\.test\.ts \|$/);
});

test("AC-815-2: WHEN a line is `import` and 40,000 spaces THEN it is classified in under 100 ms (no backtracking)", () => {
  const spaces = " ".repeat(40000);
  for (const text of [`import${spaces}`, `import${spaces}x`, `import x${spaces}\n`, `import {${spaces}\n} from "vitest";`, `}${spaces}x`]) {
    const start = performance.now();
    isVitest(text);
    assert.ok(performance.now() - start < 100, `took ${Math.round(performance.now() - start)} ms`);
  }
});

// #846: three edges of the reader and the helper caveat that no real file hits. IDs follow the issue's item numbers.
test("AC-846-2: WHEN a file holds 30,000 strings THEN read() takes time linear in its size (under 1 s), and still keeps a module name after import", () => {
  const many = `${"x = 'a';\n".repeat(30000)}import y from "vitest";\n`;
  const start = performance.now();
  const { src } = read(many);
  const took = performance.now() - start;
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
  assert.match(src, /import y from "vitest"/);
  assert.equal(isVitest(many), true);
  assert.match(read(`import   \n  "node:test"`).src, /"node:test"/, "whitespace between the keyword and the string still keeps it");
});

test("AC-846-3: WHEN `${` is nested 4,000 deep THEN reading does not throw, and the file is run, not skipped as Vitest", () => {
  const deep = (n) => `import { it } from "vitest";\nconst x = ${"`${".repeat(n)}1${"}`".repeat(n)};\n`;
  assert.doesNotThrow(() => isVitest(deep(4000)));
  assert.equal(isVitest(deep(4000)), false, "past the depth cap the reading cannot be trusted, so the file runs");
  assert.equal(isVitest(deep(100)), true, "a normal nesting is still read");
  assert.doesNotThrow(() => isVitest(deep(1001)));
  assert.equal(isVitest(deep(1000)), true, "1,000 levels are still read");
  assert.equal(isVitest(deep(1001)), false, "one level past the cap runs the file");
});

test("AC-846-4:WHEN a new test requires the changed helper without its extension, or imports it with a query, THEN its green row still says the helper ran as main has it", () => {
  const cjs = (body) => `const { test } = require("node:test");\nconst assert = require("node:assert/strict");\n${body}\n`;
  const esm = (body) => `${NODE_TEST}${body}\n`;
  const caveat = (helper, user) => new RegExp(`^\\| AC-9-9 \\| green on base \\(it imports ${helper.replace(/\./g, "\\.")}, which ran as main has it, not as the head changed it\\) \\| ${user.replace(/\./g, "\\.")} \\|$`);
  // An extensionless require() finds a .js file, and a package.json beside the tests makes it CommonJS.
  const cjsHelper = cjs('exports.same = (a, b) => a == b;\ntest("AC-1-1: same", () => assert.ok(exports.same(1, 1)));');
  const cjsFixed = cjsHelper.replace("a == b", "a === b");
  const bare = cjs('const { same } = require("./check.test");\ntest("AC-9-9: same value", () => assert.ok(same(1, 1)));');
  const a = run(fixture({ main: { "test/package.json": "{\"type\":\"commonjs\"}\n", "test/check.test.js": cjsHelper }, head: { "test/check.test.js": cjsFixed, "test/new.test.js": bare } }));
  assert.match(row(a, "AC-9-9"), caveat("test/check.test.js", "test/new.test.js"), a.stdout);
  assert.match(a.stdout, /test\/new\.test\.js: imports test\/check\.test\.js, a test file the head changed/);
  // import() takes a query: the file is the same one.
  const esmHelper = esm('export const same = (a, b) => a == b;\ntest("AC-1-1: same", () => assert.ok(same(1, 1)));');
  const queried = esm('import { same } from "./check.test.mjs?x#y";\ntest("AC-9-9: same value", () => assert.ok(same(1, 1)));');
  const b = run(fixture({ main: { "test/check.test.mjs": esmHelper }, head: { "test/check.test.mjs": esmHelper.replace("a == b", "a === b"), "test/new.test.mjs": queried } }));
  assert.match(row(b, "AC-9-9"), caveat("test/check.test.mjs", "test/new.test.mjs"), b.stdout);
  // A file name that holds # or ? is matched as written too (main did), so the note is still printed for it.
  for (const name of ["a#b.test.mjs", "a?b.test.mjs"]) {
    const odd = run(fixture({ main: { [`test/${name}`]: esmHelper }, head: { [`test/${name}`]: esmHelper.replace("a == b", "a === b"), "test/new.test.mjs": queried.replace("./check.test.mjs?x#y", `./${name}`) } }));
    assert.match(odd.stdout, new RegExp(`test/new\\.test\\.mjs: imports test/${name.replace(/[.?]/g, "\\$&")}, a test file the head changed`), name + odd.stdout);
  }
});

// #1677: AC-815-2's bound is 100 ms for 40,000 bytes, so a 1 MiB file gets the same rate: 2,621 ms.
test("AC-1677-14: WHEN a 1 MiB file is one hostile repeat THEN the Go shape scan ends inside the bound AC-815-2 uses for its size", async () => {
  const { facts, scan } = await import("../../.agents/skills/pr-review/scripts/red-on-main-go-shape.mjs");
  const MIB = 1024 * 1024;
  const fill = (head, unit, tail = "") => (head + unit.repeat(Math.ceil(MIB / unit.length))).slice(0, MIB - tail.length) + tail;
  const fn = "package p\nimport t2 \"testing\"\nfunc TestA(t *t2.T) {\n";
  const cases = {
    "unclosed quote": fill('"', "ab\\"), "unclosed rune": fill("'", "a\\b"), "unclosed raw string": fill("`", "x"),
    "unclosed comment": fill("/*", "/* "), "nested braces": fill(fn, "{"), "nested parentheses": fill(fn, "("),
    "40,000 spaces before a name": fill(fn, `t.Run(${" ".repeat(40000)}"AC-1-1 a b", nil)\n`), "one Run word": fill(fn, "Run"),
    "Run tokens": fill(fn, "Run "), "t.Run calls": fill(fn, 't.Run("AC-1-1", func(t *t2.T) {'), "ID digits": fill("// AC-", "1"),
    "ID prefixes": fill("// ", "AC-1-"), "underscore IDs": fill("// ", "AC_1_"), "test name word": fill("func TestAC_", "1"),
    "labels": fill(fn, "a:"), "newlines and labels": fill(fn, "\na:"), "imports": fill("", "import ("), "build comment": fill("//", " "),
    "escaped name": fill(fn, 't.Run("AC-1-2 \\\\ \\t', '", nil)\n}\n'), "loops": fill(fn, "for {"), "closures": fill(fn, "go func() {"),
    "func types": fill(fn, "var f func()\n"), "Main calls": fill(fn, "t2.Main"),
  };
  for (const [label, text] of Object.entries(cases)) {
    const start = performance.now();
    scan(text, `x_${"linux_".repeat(10)}test.go`, { harness: false, unread: false, tops: new Map() });
    facts(text);
    const took = performance.now() - start;
    assert.ok(took < 2621, `${label}: took ${Math.round(took)} ms`);
  }
});

// #1687's review: the receiver, rebinding, Go-spelling and helper-argument rules read the same bytes, so each gets a case.
test("AC-1677-14: WHEN a 1 MiB file repeats what the receiver, rebinding and Go-spelling rules read THEN the scan ends inside the same bound", async () => {
  const { facts, scan } = await import("../../.agents/skills/pr-review/scripts/red-on-main-go-shape.mjs");
  const MIB = 1024 * 1024;
  const fill = (head, unit, tail = "") => (head + unit.repeat(Math.ceil(MIB / unit.length))).slice(0, MIB - tail.length) + tail;
  const fn = "package p\nimport t2 \"testing\"\nfunc TestA(t *t2.T) {\n";
  const invisible = Buffer.from("e2808bc2ade3808020", "hex").toString("latin1"); // U+200B, U+00AD, U+3000 and a space, as UTF-8
  const cases = {
    "assignment lists": fill(fn, "a, ", "t = nil\n}\n"), "assignments": fill(fn, "t = "), "short declarations": fill(fn, "t := "),
    "var groups": fill(fn, "var ( t "), "var lists": fill(fn, "var t, "), "field receivers": fill(fn, "x.t.Run("),
    "callback params": fill(fn, 't.Run("a", func(u *t2.T) {'), "helper arguments": fill(fn, 'run(t, "AC-1-1", f)\n'),
    "rewritten names": fill(fn, `t.Run("AC-1-5 ${invisible.repeat(5000)}/x", nil)\n`), "slash names": fill(fn, 't.Run("AC-1-6/x", nil)\n'),
  };
  for (const [label, text] of Object.entries(cases)) {
    const start = performance.now();
    scan(text, "x_test.go", { harness: false, unread: false, tops: new Map() });
    facts(text);
    const took = performance.now() - start;
    assert.ok(took < 2621, `${label}: took ${Math.round(took)} ms`);
  }
});
