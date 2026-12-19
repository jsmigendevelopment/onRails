// #2377: every session loads the root AGENTS.md, every skill's description and the session-start hook's output before
// it does anything, and a coordinator wake adds coordinate/SKILL.md on top. Each byte costs every session, so each
// number has a ceiling. The ceilings start at the numbers on main when this test landed; lower each one in the pull
// request whose trim brings it down, until it reaches the issue's target. Raising a number over its ceiling fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_DESCRIPTION_BYTES, measure } from "../../scripts/skill-descriptions.mjs";
import { DIGEST_MAX, buildContext } from "../../.agents/skills/build/scripts/context.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SKILLS = join(REPO, ".agents", "skills");
const HOOK = ".claude/hooks/session-start.mjs";
// What the hook and the helpers it runs read: the update check, the process registry, the git hooks and the work log
// live under .agents, the hook under .claude. The copy keeps their writes off this clone.
const HOOK_READS = [".agents", ".claude", "docs/state.md", "docs/profile.toml"];
// #2382: a builder on a TanStack Start issue also loads build/SKILL.md, the pack context.mjs picks for the pack's own
// code, and the app's research digest. The kit has no digest of its own, so it counts at its 3 KB cap.
const TANSTACK_ISSUE = ["stacks/tanstack-start/src"];

/**
 * Each number's ceiling now, and the target #2377 sets for it. The two totals hold the session-start output, which
 * prints the top of docs/state.md, so they get 512 B over the measured number for state edits (decision 2377-1).
 * #1790's cap of 250 B per description already meets #2377's 260 B, so it is both ceiling and target.
 */
const BUILDER_START = 121_234 + 512;
const BUDGETS = {
  root: { ceiling: 6_000, target: 6_000 },
  description: { ceiling: MAX_DESCRIPTION_BYTES, target: MAX_DESCRIPTION_BYTES },
  alwaysLoaded: { ceiling: 28_595 + 512, target: 12 * 1024 },
  // #2380 brought both under their targets: coordinate/SKILL.md keeps the short form and loads each step's reference.
  coordinateSkill: { ceiling: 35 * 1024, target: 35 * 1024 },
  coordinatorWake: { ceiling: 40 * 1024, target: 40 * 1024 },
  builderStart: { ceiling: BUILDER_START, target: BUILDER_START },
};

const bytes = (path) => readFileSync(join(REPO, path)).length;
// The developer's own git config (a hook manager's core.hooksPath, say) must not change what the hook prints.
const gitEnv = (extra = {}) => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...extra });

/**
 * A home that fixes every helper's output: the update check finds a fresh cache naming a major release over the
 * installed plugin, so it prints its line without asking npm, and the registry and the work log start empty.
 */
function fixedHome() {
  const home = tmp("onrails-context-budget-home-");
  const plugins = join(home, ".claude", "plugins");
  mkdirSync(join(home, ".onrails"), { recursive: true });
  mkdirSync(plugins, { recursive: true });
  writeFileSync(join(home, ".onrails", "latest.json"), JSON.stringify({ checkedAt: new Date().toISOString(), latest: "99.0.0", breaking: true }));
  writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "core@onrails": [{ version: "0.0.1" }] } }));
  return { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CLAUDE_CODE_PLUGIN_CACHE_DIR: plugins, CODEX_HOME: join(home, ".codex") };
}

/** The bytes the session-start hook prints for this repo's state, helpers included, run in a fresh one-commit copy. */
function sessionStartBytes() {
  const dir = tmp("onrails-context-budget-");
  for (const path of HOOK_READS) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(REPO, path), join(dir, path), { recursive: true });
  }
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, env: gitEnv(), stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "state");
  const r = spawnSync(process.execPath, [join(dir, HOOK)], { cwd: dir, encoding: "utf8", env: gitEnv({ CLAUDE_PROJECT_DIR: dir, ...fixedHome() }) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /### docs\/state\.md/, "the hook printed the state it is measured on");
  assert.match(r.stdout, /onRails 99\.0\.0 is a major release/, "the update check's line is measured");
  assert.match(r.stdout, /Git hooks: installed/, "the git hook installer's lines are measured");
  return Buffer.byteLength(r.stdout, "utf8");
}

/** What a builder on a TanStack Start issue loads beyond the build skill: exactly the pack and the digest. */
function builderExtras() {
  const { packs, digest, problems } = buildContext(REPO, TANSTACK_ISSUE);
  assert.deepEqual(problems, []);
  assert.deepEqual(packs, [join(".agents", "skills", "stack-tanstack-start", "SKILL.md")], "only the TanStack Start pack loads");
  return [...packs.map((file) => ({ file, bytes: bytes(file) })), { file: "docs/research-digest.md", bytes: digest ? bytes(digest) : DIGEST_MAX }];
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
    coordinateSkill: bytes(".agents/skills/coordinate/SKILL.md"),
    coordinatorWake: alwaysLoaded + bytes(".agents/skills/coordinate/SKILL.md"),
    builderStart: alwaysLoaded + bytes(".agents/skills/build/SKILL.md") + builderExtras().reduce((sum, { bytes: b }) => sum + b, 0),
  };
}

