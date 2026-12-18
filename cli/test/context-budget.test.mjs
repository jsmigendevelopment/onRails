// #2377: every session loads the root AGENTS.md, every skill's description and the session-start hook's output before
// it does anything, and a coordinator wake adds coordinate/SKILL.md on top. Each byte costs every session, so each
// number has a ceiling. The ceilings start at the numbers on main when this test landed; lower each one in the pull
// request whose trim brings it down, until it reaches the issue's target. Raising a number over its ceiling fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_DESCRIPTION_BYTES, measure } from "../../scripts/skill-descriptions.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SKILLS = join(REPO, ".agents", "skills");
const HOOK = ".claude/hooks/session-start.mjs";
// The files the hook's own text reads. The update check, the process registry, the git hooks and the work log are left
// out of the copy: they reach the network or change the clone, and print nothing on a quiet day.
const HOOK_READS = [HOOK, "docs/state.md", "docs/profile.toml", ".agents/skills/research/scripts/prose-toml.mjs"];

/**
 * Each number's ceiling now, and the target #2377 sets for it. The two totals hold the session-start output, which
 * prints the top of docs/state.md, so they get 512 B over the measured number for state edits (decision 2377-1).
 * #1790's cap of 250 B per description already meets #2377's 260 B, so it is both ceiling and target.
 */
const BUDGETS = {
  root: { ceiling: 20_146, target: 6 * 1024 },
  description: { ceiling: MAX_DESCRIPTION_BYTES, target: MAX_DESCRIPTION_BYTES },
  alwaysLoaded: { ceiling: 28_342 + 512, target: 12 * 1024 },
  coordinatorWake: { ceiling: 115_201 + 512, target: 40 * 1024 },
};

const bytes = (path) => readFileSync(join(REPO, path)).length;

/** The bytes the session-start hook prints for this repo's state, run in a fresh one-commit copy. */
function sessionStartBytes() {
  const dir = tmp("onrails-context-budget-");
  for (const path of HOOK_READS) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(REPO, path), join(dir, path));
  }
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, env: safeEnv(), stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "state");
  const r = spawnSync(process.execPath, [join(dir, HOOK)], { cwd: dir, encoding: "utf8", env: safeEnv({ CLAUDE_PROJECT_DIR: dir }) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /### docs\/state\.md/, "the hook printed the state it is measured on");
  return Buffer.byteLength(r.stdout, "utf8");
}

/** Every number #2377 budgets, in bytes. */
function measureContext() {
  const descriptions = measure(SKILLS);
  assert.ok(descriptions.every(({ bytes: b }) => b !== null), "every skill has a one-line description");
  const root = bytes("AGENTS.md");
  const descriptionTotal = descriptions.reduce((sum, { bytes: b }) => sum + b, 0);
  const sessionStart = sessionStartBytes();
  const alwaysLoaded = root + descriptionTotal + sessionStart;
  return {
    root,
    descriptions,
    descriptionMax: Math.max(...descriptions.map(({ bytes: b }) => b)),
    descriptionTotal,
    sessionStart,
    alwaysLoaded,
    coordinatorWake: alwaysLoaded + bytes(".agents/skills/coordinate/SKILL.md"),
  };
}

/** One line per number over its ceiling. */
function overCeilings(m) {
  const over = (name, value, { ceiling }) => (value > ceiling ? [`${name} is ${value} B, over its ceiling of ${ceiling} B`] : []);
  return [
    ...over("root AGENTS.md", m.root, BUDGETS.root),
    ...m.descriptions.flatMap(({ file, bytes: b }) => over(`the description in ${file}`, b, BUDGETS.description)),
    ...over("the always-loaded text", m.alwaysLoaded, BUDGETS.alwaysLoaded),
    ...over("the coordinator wake", m.coordinatorWake, BUDGETS.coordinatorWake),
  ];
}

test("AC-2377-1: WHEN the always-loaded text and the coordinator wake are measured THEN each number prints and stays within its ceiling", (t) => {
  const m = measureContext();
  const line = (name, value, { ceiling, target }) => t.diagnostic(`${name}: ${value} B (ceiling ${ceiling} B, target ${target} B)`);
  line("root AGENTS.md", m.root, BUDGETS.root);
  line(`largest of ${m.descriptions.length} skill descriptions`, m.descriptionMax, BUDGETS.description);
  t.diagnostic(`skill descriptions total: ${m.descriptionTotal} B`);
  t.diagnostic(`session-start output: ${m.sessionStart} B`);
  line("always loaded (root + descriptions + session start)", m.alwaysLoaded, BUDGETS.alwaysLoaded);
  line("coordinator wake (always loaded + coordinate/SKILL.md)", m.coordinatorWake, BUDGETS.coordinatorWake);
  for (const { ceiling, target } of Object.values(BUDGETS)) assert.ok(target <= ceiling, "a ceiling never sits below its target");
  assert.deepEqual(overCeilings(m), []);
});

test("AC-2377-1: WHEN any number is raised one byte over its ceiling THEN the check names it", () => {
  const at = {
    root: BUDGETS.root.ceiling,
    descriptions: [{ file: "a/SKILL.md", bytes: BUDGETS.description.ceiling }],
    alwaysLoaded: BUDGETS.alwaysLoaded.ceiling,
    coordinatorWake: BUDGETS.coordinatorWake.ceiling,
  };
  assert.deepEqual(overCeilings(at), []);
  assert.deepEqual(overCeilings({ ...at, root: at.root + 1 }), [`root AGENTS.md is ${at.root + 1} B, over its ceiling of ${at.root} B`]);
  const long = BUDGETS.description.ceiling + 1;
  assert.deepEqual(overCeilings({ ...at, descriptions: [{ file: "a/SKILL.md", bytes: long }] }), [`the description in a/SKILL.md is ${long} B, over its ceiling of ${long - 1} B`]);
  assert.match(overCeilings({ ...at, alwaysLoaded: at.alwaysLoaded + 1 }).join(), /^the always-loaded text is \d+ B, over/);
  assert.match(overCeilings({ ...at, coordinatorWake: at.coordinatorWake + 1 }).join(), /^the coordinator wake is \d+ B, over/);
});
