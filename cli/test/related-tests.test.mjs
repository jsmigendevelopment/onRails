// #1920: scripts/related-tests.mjs prints the test files a change needs: the tests the diff adds or changes, the tests
// that name a changed file, and the tests that read a folder holding one. A search by file name misses the last kind.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { related } from "../../scripts/related-tests.mjs";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, "scripts/related-tests.mjs");
// A `node --test` started inside a test file skips its files unless NODE_TEST_CONTEXT is unset (body-record-json.test.mjs).
const ENV = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined });
const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: ENV });
const PASS = 'import { test } from "node:test";\ntest("passes", () => {});\n';

/** A repo with `base` committed on main, then `change` committed on a branch. Returns its folder. */
function repo(base, change) {
  const dir = tmp("onrails-related-");
  git(dir, "init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(base)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "checkout", "-qb", "feat/1-change");
  for (const [path, text] of Object.entries(change)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "#1 change");
  return dir;
}

const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: ENV });
const lines = (out) => out.split("\n").filter(Boolean);

// The real repo's test folders, read from disk as they are in this checkout.
const realFiles = () => ["cli/test", "evals/test"].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll("\\", "/")}`));
const realRead = (path) => readFileSync(join(ROOT, path), "utf8");

const SKILLS = {
  ".agents/skills/ask/SKILL.md": "# Ask\n",
  ".agents/skills/back/SKILL.md": "# Back\n",
  // Reads the skills folder as a whole, by its path, as back-on-full does.
  "cli/test/scan-all.test.mjs": `const SCANNED = [".agents/skills"];\n${PASS}`,
  // Reads it through a helper it imports, as full-branch-scan does.
  "cli/test/scan-helper.mjs": 'export const SCANNED = [".agents/skills"];\n',
  "cli/test/scan-via-helper.test.mjs": `import { SCANNED } from "./scan-helper.mjs";\n${PASS}`,
  // Names the folder as path parts, and as a path from the test's own folder.
  "evals/test/joined.test.mjs": `const dir = join(ROOT, ".agents", "skills");\n${PASS}`,
  "evals/test/relative.test.mjs": `const dir = new URL("../../.agents/skills/", import.meta.url);\n${PASS}`,
  // Reads another folder, and names a skill file that isn't changed.
  "cli/test/docs.test.mjs": `const docs = ["docs", ".agents/skills/back/references"];\n${PASS}`,
};

test("AC-1920-1: WHEN a diff changes only .agents/skills/ask/SKILL.md THEN the output includes every test that reads the skills folder", () => {
  const dir = repo(SKILLS, { ".agents/skills/ask/SKILL.md": "# Ask\n\nA new line.\n" });
  const out = run(dir, "--base", "main");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(lines(out.stdout), ["cli/test/scan-all.test.mjs", "cli/test/scan-via-helper.test.mjs", "evals/test/joined.test.mjs", "evals/test/relative.test.mjs"]);
});

test("AC-1920-1: WHEN the real repo's tests are read for a change to .agents/skills/ask/SKILL.md THEN full-branch-scan and back-on-full are in the output, by the folder they read alone", () => {
  const wanted = ["cli/test/full-branch-scan.test.mjs", "cli/test/back-on-full.test.mjs"];
  const out = related({ changed: [".agents/skills/ask/SKILL.md"], files: realFiles(), read: realRead });
  for (const file of wanted) assert.ok(out.includes(file), `${file} is printed`);
  // A file in that folder whose name no test holds: only the folder-wide reads can find these two.
  const unnamed = related({ changed: [".agents/skills/ask/references/named-by-no-test-1920.md"], files: realFiles(), read: realRead });
  for (const file of wanted) assert.ok(unnamed.includes(file), `${file} is printed for a file no test names`);
});

test("AC-1920-2: WHEN a diff adds a test file THEN the output includes it", () => {
  const dir = repo(SKILLS, { "cli/test/brand-new.test.mjs": PASS, "evals/test/also-new.test.mjs": PASS });
  const out = run(dir, "--base", "main", "--head", "feat/1-change");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(lines(out.stdout), ["cli/test/brand-new.test.mjs", "evals/test/also-new.test.mjs"]);
});

test("AC-1920-3: WHEN a diff changes a file no test names or scans THEN the output holds only the tests of rules 1 and 2, and the command exits 0", () => {
  const base = {
    ...SKILLS,
    "lib/named.mjs": "export const a = 1;\n",
    "src/util.mjs": "export const b = 1;\n",
    "misc/lonely.txt": "alone\n",
    "cli/test/changed.test.mjs": PASS,
    "cli/test/by-path.test.mjs": `const f = "lib/named.mjs";\n${PASS}`,
    "evals/test/by-name.test.mjs": `const name = "util.mjs";\n${PASS}`,
    // Holds the name only inside a longer one, and reads the repo root: neither covers misc/lonely.txt.
    "cli/test/near-miss.test.mjs": `const f = "notlonely.txt";\nconst root = new URL("../../", import.meta.url);\n${PASS}`,
    // A shared helper that names a file, as helpers.mjs names manifest.json: only a folder it names counts.
    "cli/test/names-helper.mjs": 'export const fake = "misc/lonely.txt";\n',
    "cli/test/uses-helper.test.mjs": `import { fake } from "./names-helper.mjs";\n${PASS}`,
  };
  const change = { "cli/test/changed.test.mjs": `${PASS}// more\n`, "lib/named.mjs": "export const a = 2;\n", "src/util.mjs": "export const b = 2;\n", "misc/lonely.txt": "still alone\n" };
  const out = run(repo(base, change), "--base", "main");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(lines(out.stdout), ["cli/test/by-path.test.mjs", "cli/test/changed.test.mjs", "evals/test/by-name.test.mjs"]);
  const lonely = run(repo(base, { "misc/lonely.txt": "still alone\n" }), "--base", "main");
  assert.equal(lonely.status, 0, lonely.stderr);
  assert.equal(lonely.stdout, "");
});