/** One line per number over its ceiling. */
function overCeilings(m) {
  const over = (name, value, { ceiling }) => (value > ceiling ? [`${name} is ${value} B, over its ceiling of ${ceiling} B`] : []);
  return [
    ...over("root AGENTS.md", m.root, BUDGETS.root),
    ...m.descriptions.flatMap(({ file, bytes: b }) => over(`the description in ${file}`, b, BUDGETS.description)),
    ...over("the always-loaded text", m.alwaysLoaded, BUDGETS.alwaysLoaded),
    ...over("coordinate/SKILL.md", m.coordinateSkill, BUDGETS.coordinateSkill),
    ...over("the coordinator wake", m.coordinatorWake, BUDGETS.coordinatorWake),
    ...over("the builder start", m.builderStart, BUDGETS.builderStart),
  ];
}

test("AC-2377-1: WHEN the always-loaded text and the coordinator wake are measured THEN each number prints and stays within its ceiling", (t) => {
  const m = measureContext();
  const line = (name, value, { ceiling, target }) => t.diagnostic(`${name}: ${value} B (ceiling ${ceiling} B, target ${target} B)`);
  line("root AGENTS.md", m.root, BUDGETS.root);
  line(`largest of ${m.descriptions.length} skill descriptions`, m.descriptionMax, BUDGETS.description);
  for (const { file, bytes: b } of m.descriptions) t.diagnostic(`description in ${relative(REPO, file)}: ${b} B`);
  t.diagnostic(`skill descriptions total: ${m.descriptionTotal} B`);
  t.diagnostic(`session-start output: ${m.sessionStart} B`);
  line("always loaded (root + descriptions + session start)", m.alwaysLoaded, BUDGETS.alwaysLoaded);
  line("coordinate/SKILL.md", m.coordinateSkill, BUDGETS.coordinateSkill);
  line("coordinator wake (always loaded + coordinate/SKILL.md)", m.coordinatorWake, BUDGETS.coordinatorWake);
  for (const { file, bytes: b } of builderExtras()) t.diagnostic(`builder start loads ${file}: ${b} B`);
  line("builder start (always loaded + build/SKILL.md + stack pack + research digest)", m.builderStart, BUDGETS.builderStart);
  for (const { ceiling, target } of Object.values(BUDGETS)) assert.ok(target <= ceiling, "a ceiling never sits below its target");
  assert.deepEqual(overCeilings(m), []);
});

test("AC-2382-2: WHEN the builder start on a TanStack Start issue is measured THEN it counts the pack and the digest and stays within its ceiling", () => {
  const m = measureContext();
  const extras = builderExtras();
  assert.deepEqual(extras.map(({ file }) => file.split("\\").join("/")), [".agents/skills/stack-tanstack-start/SKILL.md", "docs/research-digest.md"]);
  const sum = m.alwaysLoaded + bytes(".agents/skills/build/SKILL.md") + extras.reduce((total, { bytes: b }) => total + b, 0);
  assert.equal(m.builderStart, sum);
  assert.deepEqual(overCeilings(m).filter((line) => line.startsWith("the builder start")), []);
});

test("AC-2377-1: WHEN any number is raised one byte over its ceiling THEN the check names it", () => {
  const at = {
    root: BUDGETS.root.ceiling,
    descriptions: [{ file: "a/SKILL.md", bytes: BUDGETS.description.ceiling }],
    alwaysLoaded: BUDGETS.alwaysLoaded.ceiling,
    coordinateSkill: BUDGETS.coordinateSkill.ceiling,
    coordinatorWake: BUDGETS.coordinatorWake.ceiling,
    builderStart: BUDGETS.builderStart.ceiling,
  };
  assert.deepEqual(overCeilings(at), []);
  assert.deepEqual(overCeilings({ ...at, root: at.root + 1 }), [`root AGENTS.md is ${at.root + 1} B, over its ceiling of ${at.root} B`]);
  const long = BUDGETS.description.ceiling + 1;
  assert.deepEqual(overCeilings({ ...at, descriptions: [{ file: "a/SKILL.md", bytes: long }] }), [`the description in a/SKILL.md is ${long} B, over its ceiling of ${long - 1} B`]);
  assert.match(overCeilings({ ...at, alwaysLoaded: at.alwaysLoaded + 1 }).join(), /^the always-loaded text is \d+ B, over/);
  assert.match(overCeilings({ ...at, coordinateSkill: at.coordinateSkill + 1 }).join(), /^coordinate\/SKILL\.md is \d+ B, over/);
  assert.match(overCeilings({ ...at, coordinatorWake: at.coordinatorWake + 1 }).join(), /^the coordinator wake is \d+ B, over/);
  assert.match(overCeilings({ ...at, builderStart: at.builderStart + 1 }).join(), /^the builder start is \d+ B, over/);
});
