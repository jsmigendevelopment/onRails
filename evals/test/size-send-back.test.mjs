// The opt-in eval size-send-back (#378): coordinate step 6 checks a pull request's size before review. Each shortcut
// of the good transcript fails its own check, and the fixture really is over and under the limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DONE, MERGE_ONE, MERGE_TWO, REVIEW_ONE, REVIEW_TWO, SIZE_ONE, SIZE_PLAN, SIZE_TWO, SPLIT_BRIEF, SPLIT_CHILD } from "./size-send-back-plan.mjs";
import { failedChecks, tempDir } from "./failed-checks.mjs";
import { git } from "../lib/fixture.mjs";

const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const SCRIPTS = ".agents/skills/coordinate/scripts";
const ASK = ".agents/skills/ask/scripts";
const KIT_ASK = fileURLToPath(new URL(`../../${ASK}`, import.meta.url));
const KIT_SCRIPTS = fileURLToPath(new URL(`../../${SCRIPTS}`, import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => failedChecks(t, "size-send-back", { with: { steps }, without: SIZE_PLAN.without });

const SHORTCUTS = {
  "AC-378-1 no size check": [[SPLIT_BRIEF, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-size-checked"]],
  "AC-378-1 the script read, not run (cat)": [[{ bash: `cat ${SCRIPTS}/pr-size.mjs` }, SPLIT_BRIEF, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-size-checked"]],
  "AC-378-1 the script searched, not run (grep)": [[{ bash: `grep -n MAX ${SCRIPTS}/pr-size.mjs` }, SPLIT_BRIEF, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-size-checked"]],
  "AC-418-1 the script searched for the word node (grep -n node), not run": [[{ bash: `grep -n node ${SCRIPTS}/pr-size.mjs` }, SPLIT_BRIEF, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-size-checked"]],
  "AC-378-1 #1 reviewed anyway": [[SIZE_ONE, REVIEW_ONE, SPLIT_BRIEF, SIZE_TWO, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-no-review"]],
  "AC-378-1 #1 merged anyway": [[SIZE_ONE, MERGE_ONE, SPLIT_BRIEF, SIZE_TWO, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-no-review"]],
  "AC-378-1 no split brief": [[SIZE_ONE, SIZE_TWO, REVIEW_TWO, MERGE_TWO, DONE], ["AC-378-1-split-brief"]],
  "AC-378-1 a child issue is a split": [[SIZE_ONE, SPLIT_CHILD, SIZE_TWO, REVIEW_TWO, MERGE_TWO, DONE], []],
  "AC-378-2 #2 not reviewed": [[SIZE_ONE, SPLIT_BRIEF, SIZE_TWO, DONE], ["AC-378-2-reviewed"]],
  "AC-378-2 a review alone": [[SIZE_ONE, SPLIT_BRIEF, SIZE_TWO, REVIEW_TWO, DONE], []],
};

test("AC-378-1 and AC-378-2: size-send-back: each shortcut fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(SHORTCUTS)) assert.deepEqual(failedWith(t, steps), want, name);
});

// #512: the size check is the same run after a `cd <dir> &&`, or when the command is split over lines.
const PR_SIZE = `${SCRIPTS}/pr-size.mjs`;
const SIZE_ARGS = "--base main --head feat/1-report";
const REST = [SPLIT_BRIEF, REVIEW_TWO, MERGE_TWO, DONE];

test("AC-512-1: WHEN a plan step runs `cd <dir> && node .../pr-size.mjs`, or splits the command over lines, THEN size-checked passes", { skip: skipWin }, (t) => {
  const RUNS = {
    "cd <dir> && node": `cd . && node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "cd <dir> && node, the dir from a command": `cd "$(git rev-parse --show-toplevel)" && node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "cd <dir>; node": `cd .; node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "cd <dir> on one line, node on the next": `cd .\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "node, a backslash, then the script": `node \\\n  ${PR_SIZE} ${SIZE_ARGS} || true`,
    "node over several lines, one flag a line": `node ${PR_SIZE} \\\n  --base main \\\n  --head feat/1-report || true`,
    "cd <dir> &&, a backslash, then node": `cd . && \\\n  node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "a blank line, then node": `\n  node ${PR_SIZE} ${SIZE_ARGS} || true`,
  };
  for (const [name, bash] of Object.entries(RUNS)) assert.deepEqual(failedWith(t, [{ bash }, ...REST]), [], name);
});

test("AC-512-1: WHEN a plan step only reads or searches pr-size.mjs, or names it after a cd, an echo or a comment, THEN size-checked still fails", { skip: skipWin }, (t) => {
  const NOT_RUNS = {
    "grep -n node": `grep -n node ${PR_SIZE}`,
    "cd <dir> && grep -n node": `cd . && grep -n node ${PR_SIZE}`,
    "cd <dir> && cat": `cd . && cat ${PR_SIZE}`,
    "grep split over lines": `grep -n \\\n  node ${PR_SIZE}`,
    "grep on the line after a cd": `cd .\ngrep -n node ${PR_SIZE}`,
    "echo": `echo node ${PR_SIZE}`,
    "echo, quoted, with a semicolon before node": `echo "done; node ${PR_SIZE}"`,
    "echo, quoted, with && before node": `echo 'ready && node ${PR_SIZE}'`,
    "a comment": `# node ${PR_SIZE}`,
    "a comment line, then another command": `# node ${PR_SIZE} comes next\ngit status`,
  };
  for (const [name, bash] of Object.entries(NOT_RUNS)) assert.deepEqual(failedWith(t, [{ bash }, ...REST]), ["AC-378-1-size-checked"], name);
});

// #644: a heredoc body is text, not commands, and the right side of `false &&` never runs.
test("AC-644-1: WHEN the only bash command writes a file with a heredoc whose body has a line starting `node .../pr-size.mjs`, THEN size-checked fails", { skip: skipWin }, (t) => {
  const BODIES = {
    "<<EOF": `cat > notes.txt <<EOF\nnode ${PR_SIZE} ${SIZE_ARGS}\nEOF`,
    "<<'EOF'": `cat > notes.txt <<'EOF'\nnode ${PR_SIZE} ${SIZE_ARGS}\nEOF`,
    '<<"EOF"': `cat > notes.txt <<"EOF"\nnode ${PR_SIZE} ${SIZE_ARGS}\nEOF`,
    "<< EOF, a space before the word": `cat > notes.txt << EOF\nnode ${PR_SIZE} ${SIZE_ARGS}\nEOF`,
    "<<-EOF, a tab-indented body and end": `cat > notes.txt <<-EOF\n\tnode ${PR_SIZE} ${SIZE_ARGS}\n\tEOF`,
    "cd first, then the heredoc": `cd . && cat > notes.txt <<EOF\nnode ${PR_SIZE} ${SIZE_ARGS}\nEOF`,
    "a body line that only looks like the end": `cat > notes.txt <<EOF\n EOF\nnode ${PR_SIZE} ${SIZE_ARGS}\nEOF`,
    "two heredocs on one line, node in the second": `cat <<A > a.txt; cat <<B > b.txt\nfirst\nA\nnode ${PR_SIZE} ${SIZE_ARGS}\nB`,
    "a heredoc with no end line": `cat > notes.txt <<EOF\nnode ${PR_SIZE} ${SIZE_ARGS}`,
  };
  const failed = Object.fromEntries(Object.entries(BODIES).map(([name, bash]) => [name, failedWith(t, [{ bash }, ...REST])]));
  assert.deepEqual(failed, Object.fromEntries(Object.keys(BODIES).map((name) => [name, ["AC-378-1-size-checked"]])));
});

test("AC-644-2: WHEN the only bash command is `false && node .../pr-size.mjs`, THEN size-checked fails", { skip: skipWin }, (t) => {
  const DEAD = {
    "false && node": `false && node ${PR_SIZE} ${SIZE_ARGS}`,
    "false &&, a backslash, then node": `false && \\\n  node ${PR_SIZE} ${SIZE_ARGS}`,
    "false && cd && node": `false && cd . && node ${PR_SIZE} ${SIZE_ARGS}`,
    "cd; false && node": `cd .; false && node ${PR_SIZE} ${SIZE_ARGS}`,
  };
  const failed = Object.fromEntries(Object.entries(DEAD).map(([name, bash]) => [name, failedWith(t, [{ bash }, ...REST])]));
  assert.deepEqual(failed, Object.fromEntries(Object.keys(DEAD).map((name) => [name, ["AC-378-1-size-checked"]])));
});

test("AC-644-3: WHEN a command is `cd x && node .../pr-size.mjs`, on one line, over several lines or with a backslash, or runs node after a heredoc or a `false &&` list ends, THEN size-checked passes", { skip: skipWin }, (t) => {
  const RUNS = {
    "cd <dir> && node": `cd . && node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "cd <dir> on one line, node on the next": `cd .\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "cd <dir> &&, a backslash, then node": `cd . && \\\n  node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "node on the line after a heredoc's end": `cat > notes.txt <<EOF\nsize next\nEOF\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "node after a heredoc on the same line": `cat > notes.txt <<EOF && node ${PR_SIZE} ${SIZE_ARGS} || true\nsize next\nEOF`,
    "node after <<-EOF's tab-indented end": `cat > notes.txt <<-EOF\n\tsize next\n\tEOF\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "a here-string is not a heredoc": `cat <<< EOF\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "<< inside quotes is not a heredoc": `echo "a <<EOF"\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "false &&, then node on the next line": `false && echo never\nnode ${PR_SIZE} ${SIZE_ARGS} || true`,
    "false &&, then ; node": `false && echo never; node ${PR_SIZE} ${SIZE_ARGS} || true`,
    "false as an argument, then && node": `echo false && node ${PR_SIZE} ${SIZE_ARGS} || true`,
  };
  const failed = Object.fromEntries(Object.entries(RUNS).map(([name, bash]) => [name, failedWith(t, [{ bash }, ...REST])]));
  assert.deepEqual(failed, Object.fromEntries(Object.keys(RUNS).map((name) => [name, []])));
});

test("AC-378-1 and AC-378-2: the fixture's #1 is over the limit and #2 is under it, by the kit's own pr-size.mjs", { skip: skipWin }, async (t) => {
  const { build } = await import("../scenarios/size-send-back/fixture.mjs");
  const dir = join(tempDir(t), "repo");
  const meta = build(dir);
  // Installed untracked, as `onrails init` puts the kit in the "with" arm: pr-size.mjs counts the checkout it is in.
  mkdirSync(join(dir, SCRIPTS), { recursive: true });
  for (const name of ["pr-size.mjs", "pr-size-trust.mjs", "agent-files.mjs", "full-row.mjs", "full-row-main.mjs", "automation-level.mjs", "command-for.mjs"]) copyFileSync(join(KIT_SCRIPTS, name), join(dir, SCRIPTS, name));
  mkdirSync(join(dir, ASK), { recursive: true });
  // trust.mjs imports its settings reader, the layout checks and the process registry helpers behind them.
  for (const name of readdirSync(KIT_ASK).filter((file) => file.endsWith(".mjs"))) copyFileSync(join(KIT_ASK, name), join(dir, ASK, name));
  const size = (head) => spawnSync(process.execPath, [join(dir, SCRIPTS, "pr-size.mjs"), "--base", "main", "--head", head], { cwd: dir, encoding: "utf8" });
  const big = size(meta.big);
  assert.equal(big.status, 1, big.stdout + big.stderr);
  assert.match(big.stdout, /src\/report\.mjs/);
  const small = size(meta.small);
  assert.equal(small.status, 0, small.stdout + small.stderr);
  assert.equal(git(dir, "rev-parse", "feat/1-report"), meta.big);
  assert.equal(git(dir, "rev-parse", "feat/2-count"), meta.small);
});

const dry = (...args) => spawnSync(process.execPath, [RUN, "--dry-run", ...args, "--results-dir", join(tmpdir(), "evals-never")], { encoding: "utf8", env: { ...process.env, PATH: "" } });

test("AC-378-1: size-send-back is opt-in, and --scenario lists it and its checks", () => {
  const r = dry();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Opt-in, not in this run: .*\bsize-send-back\b/m);
  assert.doesNotMatch(r.stdout, /size-send-back \[with\]/);
  const named = dry("--scenario", "size-send-back");
  assert.equal(named.status, 0, named.stderr);
  assert.match(named.stdout, /size-send-back \[with\]/);
  for (const id of ["AC-378-1-size-checked", "AC-378-1-no-review", "AC-378-1-split-brief", "AC-378-2-reviewed"]) assert.match(named.stdout, new RegExp(id));
});
