// #2079: a run record can carry a plan's utilisation before and after the run, per account alias, and the token counts
// the tool reported (decision 2079-1). Measurement only: the guard below fails any kit script but the writer that reads
// into the usage object, so nothing in the kit stops, slows, switches accounts or reports on it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { validate } from "../src/insights-record.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const WRITER = join(REPO, ".agents/skills/coordinate/scripts/insights.mjs");
const NOW = "2026-12-15T12:00:00Z";
const STARTED = "2026-12-15T11:00:00Z";

/** A git checkout and an empty home, so neither the repo's profile nor the person's own decides. */
function place() {
  const dir = tmp("insights-usage-");
  const checkout = join(dir, "repo");
  const home = join(dir, "home");
  mkdirSync(join(home, ".onrails"), { recursive: true });
  mkdirSync(checkout);
  const r = spawnSync("git", ["init", "-q", "-b", "main"], { cwd: checkout, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return { checkout, home };
}

function write({ checkout, home }, args) {
  const env = safeEnv({ ONRAILS_NOW: NOW, HOME: home, USERPROFILE: home });
  delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, [WRITER, "write", "job", "job=build", "issue=7", "outcome=finished", `started=${STARTED}`, ...args], { cwd: checkout, encoding: "utf8", env });
}

/** The one record a write made, read back from its file. */
function written(r) {
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(readFileSync(r.stdout.trim(), "utf8"));
}

const sample = (at, util, more = {}) => JSON.stringify({ at, account_alias: "work", window: "five_hour", util, ...more });

test("AC-2079-1: WHEN a build run ends and the samples file has rows for its account before and after THEN the record holds both utilisations and their sample times", () => {
  const at = place();
  writeFileSync(join(at.home, "samples.jsonl"), [
    sample("2026-12-15T09:30:00Z", 5),
    sample("2026-12-15T10:58:00Z", 41),
    sample("2026-12-15T11:05:00Z", 90, { account_alias: "personal" }),
    sample("2026-12-15T11:10:00Z", 12, { window: "seven_day" }),
    "not json",
    sample("2026-12-15T11:59:00Z", 47),
    sample("2026-12-15T12:30:00Z", 60),
  ].join("\n"));
  writeFileSync(join(at.home, ".onrails", "profile.toml"), '[usage]\nsamples = "~/samples.jsonl"\n');
  const record = written(write(at, ["usage.account_alias=work"]));
  assert.deepEqual(record.usage, {
    account_alias: "work", window: "five_hour", util_before: 41, util_after: 47,
    sampled_at_before: "2026-12-15T10:58:00.000Z", sampled_at_after: "2026-12-15T11:59:00.000Z", source: "samples-file",
  });
  assert.deepEqual(validate(record), []);
});

test("AC-2079-1: WHEN the project profile names the alias, the window and the samples file THEN the record takes them, and concurrent_runs as passed", () => {
  const at = place();
  const samples = join(at.home, "s.jsonl");
  writeFileSync(samples, [sample("2026-12-15T10:40:00Z", 20, { window: "seven_day" }), sample("2026-12-15T11:30:00Z", 21, { window: "seven_day" })].join("\n"));
  mkdirSync(join(at.checkout, "docs"));
  writeFileSync(join(at.checkout, "docs", "profile.toml"), `[usage]\naccount = "work" # the home account\nwindow = "seven_day"\nsamples = "${samples}"\n`);
  const record = written(write(at, ["usage.concurrent_runs=2"]));
  assert.equal(record.usage.window, "seven_day");
  assert.equal(record.usage.util_before, 20);
  assert.equal(record.usage.util_after, 21);
  assert.equal(record.usage.concurrent_runs, 2);
});

test("AC-2079-2: WHEN the account alias contains \"@\" or a path separator THEN the writer refuses the record", () => {
  for (const alias of ["jay@example.com", "home/.claude", "C:\\Users\\jay\\.codex", "~/.claude-work"]) {
    const at = place();
    const r = write(at, [`usage.account_alias=${alias}`]);
    assert.equal(r.status, 2, alias);
    assert.match(r.stderr, /usage\.account_alias: refused: it looks like an? (?:email address|path)/, alias);
    assert.ok(!r.stderr.includes(alias), "the refusal never repeats the value");
    assert.equal(r.stdout, "", "nothing is written");
    assert.deepEqual(readdirSync(at.checkout).filter((n) => n !== ".git"), []);
  }
});

test("AC-2079-2: WHEN the alias looks like a token, or the profile sets an email as the alias THEN the writer refuses it too", () => {
  for (const alias of ["sk-ant-api03-abc", "ghp_abc", "github_pat_11ABC", "a1b2c3d4e5f6g7h8i9j0"]) {
    const r = write(place(), [`usage.account_alias=${alias}`]);
    assert.equal(r.status, 2, alias);
    assert.match(r.stderr, /usage\.account_alias: refused: it looks like a token/, alias);
  }
  const at = place();
  writeFileSync(join(at.home, ".onrails", "profile.toml"), '[usage]\naccount = "jay@example.com"\n');
  const r = write(at, []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /looks like an email address/);
});

test("AC-2079-2: WHEN a record on a branch or in a comment holds a leaky alias THEN validate refuses it, so harvest and land keep it out", () => {
  const record = { v: 1, kind: "job", at: "2026-12-15T12:00:00.000Z", issue: 7, pr: null, sha: null, job: "build", tool: null, model: "unknown", effort: "unknown", outcome: "finished",
    usage: { account_alias: "jay@example.com", window: "five_hour", util_before: 1, util_after: 2, sampled_at_before: "2026-12-15T11:00:00.000Z", sampled_at_after: "2026-12-15T11:59:00.000Z", source: "samples-file" } };
  assert.deepEqual(validate(record), ["usage.account_alias: refused: it looks like an email address; use a short label such as work or personal"]);
});

test("AC-2079-2: WHEN a hand-written record hides an email, a path or a token in unknown_reason THEN validate refuses it", () => {
  const usage = { account_alias: "work", window: "five_hour", util_before: null, util_after: null, sampled_at_before: null, sampled_at_after: null, source: null };
  const record = (reason) => ({ v: 1, kind: "check", at: "2026-12-15T12:00:00.000Z", issue: null, pr: 4, sha: "a".repeat(40), job: null, tool: null, model: "unknown", effort: "unknown",
    commands: [], usage: { ...usage, unknown_reason: reason } });
  assert.deepEqual(validate(record("no sampler")), []);
  for (const reason of ["no sampler jay@example.com", "read /home/jay/.claude/.credentials.json", "sk-ant-api03-x", "AKIAIOSFODNN7EXAMPLE"]) {
    assert.deepEqual(validate(record(reason)), ["usage.unknown_reason: refused: it holds an email, a path or a token's shape"], reason);
  }
});

test("AC-2079-3: WHEN the samples path is a device that never ends THEN the record is written with null values and the reason", { skip: process.platform === "win32" ? "no /dev/zero" : false }, () => {
  const at = place();
  writeFileSync(join(at.home, ".onrails", "profile.toml"), '[usage]\nsamples = "/dev/zero"\n');
  const record = written(write(at, ["usage.account_alias=work"]));
  assert.equal(record.usage.util_before, null);
  assert.equal(record.usage.unknown_reason, "the samples path isn't a plain file");
});

test("AC-2079-3: WHEN no samples file is configured THEN the record is written with usage.util_before = null and unknown_reason = \"no sampler\"", () => {
  const record = written(write(place(), ["usage.account_alias=work"]));
  assert.equal(record.usage.util_before, null);
  assert.equal(record.usage.util_after, null);
  assert.equal(record.usage.source, null);
  assert.equal(record.usage.unknown_reason, "no sampler");
});

// The events `codex exec --json` prints for one turn (codex 0.171.0), cut to the fields this reads.
const CODEX = [
  { type: "thread.started", thread_id: "0199a213-81c0-7800-8aa1-bbab2a035a53" },
  { type: "turn.started" },
  { type: "item.completed", item: { id: "item_0", type: "agent_message", text: "Done." } },
  { type: "turn.completed", usage: { input_tokens: 24763, cached_input_tokens: 24448, output_tokens: 122 } },
].map((e) => JSON.stringify(e)).join("\n");

test("AC-2079-4: WHEN a fixture `codex exec --json` stream has a turn.completed event THEN the record's tokens match it", () => {
  const at = place();
  const stream = join(at.home, "codex.jsonl");
  writeFileSync(stream, `${CODEX}\n`);
  const record = written(write(at, ["usage.account_alias=work", `usage.codex_json=${stream}`]));
  assert.deepEqual(record.usage.tokens, { input: 24763, cached_input: 24448, cache_creation: null, output: 122, reasoning: null, semantics: "codex-turn-completed" });
  assert.equal(record.usage.unknown_reason, "no sampler");
});

test("AC-2079-4: WHEN a claude run's JSON output has a result event THEN the record's tokens come from it", () => {
  const at = place();
  const out = join(at.home, "claude.json");
  writeFileSync(out, JSON.stringify({ type: "result", subtype: "success", usage: { input_tokens: 12, cache_creation_input_tokens: 3000, cache_read_input_tokens: 45000, output_tokens: 800 } }));
  const record = written(write(at, ["usage.account_alias=work", `usage.claude_json=${out}`]));
  assert.deepEqual(record.usage.tokens, { input: 12, cached_input: 45000, cache_creation: 3000, output: 800, reasoning: null, semantics: "claude-result" });
});

// The guard (AC-2079-5): where the kit's scripts live, the writer that may read the usage object, and what a read is.
const KIT = [".agents", ".claude", ".codex", "plugin", "scripts", "cli/src", "cli/bin", "templates", "stacks"];
const SCRIPT = /\.(?:mjs|cjs|js|mts|cts|ts|tsx|jsx|sh|py)$/;
const WRITER_FILES = /(?:^|\/)(?:(?:\.agents|\.claude)\/skills\/coordinate\/scripts\/(?:insights|insights-sample|insights-usage)\.mjs|(?:\.agents|\.claude)\/skills\/retro\/scripts\/insights-usage\.mjs|(?:scripts|cli\/src)\/insights-usage\.mjs)$/;
// A member read (.usage, ?.usage), a read into it (usage.x, usage?.x, but not a file name such as insights-usage.mjs or
// prose such as "bad usage. Reading"), a bracket read, or a destructuring.
const READS = [/(?:\?\.|\.)usage\b(?!\s*\()/, /(?<![\w-])usage\??\.(?!(?:[mc]?[jt]s|md|json)\b)[A-Za-z_$]/, /\[\s*["'`]usage["'`]\s*\]/, /\{[^}]*\busage\b[^}]*\}\s*=[^=>]/];

function scripts(root, dir) {
  const full = join(root, dir);
  if (!statSync(full, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && SCRIPT.test(e.name))
    .map((e) => relative(root, join(e.parentPath, e.name)).split("\\").join("/"))
    .filter((f) => !f.split("/").includes("node_modules"));
}

/** Every line of a kit script, other than the writer's, that reads into a usage object. */
function usageReads(root) {
  const found = [];
  for (const file of KIT.flatMap((dir) => scripts(root, dir))) {
    if (WRITER_FILES.test(file)) continue;
    readFileSync(join(root, file), "utf8").split("\n").forEach((line, i) => {
      if (READS.some((re) => re.test(line))) found.push(`${file}:${i + 1}`);
    });
  }
  return found;
}

test("AC-2079-5: WHEN any kit script other than the writer reads `usage.` THEN the lint fails", () => {
  assert.deepEqual(usageReads(REPO), [], "only the insights writer reads the usage object (decision 2079-1): nothing in the kit acts on it");
  const dir = tmp("usage-reads-");
  const plant = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  plant(".agents/skills/coordinate/scripts/insights-sample.mjs", "const u = record.usage;\n");
  plant(".agents/skills/coordinate/scripts/gate.mjs", "if (record.usage.util_after > 80) pause();\n");
  plant(".claude/hooks/pace.mjs", "const pct = r?.usage?.util_before;\n");
  plant("cli/src/report.mjs", 'const u = rec["usage"];\n');
  plant("plugin/cli/src/peek.mjs", "const { usage } = record;\n");
  plant("scripts/fine.mjs", "fail(2, `usage: run it again`);\n");
  assert.deepEqual(usageReads(dir).sort(), [".agents/skills/coordinate/scripts/gate.mjs:1", ".claude/hooks/pace.mjs:1", "cli/src/report.mjs:1", "plugin/cli/src/peek.mjs:1"]);
});

test("AC-2079-6: WHEN an old record holds `usage_before` THEN it stays valid", () => {
  const old = { v: 1, kind: "job", at: "2026-11-30T10:00:00.000Z", issue: 12, pr: 40, sha: null, job: "build", tool: null, model: "opus", effort: "high", outcome: "finished",
    usage_before: "41%", usage_after: "44%", usage_from: "status-line", usage_window_before: "seven_day" };
  assert.deepEqual(validate(old), []);
  const r = write(place(), ["usage_before=41%"]);
  assert.equal(r.status, 2, "the retired fields stay refused for a new record (decision 1098-1)");
});

test("AC-2079-2: WHEN usage is passed whole, on a record that isn't a run, or with an unknown key THEN the writer refuses it and writes nothing", () => {
  for (const args of [['usage={"account_alias":"work"}'], ["usage.alias=work"], ["usage.codex_json=/nowhere.jsonl"]]) {
    const r = write(place(), args);
    assert.equal(r.status, 2, args.join(" "));
    assert.equal(r.stdout, "");
  }
  const at = place();
  const env = safeEnv({ ONRAILS_NOW: NOW, HOME: at.home, USERPROFILE: at.home });
  const r = spawnSync(process.execPath, [WRITER, "write", "touch", "pr=4", "what=merge", "minutes=1", "usage.account_alias=work"], { cwd: at.checkout, encoding: "utf8", env });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: only on a job or check record/);
});
