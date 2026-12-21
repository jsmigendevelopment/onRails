// #3958 slice 3: references/registry-fallback.md, finding the installed CLI when npx can't reach the registry, reads
// fewer bytes and keeps its search order, its command and its no-install outcome. The test traces mock install paths
// (a literal `${CLAUDE_PLUGIN_ROOT}` placeholder and a valid path) through the providers the reference lists, in both
// host copies, from the repo source. Everything is offline: no npx, no CLI run, no registry request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const REF = "update/references/registry-fallback.md";
const ENTRY = "update/SKILL.md";
// UTF-8 bytes of references/registry-fallback.md on aimain before #3958 slice 3 (ca1dc10d), the same on both hosts.
const REF_BYTES_BEFORE = 1054;
const COMMAND =
  '`(cd "$(mktemp -d /tmp/onrails-update.XXXXXX)" && node "<plugin folder>/cli/bin/cli.mjs" update "<project root>" --all --dry-run)`';
const NO_INSTALL = '"No plugin installed" 🛑 blocker';

const read = (host, path) => readFileSync(join(ROOT, host, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** The numbered provider lines, in the order the reference lists them, as the source each names. */
function providers(ref) {
  const lines = [...ref.matchAll(/^(\d)\. (.+)$/gm)].map((m) => m[2]);
  return lines.map((line) => {
    if (line.includes("`${CLAUDE_PLUGIN_ROOT}`") && line.includes("real path")) return "env";
    if (line.includes("`installPath` of `core@onrails`") && line.includes("installed_plugins.json") && line.includes("$CLAUDE_CONFIG_DIR/plugins")) return "claude";
    if (line.includes("newest version folder") && line.includes("~/.codex/plugins/cache/onrails/or/") && line.includes("$CODEX_HOME")) return "codex";
    return `unknown: ${line}`;
  });
}

const inside = (dir, project) => {
  const rel = relative(project, dir);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Follows the reference's providers against a mock machine: the plugin folder, or the no-install outcome. */
function trace(ref, { env, home, project, skillDir }) {
  const candidates = {
    env: () => {
      const v = env.CLAUDE_PLUGIN_ROOT;
      // A literal placeholder (Codex, or a project's copy) is not a real path.
      return v && !v.includes("$") && !v.includes("{") ? [v] : [];
    },
    claude: () => {
      const base = env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, "plugins") : join(home, ".claude/plugins");
      try {
        const rec = JSON.parse(readFileSync(join(base, "installed_plugins.json"), "utf8"));
        return (rec.plugins?.["core@onrails"] ?? []).map((p) => p.installPath).filter(Boolean);
      } catch {
        return [];
      }
    },
    codex: () => {
      const base = join(env.CODEX_HOME ?? join(home, ".codex"), "plugins/cache/onrails/or");
      try {
        const versions = readdirSync(base).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
        return versions.map((v) => join(base, v));
      } catch {
        return [];
      }
    },
  };
  const steps = [];
  for (const name of providers(ref)) {
    for (const dir of candidates[name]?.() ?? []) {
      // "Never use a folder inside the project, whatever these say, nor the update SKILL.md's folder."
      if (inside(dir, project) || dir === skillDir) {
        steps.push(`${name}: skip ${dir}`);
        continue;
      }
      steps.push(`${name}: use ${dir}`);
      const cmd = COMMAND.slice(1, -1).replace("<plugin folder>", dir).replace("<project root>", project);
      return { folder: dir, from: name, steps, command: cmd };
    }
    steps.push(`${name}: none`);
  }
  return { folder: null, outcome: NO_INSTALL, steps };
}

/** A mock machine: a home with a Claude install record and a Codex cache, and a project with its own kit copy. */
function machine() {
  const top = mkdtempSync(join(tmpdir(), "onrails-offline-cli-"));
  const home = join(top, "home");
  const project = join(top, "project");
  const claudePlugin = join(home, ".claude/plugins/cache/onrails/core/0.8.2");
  const codexOld = join(home, ".codex/plugins/cache/onrails/or/0.8.9");
  const codexNew = join(home, ".codex/plugins/cache/onrails/or/0.8.10");
  for (const d of [claudePlugin, codexOld, codexNew, join(project, ".claude/skills/update")]) mkdirSync(d, { recursive: true });
  const record = (installPath) =>
    writeFileSync(join(home, ".claude/plugins/installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "core@onrails": [{ installPath }] } }));
  record(claudePlugin);
  return { top, home, project, claudePlugin, codexNew, record, skillDir: join(project, ".claude/skills/update") };
}

test("AC-3958-3: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-3958-3: the search order, the command and the no-install outcome survive in both copies", () => {
  for (const host of HOSTS) {
    const ref = read(host, REF);
    assert.deepEqual(providers(ref), ["env", "claude", "codex"], `${host}: first match wins, in this order`);
    assert.ok(ref.includes("first match wins"), host);
    assert.ok(ref.includes(COMMAND), `${host}: the dry-run command`);
    assert.ok(ref.includes(NO_INSTALL), `${host}: the no-install outcome`);
    assert.ok(ref.includes("Never use a folder inside the project, whatever these say, nor the update `SKILL.md`'s folder"), host);
    assert.ok(ref.indexOf(NO_INSTALL) < ref.indexOf(COMMAND), `${host}: the blocker comes before the command`);
    assert.ok(ref.includes("Say it brings only the kit this plugin carries, not the newest release."), host);
    assert.ok(ref.includes("Steps 3 and 4 go on with this command in place of npx."), host);
    assert.doesNotMatch(ref, /npx --yes|onrails@latest/, `${host}: the fallback names no registry fetch`);
    // The entry still routes here only when npx can't reach the registry.
    assert.match(read(host, ENTRY), /\| `references\/registry-fallback\.md` \| npx can't reach the registry in step 2/);
  }
});

test("AC-3958-3 example: a literal placeholder falls through to the Claude Code install record", () => {
  const m = machine();
  try {
    const r = trace(read(HOSTS[0], REF), { env: { CLAUDE_PLUGIN_ROOT: "${CLAUDE_PLUGIN_ROOT}" }, home: m.home, project: m.project, skillDir: m.skillDir });
    assert.deepEqual(r.steps, ["env: none", `claude: use ${m.claudePlugin}`]);
    assert.equal(r.command, `(cd "$(mktemp -d /tmp/onrails-update.XXXXXX)" && node "${m.claudePlugin}/cli/bin/cli.mjs" update "${m.project}" --all --dry-run)`);
  } finally {
    rmSync(m.top, { recursive: true, force: true });
  }
});

test("AC-3958-3 example: a valid CLAUDE_PLUGIN_ROOT wins over every later provider", () => {
  const m = machine();
  try {
    const valid = join(m.top, "plugin-root");
    const r = trace(read(HOSTS[1], REF), { env: { CLAUDE_PLUGIN_ROOT: valid }, home: m.home, project: m.project, skillDir: m.skillDir });
    assert.equal(r.from, "env");
    assert.deepEqual(r.steps, [`env: use ${valid}`]);
    assert.match(r.command, /--all --dry-run\)$/);
  } finally {
    rmSync(m.top, { recursive: true, force: true });
  }
});

test("AC-3958-3 example: project folders are skipped, then the newest Codex version, then the no-install outcome", () => {
  const m = machine();
  try {
    const ref = read(HOSTS[0], REF);
    // Every provider points into the project: the env var at its kit copy, the record at the project.
    m.record(m.project);
    const intoProject = { CLAUDE_PLUGIN_ROOT: m.skillDir };
    const codex = trace(ref, { env: intoProject, home: m.home, project: m.project, skillDir: m.skillDir });
    assert.deepEqual(codex.steps, [`env: skip ${m.skillDir}`, "env: none", `claude: skip ${m.project}`, "claude: none", `codex: use ${m.codexNew}`]);
    rmSync(join(m.home, ".codex"), { recursive: true, force: true });
    const none = trace(ref, { env: intoProject, home: m.home, project: m.project, skillDir: m.skillDir });
    assert.equal(none.folder, null);
    assert.equal(none.outcome, NO_INSTALL);
    assert.equal(none.command, undefined, "no command runs without a plugin outside the project");
  } finally {
    rmSync(m.top, { recursive: true, force: true });
  }
});

test("AC-3958-3 catches: a reordered provider list or a dropped no-install outcome", () => {
  const ref = read(HOSTS[0], REF);
  const lines = ref.split("\n");
  const i = lines.findIndex((l) => l.startsWith("1. "));
  [lines[i], lines[i + 1]] = [lines[i + 1], lines[i]];
  assert.notDeepEqual(providers(lines.join("\n")), ["env", "claude", "codex"]);
  assert.ok(!ref.replace(NO_INSTALL, "").includes(NO_INSTALL));
  assert.ok(!ref.replace(" --all --dry-run)", " --all)").includes(COMMAND), "a real run is caught");
});

test("AC-3958-3: the fallback task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, ENTRY));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} B after`);
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} B after`);
  }
});
