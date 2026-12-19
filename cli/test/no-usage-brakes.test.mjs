// #1098 and #1097: onRails never stops, waits, asks, pings, tracks or reports because of the person's model usage or
// subscription limits: those are between the provider and the person (decision 1098-1). This guard keeps that text out
// of every file an agent or a person reads, and keeps what stays: model and effort routing, the account split, the
// always-stop list and GitHub's rate limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, writeProblems } from "../src/insights-record.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const SCANNED = [".agents/skills", ".claude/skills", ".claude/hooks", ".codex", "plugin/skills", "plugin/cli/kit/files", "plugin/cli/src", "plugin/cli/bin",
  "guide", "templates", "scripts", "cli/src", "cli/bin", "AGENTS.md", "README.md", "cli/README.md", "cli/CLI.md", "docs/state.md", "docs/skills-map.md",
  "docs/release-notes"];
const TEXT = /\.(?:md|mjs|js|ts|toml|json|txt|rules)$/;
// An app's own feature, not the person's model usage: the API-service preset plans a slice for its users' usage limits.
const APP_FEATURE = [/(?:^|\/)idea\/presets\/api-service\.md$/];

// Each phrase names a stop, a wait, an ask or a report tied to model usage or a subscription limit. App features
// (an API service's usage limits, a host's free tier) and other services' rate limits don't match.
const BRAKES = [
  /\b(?:at|hits?) (?:a|its|the) usage limit\b/i, /usage-limit/i, /usage limit (?:warning|reset)/i, /rate_limit_event/, /Checking usage/i,
  /\bchecks? usage\b/i, /\bextra usage\b/i, /\bpaid overage\b/i, /tokens per merged issue/i, /share of the limit/i, /weekly usage/i,
  /`\/usage`/, /\busage %/i, /\bby usage\b/i, /wait(?:s|ing)? for (?:the|its) reset/i, /burns your limits/i, /most limited/i, /\ba limit hit\b/i,
  /\busage limits?\b/i, /rate_limit_info/, /rateLimitType|resetsAt/, /plan usage/i, /usage (?:reading|percentage|window)/i, /\busage_(?:before|after|from|window_\w+|resets_\w+)=/,
];

function files(path) {
  const full = join(ROOT, path);
  if (!statSync(full, { throwIfNoEntry: false })) return [];
  if (statSync(full).isFile()) return [path];
  return readdirSync(full, { recursive: true }).map((f) => join(path, f)).filter((f) => TEXT.test(f) && statSync(join(ROOT, f)).isFile());
}

test("AC-1098-1, AC-1098-4, AC-1097-1: WHEN the kit's skills, scripts, templates and docs are searched THEN no instruction or code refers to usage limits, usage percentages or a usage reset", () => {
  const found = [];
  for (const file of SCANNED.flatMap(files)) {
    if (file.endsWith("no-usage-brakes.test.mjs") || APP_FEATURE.some((re) => re.test(file))) continue;
    read(file).split("\n").forEach((line, i) => {
      for (const brake of BRAKES) if (brake.test(line)) found.push(`${file}:${i + 1}: ${brake}`);
    });
  }
  assert.deepEqual(found, [], "usage limits are between the provider and the person (decision 1098-1)");
});

test("AC-1098-1: WHEN afk and back are read THEN neither has a usage step", () => {
  for (const base of [".agents/skills", ".claude/skills"]) {
    assert.doesNotMatch(read(`${base}/afk/SKILL.md`), /\busage\b/i, `${base}/afk`);
    assert.doesNotMatch(read(`${base}/afk/references/overnight.md`), /\busage\b/i, `${base}/afk/references/overnight.md`);
    assert.doesNotMatch(read(`${base}/back/SKILL.md`), /\*\*Usage\b/, `${base}/back`);
  }
});

test("AC-1098-2: WHEN the routing skill is read THEN model tiers, efforts and escalation stay, and accounts are a fixed split by job or project", () => {
  const routing = read(".agents/skills/routing/SKILL.md");
  assert.match(routing, /^## Tiers$/m);
  assert.match(routing, /one step per verified failure, two steps at most/i);
  assert.match(routing, /effort/i);
  assert.match(routing, /accounts are a fixed split by job or project/);
  assert.match(read(".agents/skills/routing/references/accounts.md"), /Each app has a home account/);
});

test("AC-1098-3: WHEN a usage record is checked THEN an old one still reads, and the writer refuses a new one", () => {
  const record = { v: 1, kind: "usage", at: "2026-12-01T10:00:00.000Z", issue: null, pr: null, sha: null, job: null, tool: null, model: "unknown", effort: "unknown", limit: "weekly", waited_minutes: 90 };
  assert.deepEqual(validate(record), []);
  assert.deepEqual(writeProblems(record), ["kind: usage is no longer written (decision 1098-1)"]);
});

test("AC-1098-6: WHEN GitHub's API is rate-limited THEN the loop still goes to local mode with an FYI and the reset time", () => {
  const coordinate = coordinateText();
  assert.match(coordinate, /\*\*Check `gh api rate_limit` before a sweep\.\*\*/);
  assert.match(coordinate, /\*\*Rate-limited:\*\*[^\n]*Switch to local mode[^\n]*an ℹ️ FYI with that time\./);
  assert.match(read("AGENTS.md"), /If GitHub or any service says you're rate-limited or blocked, say what's blocked and when it resets/);
});

test("AC-1097-1: WHEN the weekly report and insights code are read THEN none reads a usage reading, and only the writer's retired list names the old fields", () => {
  for (const base of ["scripts", "cli/src", ".agents/skills/coordinate/scripts"]) {
    assert.doesNotMatch(read(`${base}/insights-week.mjs`), /usage_|[Uu]sage per|reset/, `${base}/insights-week.mjs`);
  }
  assert.doesNotMatch(read("cli/src/insights-numbers.mjs"), /usage/i);
  const record = read("scripts/insights-record.mjs");
  const named = record.split("\n").filter((l) => /usage_/.test(l));
  assert.deepEqual(named.length, 1, named.join("\n"));
  assert.match(named[0], /^export const RETIRED = \[/);
});

test("AC-1097-2: WHEN the accounts rule is read THEN it still forbids moving work between accounts", () => {
  const rules = read(".agents/skills/routing/SKILL.md").split("\n").find((l) => l.startsWith("- **Accounts")) ?? "";
  assert.match(rules, /Never move work between Claude accounts, and never spread it across them/);
  const accounts = read(".agents/skills/routing/references/accounts.md");
  assert.match(accounts, /\*\*Never rotate accounts\.\*\* Never spread, balance or move work between subscription accounts\. Never fall back to another account\./);
  assert.match(read("cli/src/accounts.mjs"), /Work never moves to another account/);
});

test("AC-1097-3: WHEN AGENTS.md is read THEN spending money is still on the always-stop list", () => {
  const agents = read("AGENTS.md");
  const list = agents.slice(agents.indexOf("## Always stop and ask the person before"), agents.indexOf("## Standing rules"));
  assert.match(list, /^- spending money or signing up for a paid service;$/m);
});
