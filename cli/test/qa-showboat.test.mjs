// #2282: a replayable acceptance run as a Showboat transcript. Each case runs a plan on a small committed fixture repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";
import { readPlan, record } from "../../.agents/skills/qa/scripts/showboat.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/qa/scripts/showboat.mjs", import.meta.url));
const NOW = new Date("2026-12-18T12:00:00Z");
// Planted in the fixture: none of these may reach the package.
const PLANTED_SECRET = "planted-secret-value-7f3a9c";
const PLANTED_TOKEN = `ghp_${"A1b2C3d4E5".repeat(4)}`;
const PLANTED_HOME = "/home/someone-private/projects/app";
// Stands in for a `rodney screenshot` or `shot-scraper` capture: the script copies the file and never reads it.
const SHOT = "stand-in for a screenshot\n";

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** A committed fixture repo: a script that prints a known line, and one that leaks planted private values. */
function fixture() {
  const dir = tmp("onrails-showboat-");
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "hello.sh"), "echo 'items: 3'\n");
  writeFileSync(join(dir, "leak.sh"), `echo "token=$API_TOKEN gh=${PLANTED_TOKEN} path=${PLANTED_HOME} cwd=$PWD"\n`);
  writeFileSync(join(dir, "empty.sh"), "echo 'list is empty'\nexit 3\n");
  writeFileSync(join(dir, "shot.png"), SHOT);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fixture");
  return { dir, head: git(dir, "rev-parse", "HEAD") };
}

const plan = (steps, extra = {}) => readPlan(JSON.stringify({ run: "smoke-2282-1", title: "List shows items", steps, ...extra }));
const packageText = (dir) => readdirSync(dir).map((name) => readFileSync(join(dir, name), "latin1")).join("\n");

test("AC-2282-1: WHEN a clean fixture repo runs the plan THEN the transcript records the revision, command and stated output and passes", () => {
  const { dir, head } = fixture();
  const out = tmp("onrails-showboat-out-");
  const result = record(plan([{ note: "Count the seeded items." }, { exec: ["bash", "hello.sh"], expect: "items: 3" }]), { out, cwd: dir, now: NOW });
  assert.deepEqual({ status: result.status, revision: result.revision, clean: result.clean }, { status: "pass", revision: head, clean: true });
  const transcript = readFileSync(join(out, "smoke-2282-1", "transcript.md"), "utf8");
  assert.equal(transcript, [
    "# List shows items", "*2026-12-18T12:00:00Z*", `Run \`smoke-2282-1\` at revision \`${head}\`.`, "Count the seeded items.",
    "```bash\nbash hello.sh\n```", "```output\nitems: 3\n```", "**Result: pass** (2 steps).",
  ].join("\n\n") + "\n");
});

test("AC-2282-2: WHEN a step fails THEN the transcript keeps its output, names the failed step and never says pass", () => {
  const { dir } = fixture();
  const out = tmp("onrails-showboat-out-");
  const steps = [{ exec: ["bash", "hello.sh"] }, { exec: ["bash", "empty.sh"] }, { exec: ["touch", "later-step-ran"] }];
  const result = record(plan(steps), { out, cwd: dir, now: NOW });
  assert.equal(result.status, "fail");
  assert.deepEqual(result.failed, { step: 2, command: "bash empty.sh", reason: "exit 3" });
  const transcript = readFileSync(join(out, "smoke-2282-1", "transcript.md"), "utf8");
  assert.match(transcript, /```output\nlist is empty\n```/);
  assert.match(transcript, /\*\*Result: FAIL at step 2\*\* \(exit 3\): `bash empty\.sh`\. 1 later step\(s\) did not run\./);
  assert.doesNotMatch(transcript, /Result: pass/);
  assert.equal(existsSync(join(dir, "later-step-ran")), false);
  assert.equal(JSON.parse(readFileSync(join(out, "smoke-2282-1", "result.json"), "utf8")).status, "fail");
});

test("AC-2282-2: WHEN the output lacks the expected text THEN the step fails although it exited 0", () => {
  const { dir } = fixture();
  const result = record(plan([{ exec: ["bash", "hello.sh"], expect: "items: 4" }]), { out: tmp("onrails-showboat-out-"), cwd: dir, now: NOW });
  assert.deepEqual(result.failed, { step: 1, command: "bash hello.sh", reason: 'the output lacks the expected text "items: 4"' });
});

test("AC-2282-2: WHEN run from the command line THEN a failed step exits 1 and a malformed plan exits 2", () => {
  const { dir } = fixture();
  const out = tmp("onrails-showboat-out-");
  const write = (name, body) => {
    writeFileSync(join(out, name), JSON.stringify(body));
    return spawnSync(process.execPath, [SCRIPT, "--plan", join(out, name), "--out", out, "--cwd", dir], { encoding: "utf8", env: safeEnv() });
  };
  const failed = write("fail.json", { run: "cli-1", title: "t", steps: [{ exec: ["false"] }] });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /^fail at step 1: exit 1/);
  const escape = write("escape.json", { run: "../escape", title: "t", steps: [{ exec: ["true"] }] });
  assert.equal(escape.status, 2);
  const shell = write("shell.json", { run: "cli-2", title: "t", steps: [{ exec: "true" }] });
  assert.equal(shell.status, 2);
  assert.equal(existsSync(join(out, "cli-2")), false);
  assert.equal(existsSync(join(out, "cli-1", "transcript.md")), true);
});

test("AC-2282-3: WHEN the plan takes a screenshot THEN the image is named by the run ID and nothing planted reaches the package", () => {
  const { dir } = fixture();
  const out = tmp("onrails-showboat-out-");
  const steps = [{ exec: ["bash", "leak.sh"] }, { image: "shot.png", alt: "The list" }];
  const result = record(plan(steps, { secrets: ["API_TOKEN"] }), { out, cwd: dir, env: { ...safeEnv(), API_TOKEN: PLANTED_SECRET }, now: NOW });
  assert.equal(result.status, "pass");
  const pkg = join(out, "smoke-2282-1");
  assert.deepEqual(readdirSync(pkg).sort(), ["result.json", "smoke-2282-1-step2.png", "transcript.md"]);
  const transcript = readFileSync(join(pkg, "transcript.md"), "utf8");
  assert.match(transcript, /```bash \{image\}\nsmoke-2282-1-step2\.png\n```\n\n!\[The list\]\(smoke-2282-1-step2\.png\)/);
  assert.match(transcript, /token=\[redacted:API_TOKEN\] gh=\[redacted:token\] path=<home>\/projects\/app cwd=<repo>/);
  const text = packageText(pkg);
  for (const planted of [PLANTED_SECRET, PLANTED_TOKEN, "someone-private", dir]) assert.equal(text.includes(planted), false, planted);
});
