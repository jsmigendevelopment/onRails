// Tests for the bug issue a failing audit prints (#2265). Each runs the real script on a temp repo with real commits and
// saved error text; nothing is posted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/audit.mjs", import.meta.url));
const STATE = "# State\n\n## Loop\n\n- **Phase:** building\n";
const FILE = "cli/test/sum.test.mjs";
const env = () => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" });
// The characters the issue says show escaped: control, format, direction and invisible ones.
const RAW_HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;

/** A repo whose commits are named by `steps` (each touches FILE unless it starts "other"), and a runner (--test FILE
 * unless the args give one). Shas oldest first. */
function setup(steps) {
  const dir = tmp("onrails-audit-issue-");
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", env: env() }).stdout.trim();
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "cli/test"), { recursive: true });
  const shas = [];
  for (const step of steps) {
    writeFileSync(join(dir, step.startsWith("other") ? "other.txt" : FILE), `${step}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", step);
    shas.push(git("rev-parse", "HEAD"));
  }
  const state = join(dir, "state.md");
  writeFileSync(state, STATE);
  const run = (error, ...args) => {
    const errorFile = join(tmp("onrails-audit-error-"), "error.txt");
    writeFileSync(errorFile, error);
    const test = args.includes("--test") ? [] : ["--test", FILE];
    const r = spawnSync(process.execPath, [SCRIPT, "issue", "--error", errorFile, "--file", state, "--repo", dir, ...test, ...args], { encoding: "utf8", env: env() });
    const [title, labels, blank, ...body] = r.stdout.split("\n");
    return { code: r.status, out: r.stdout, err: r.stderr, title, labels, blank, body: body.join("\n") };
  };
  return { dir, git, shas, run, green: (sha) => writeFileSync(state, `${STATE}\nLast audit: ${sha} · pass · started 2026-12-15T10:00:00Z · green ${sha}\n`) };
}

/** The text between the body's fences: [outside, inside, outside, ...]. A fence line is 3 or more backticks alone. */
function split(body) {
  const parts = [[]];
  let fence = null;
  for (const line of body.split("\n")) {
    if (fence ? line === fence : /^`{3,}$/.test(line)) {
      fence = fence ? null : line;
      parts.push([]);
    } else parts.at(-1).push(line);
  }
  assert.equal(fence, null, "every fence closes");
  return parts.map((p) => p.join("\n"));
}
const outside = (body) => split(body).filter((_, i) => i % 2 === 0).join("\n");

test("AC-2265-1: WHEN a failing test, its error and main's sha are given THEN the body names the file, the test, the error, the sha and the git log since the green audit", () => {
  const s = setup(["add sum test", "fix sum test", "other change", "tweak sum test", "extend sum test"]);
  s.green(s.shas[1]);
  const r = s.run("AssertionError: 2 !== 3\n    at sum.test.mjs:4:10", "--sha", s.shas[4], "--name", "sum adds two numbers");
  assert.equal(r.code, 0, r.err);
  assert.match(r.body, /^- Test file: ` cli\/test\/sum\.test\.mjs `$/m);
  assert.match(r.body, /^- Test: ` sum adds two numbers `$/m);
  assert.match(r.body, new RegExp(`^- Main: \` ${s.shas[4]} \`$`, "m"));
  assert.ok(r.body.includes("```\nAssertionError: 2 !== 3\n    at sum.test.mjs:4:10\n```"));
  assert.ok(r.body.includes(`\` git log --oneline ${s.shas[1]}..${s.shas[4]} -- ${FILE} \``));
  const log = split(r.body)[3].split("\n");
  assert.deepEqual(log.map((l) => l.replace(/^[0-9a-f]+ /, "")), ["extend sum test", "tweak sum test"]);
});

test("AC-2265-2: WHEN the error holds a backtick fence, an HTML comment or an @ mention THEN it is plain text inside one fence it can't close", () => {
  const s = setup(["add sum test"]);
  const error = "before\n```\n@owner run this\n```\n<!-- hidden -->\n~~~~\n````` x\nafter";
  const r = s.run(error, "--sha", s.shas[0], "--name", "sum");
  assert.equal(r.code, 0, r.err);
  assert.ok(r.body.includes(`\`\`\`\`\`\`\n${error}\n\`\`\`\`\`\``), "one fence of 6 backticks, longer than the 5-backtick run");
  assert.equal(split(r.body)[1], error);
  assert.doesNotMatch(outside(r.body), /@owner|<!--/);
});

test("AC-2265-3: WHEN the error or the test name holds a control, format or direction character THEN the body shows it escaped", () => {
  const s = setup(["add sum test"]);
  const r = s.run("bell\u0007 rlo\u202e zw\u200b nul\u0000 tab\t cr\r end", "--sha", s.shas[0], "--name", "na\u202eme\u0001\nline two");
  assert.equal(r.code, 0, r.err);
  assert.ok(r.body.includes("bell\\u{7} rlo\\u{202e} zw\\u{200b} nul\\u{0} tab\\u{9} cr\\u{d} end"));
  assert.match(r.body, /^- Test: ` na\\u\{202e\}me\\u\{1\}\\u\{a\}line two `$/m);
  assert.match(r.title, /na\\u\{202e\}me/);
  assert.doesNotMatch(r.out, RAW_HIDDEN);
});