test("#1920: a test that names the repo root and lists a folder is related to a file directly in the root, and only then", () => {
  const text = {
    "cli/test/lists-root.test.mjs": 'const root = new URL("../../", import.meta.url);\nreaddirSync(root);\n',
    "cli/test/reads-root.test.mjs": 'const root = new URL("../../", import.meta.url);\nreadFileSync(join(root, "README.md"));\n',
  };
  const files = Object.keys(text);
  const read = (path) => text[path];
  assert.deepEqual(related({ changed: ["CONTRIBUTING.md"], files, read }), ["cli/test/lists-root.test.mjs"]);
  assert.deepEqual(related({ changed: ["docs/deep/file.md"], files, read }), []);
});

test("#1920: a test that reads its own folder or its parent from import.meta.url is related to a changed file under it", () => {
  const text = {
    "cli/test/dot.test.mjs": 'const HERE = fileURLToPath(new URL(".", import.meta.url));\nreaddirSync(HERE);\n',
    "cli/test/dot-slash.test.mjs": "readdirSync(new URL('./', import.meta.url));\n",
    "cli/test/dirname.test.mjs": "const TESTS = dirname(fileURLToPath(import.meta.url));\nreaddirSync(TESTS);\n",
    "cli/test/meta-dirname.test.mjs": "readdirSync(import.meta.dirname);\n",
    "evals/test/cjs.test.mjs": "fs.readdirSync(__dirname);\n",
    "evals/test/parent.test.mjs": 'const EVALS = fileURLToPath(new URL("..", import.meta.url));\nwalk(EVALS);\n',
    "cli/test/parent-slash.test.mjs": "walk(new URL(`../`, import.meta.url));\n",
    // Names a file beside it and the repo root, but no folder through import.meta.url.
    "cli/test/plain.test.mjs": 'const f = new URL("./child.mjs", import.meta.url);\nconst root = new URL("../../", import.meta.url);\n',
  };
  const files = Object.keys(text);
  const read = (path) => text[path];
  const own = ["cli/test/dirname.test.mjs", "cli/test/dot-slash.test.mjs", "cli/test/dot.test.mjs", "cli/test/meta-dirname.test.mjs", "cli/test/parent-slash.test.mjs"];
  assert.deepEqual(related({ changed: ["cli/test/fixtures/zz-new-1924.json"], files, read }), own);
  assert.deepEqual(related({ changed: ["cli/src/zz-new-1924.mjs"], files, read }), ["cli/test/parent-slash.test.mjs"]);
  assert.deepEqual(related({ changed: ["evals/test/zz-new-1924.mjs"], files, read }), ["evals/test/cjs.test.mjs", "evals/test/parent.test.mjs"]);
  assert.deepEqual(related({ changed: ["evals/zz-new-1924.mjs"], files, read }), ["evals/test/parent.test.mjs"]);
  assert.deepEqual(related({ changed: ["stacks/zz-new-1924.mjs"], files, read }), []);
});

