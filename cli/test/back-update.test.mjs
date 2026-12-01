import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { capture } from "./agent-identity-fakes.mjs";
import { exists, put, read, safeEnv, tmp } from "./helpers.mjs";
import { project, SCRIPT } from "./latest-fakes.mjs";

const CACHE = ".onrails/latest.json";
const CHECKED = "2026-11-28T09:00:00Z";
const STALE = "2026-11-30T09:00:00Z";
const OUTAGE = "onRails update check: could not reach npm for the latest version.";

function fixture() {
  const dir = project();
  const home = tmp("onrails-home-");
  const preload = join(home, "offline.mjs");
  put(home, "offline.mjs", `import { appendFileSync } from "node:fs";
globalThis.fetch = async (url) => {
  appendFileSync(new URL("requests", import.meta.url), url + "\\n");
  throw new TypeError("simulated registry outage");
};
`);
  function line(now, args = ["line", "--report-unavailable"]) {
    const env = safeEnv({
      HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
      CLAUDE_CODE_PLUGIN_CACHE_DIR: "", CLAUDE_PROJECT_DIR: dir,
      ONRAILS_NOW: now, ONRAILS_REGISTRY: "https://registry.invalid",
    });
    const result = capture(process.execPath, ["--import", preload, join(dir, SCRIPT), ...args], dir, env);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  return { dir, home, line };
}

test("AC-1136-1: /back reports an npm outage and includes the last known release when available", () => {
  const { dir, home, line } = fixture();
  assert.equal(line(CHECKED), OUTAGE);
  assert.equal(line("2026-11-28T10:00:00Z"), OUTAGE);
  assert.equal(read(home, "requests"), "https://registry.invalid/onrails/latest\n");
  assert.equal(line(CHECKED, ["line"]), "");

  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: "0.7.1", unavailable: false }));
  assert.equal(line(CHECKED), "");
  assert.equal(line(STALE), `${OUTAGE} Last known release: onRails 0.7.1.`);
  assert.equal(line("2026-11-30T10:00:00Z"), `${OUTAGE} Last known release: onRails 0.7.1.`);
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: "0.8.0", breaking: true }));
  assert.match(line(STALE), /onRails 0\.8\.0 is out.*Breaking section.*could not reach npm/);
  put(dir, "docs/profile.toml", '[updates]\ncheck = "off"\n');
  assert.equal(line(STALE), "");
  assert.equal(read(home, "requests"), "https://registry.invalid/onrails/latest\n".repeat(3));
  assert.match(read(fileURLToPath(new URL("../..", import.meta.url)), ".agents/skills/back/SKILL.md"),
    /node \.agents\/skills\/update\/scripts\/latest\.mjs line --report-unavailable`/);
});

test("AC-1136-2: invalid cached versions and formatting errors cannot hide an npm outage", () => {
  const { dir, home, line } = fixture();
  for (const latest of [["0.8.0"], 123, true, { toString: null }, "0.8", "0.8.0-beta", "0.8.0\nforged line", null]) {
    put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest }));
    assert.equal(line(STALE), OUTAGE, JSON.stringify(latest));
    assert.equal(line("2026-11-30T10:00:00Z"), OUTAGE, JSON.stringify(latest));
    assert.equal(JSON.parse(read(home, CACHE)).latest, null);
  }

  put(home, CACHE, "{broken JSON");
  assert.equal(line(STALE), OUTAGE);
  put(home, CACHE, JSON.stringify({ checkedAt: { toString: null }, latest: "0.7.1" }));
  assert.equal(line(STALE), `${OUTAGE} Last known release: onRails 0.7.1.`);

  put(dir, ".onrails.json", JSON.stringify({ kitVersion: { toString: null } }));
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: "0.8.0" }));
  assert.equal(line(STALE), `${OUTAGE} Last known release: onRails 0.8.0.`);

  put(home, ".codex/plugins/cache/onrails/or", "not a directory\n");
  assert.equal(line("2026-11-30T10:00:00Z"), `${OUTAGE} Last known release: onRails 0.8.0.`);
});

test("AC-1136-2: an oversized cached version is omitted during an npm outage", () => {
  const { dir, home, line } = fixture();
  put(dir, ".onrails.json", "{}");
  const limit = `0.0.${"0".repeat(60)}`;
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: limit }));
  assert.equal(line(STALE), `${OUTAGE} Last known release: onRails ${limit}.`);
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: limit + "0" }));
  assert.equal(line(STALE), OUTAGE);
});

test("AC-1136-2: an error composing the outage notice prints the fixed outage line", () => {
  const { home, line } = fixture();
  put(home, CACHE, JSON.stringify({ checkedAt: STALE, latest: "0.7.1", unavailable: true }));
  put(home, "offline.mjs", `
const join = Array.prototype.join;
Array.prototype.join = function (separator) {
  if (this.includes(${JSON.stringify(OUTAGE)})) throw new RangeError("simulated formatting failure");
  return join.call(this, separator);
};
`);
  assert.equal(line(STALE), OUTAGE);
});

test("#1136: plan reuses a fresh array timestamp and refreshes an unreadable timestamp", () => {
  const { dir, home, line: command } = fixture();
  put(dir, "docs/stack.md", "- **Level:** full\n");
  put(dir, "prs.json", "[]");
  put(dir, "issues.json", "[]");
  put(home, "offline.mjs", `globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({ version: "0.8.0" }),
  text: async () => ""
});\n`);
  const plan = () => JSON.parse(command("2026-11-30T10:00:00Z", ["plan", "--prs", "prs.json", "--issues", "issues.json"]));

  put(home, CACHE, JSON.stringify({ checkedAt: [STALE], latest: "0.7.1" }));
  assert.deepEqual(plan(), { action: "none" });

  put(home, CACHE, JSON.stringify({ checkedAt: { toString: null }, latest: "0.7.1" }));
  assert.deepEqual(plan(), { action: "pr", version: "0.8.0", bump: "minor", fyi: false });
});

test("#1136: a kit version with a newline is omitted from the installed versions notice", () => {
  const { dir, home, line } = fixture();
  put(dir, ".onrails.json", JSON.stringify({ kitVersion: "0.7.1\nforged line" }));
  put(home, ".claude/plugins/installed_plugins.json", JSON.stringify({ plugins: { "core@onrails": [{ version: "0.7.1" }] } }));
  put(home, CACHE, JSON.stringify({ checkedAt: STALE, latest: "0.8.0", unavailable: false }));
  assert.equal(line(STALE), "onRails 0.8.0 is out (the Claude Code plugin 0.7.1). Run /update to get it.");
});

test("AC-1136-3: a fresh legacy cache leaves the npm check outcome unknown", () => {
  const { home, line } = fixture();
  const unknown = "onRails update check: the cached npm check outcome is unknown.";
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: "0.7.1" }));
  assert.equal(line(CHECKED), `${unknown} Last known release: onRails 0.7.1.`);

  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: null }));
  assert.equal(line(CHECKED), unknown);
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: "0.7.1", unavailable: "false" }));
  assert.equal(line(CHECKED), `${unknown} Last known release: onRails 0.7.1.`);
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: ["0.7.1"], unavailable: false }));
  assert.equal(line(CHECKED), unknown);
  assert.equal(exists(home, "requests"), false);

  put(home, "offline.mjs", 'globalThis.fetch = async () => ({ ok: true, json: async () => ({ version: "0.7.1" }) });\n');
  put(home, CACHE, JSON.stringify({ checkedAt: CHECKED, latest: "0.7.1", breaking: false }));
  assert.equal(line(STALE), "");
  assert.equal(JSON.parse(read(home, CACHE)).unavailable, false);
  assert.equal(line(STALE), "");
});