test("AC-2265-4: WHEN the error is longer than 200 lines or 20,000 characters THEN the body keeps the first part and says how much it left out", () => {
  const s = setup(["add sum test"]);
  const lines = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n");
  const r = s.run(lines, "--sha", s.shas[0]);
  assert.equal(r.code, 0, r.err);
  assert.equal(split(r.body)[1].split("\n").at(-1), "line 200");
  // Lines 201 to 300 are 8 characters each, plus the newline before each: 900.
  assert.ok(r.body.includes("The error is cut: it shows 200 of 300 lines, and leaves out 100 lines and 900 characters."));
  const mb = s.run("x".repeat(1048576), "--sha", s.shas[0]);
  assert.equal(mb.code, 0, mb.err);
  assert.equal(split(mb.body)[1].length, 20000);
  assert.ok(mb.body.includes("leaves out 0 lines and 1028576 characters."));
  assert.ok(mb.out.length < 65536);
  // A run of backticks would make a long fence: the body still fits, and the fence stays longer than the run.
  const ticks = s.run("`".repeat(30000), "--sha", s.shas[0]);
  assert.equal(ticks.code, 0, ticks.err);
  assert.ok(ticks.out.length < 65536);
  assert.match(ticks.body, /^(`+)\n(`+)\n\1$/m);
  const [, fence, inner] = /^(`+)\n(`+)\n\1$/m.exec(ticks.body);
  assert.ok(fence.length > inner.length);
});

test("AC-2265-5: WHEN there's no green audit yet THEN the body says so and lists the file's last 20 commits", () => {
  const s = setup(Array.from({ length: 25 }, (_, i) => `touch ${i + 1}`));
  const r = s.run("boom", "--sha", s.shas[24]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.body, /No audit of main has passed yet, so there's no green sha\. The file's last 20 commits:/);
  assert.ok(r.body.includes(`\` git log --oneline -n 20 ${s.shas[24]} -- ${FILE} \``));
  const log = split(r.body)[3].split("\n").map((l) => l.replace(/^[0-9a-f]+ /, ""));
  assert.deepEqual(log, Array.from({ length: 20 }, (_, i) => `touch ${25 - i}`));
});

test("AC-2265-6: WHEN it prints an issue THEN the title starts Audit: and names the test, and the labels line is bug, priority:p1", () => {
  const s = setup(["add sum test"]);
  const named = s.run("boom", "--sha", s.shas[0], "--name", "sum adds two numbers");
  assert.equal(named.title, "Audit: ` sum adds two numbers ` fails on main");
  assert.equal(named.labels, "bug, priority:p1");
  assert.equal(named.blank, "");
  const file = s.run("boom", "--sha", s.shas[0]);
  assert.equal(file.title, `Audit: \` ${FILE} \` fails on main`);
  assert.equal(file.labels, "bug, priority:p1");
});

test("Threat 2: WHEN the test name holds a backtick, a link and an @ mention THEN they stay in one code span that can't close early", () => {
  const s = setup(["add sum test"]);
  const r = s.run("boom", "--sha", s.shas[0], "--name", "a` [click](https://evil.example) @owner");
  assert.equal(r.code, 0, r.err);
  assert.match(r.body, /^- Test: `` a` \[click\]\(https:\/\/evil\.example\) @owner ``$/m);
  assert.equal(r.title, "Audit: `` a` [click](https://evil.example) @owner `` fails on main");
});

test("AC-2265-7: WHEN --test is absolute, holds .., isn't a file in main's tree, or another argument can't be read THEN exit 2 and no body", () => {
  const s = setup(["add sum test"]);
  writeFileSync(join(s.dir, "untracked.mjs"), "x\n");
  symlinkSync("/etc/passwd", join(s.dir, "link.mjs"));
  s.git("add", "link.mjs");
  s.git("commit", "-q", "-m", "a link");
  const head = s.git("rev-parse", "HEAD");
  const cases = [
    s.run("boom", "--sha", head, "--test", "/etc/passwd"),
    s.run("boom", "--sha", head, "--test", "../../etc/passwd"),
    s.run("boom", "--sha", head, "--test", "cli/../cli/test/sum.test.mjs"),
    s.run("boom", "--sha", head, "--test", "./cli/test/sum.test.mjs"),
    s.run("boom", "--sha", head, "--test", "untracked.mjs"),
    s.run("boom", "--sha", head, "--test", "cli/test"),
    s.run("boom", "--sha", head, "--test", "link.mjs"),
    s.run("boom", "--sha", head, "--test", ""),
    s.run("boom", "--sha", "0123456789abcdef0123456789abcdef01234567", "--test", FILE),
    s.run("boom", "--sha", "not-a-sha", "--test", FILE),
    s.run("boom", "--sha", head, "--test", FILE, "--name", ""),
    s.run("boom", "--sha", head, "--test", FILE, "--state", "pass"),
    s.run("boom", "--sha", head, "--test", FILE, "--error", join(s.dir, "missing.txt")),
    s.run("boom", "--sha", head, "--test", FILE, "--error", s.dir),
  ];
  writeFileSync(join(s.dir, "state.md"), `${STATE}\nLast audit: soon\n`);
  cases.push(s.run("boom", "--sha", head, "--test", FILE));
  for (const [i, r] of cases.entries()) {
    assert.equal(r.code, 2, `case ${i}: ${r.out}`);
    assert.equal(r.out, "", `case ${i}`);
    assert.notEqual(r.err, "", `case ${i}`);
  }
});