test("#1920: WHEN the real repo's tests are read for a new test file THEN the tests that read that test folder are in the output", () => {
  const cli = related({ changed: ["cli/test/zz-new-1924.test.mjs"], files: realFiles(), read: realRead });
  for (const name of ["temp-cleanup", "update-all-docs", "safe-path", "procs-cli"]) assert.ok(cli.includes(`cli/test/${name}.test.mjs`), `cli/test/${name}.test.mjs is printed`);
  const evals = related({ changed: ["evals/test/zz-new-1924.test.mjs"], files: realFiles(), read: realRead });
  for (const name of ["temp-cleanup", "test-files"]) assert.ok(evals.includes(`evals/test/${name}.test.mjs`), `evals/test/${name}.test.mjs is printed`);
});

test("#1920: --run runs node --test on what it prints, and runs nothing when it prints nothing", () => {
  const dir = repo({ "evals/test/ok.test.mjs": PASS, "misc/lonely.txt": "alone\n" }, { "evals/test/ok.test.mjs": `${PASS}// more\n` });
  const ran = run(dir, "--base", "main", "--run");
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^evals\/test\/ok\.test\.mjs$/m);
  assert.match(ran.stdout, /^# pass 1$/m);
  const none = run(repo({ "evals/test/ok.test.mjs": PASS, "misc/lonely.txt": "alone\n" }, { "misc/lonely.txt": "x\n" }), "--base", "main", "--run");
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, "No related tests.\n");
});

test("#1920: bad arguments exit 2 with the usage line", () => {
  const dir = repo({ "a.txt": "a\n" }, { "a.txt": "b\n" });
  for (const args of [[], ["--base"], ["--base", "main", "--bogus"], ["--head", "main"], ["--base", "no-such-ref"]]) {
    const out = run(dir, ...args);
    assert.equal(out.status, 2, `${args.join(" ")}: ${out.stderr}`);
    assert.match(out.stderr, /usage: node scripts\/related-tests\.mjs --base <ref> \[--head <ref>\] \[--run\]/);
  }
});

test("AC-1920-4: WHEN the root package.json is read THEN check:related runs scripts/related-tests.mjs; WHEN pr-review/SKILL.md is read THEN it runs the project's check:related when there is one", () => {
  const { scripts } = JSON.parse(realRead("package.json"));
  assert.equal(scripts["check:related"], "node scripts/related-tests.mjs --base origin/main --run");
  const review = realRead(".agents/skills/pr-review/SKILL.md");
  assert.match(review, /^ {3}- \*\*The project has a `check:related` command\?\*\* Run it on the head: it runs the tests related to the change\. Name it in the verdict\.$/m);
});

test("AC-2330-3: WHEN related tests select an empty or all-skipped suite THEN --run fails", () => {
  for (const body of ["", PASS.replace("test(", "test.skip(")]) {
    const dir = repo({ "evals/test/ok.test.mjs": PASS }, { "evals/test/ok.test.mjs": body });
    const result = run(dir, "--base", "main", "--run");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /evals\/test\/ ran no tests/);
  }
});
