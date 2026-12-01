import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { capture } from "./agent-identity-fakes.mjs";
import { exists, put, read, safeEnv, tmp } from "./helpers.mjs";
import { project, SCRIPT } from "./latest-fakes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CACHE = ".onrails/latest.json";
const CHECKED = "2026-11-28T09:00:00.000Z";
const NOW = "2026-11-30T09:00:00.000Z";
const REGISTRY = "https://registry.invalid/onrails/latest";
const CHANGELOG = "https://registry.invalid/CHANGELOG.md";
const OUTAGE = "onRails update check: could not reach npm for the latest version.";
const UNKNOWN = "onRails update check: the cached npm check outcome is unknown.";
const NONE = '{"action":"none"}\n';
const NEWER = "onRails 0.8.0 is out (this repo has 0.7.1). Run /update to get it.";
const UNNAMED_UPDATE = "A newer onRails release is available.";
const minorUpdate = (version) => `{"action":"pr","version":"${version}","bump":"minor","fyi":false}\n`;
const nextCache = (latest, breaking = null) => `${JSON.stringify({ checkedAt: NOW, latest, breaking })}\n`;

test("#1136: latest.mjs stays below the 300-line warning threshold", () => {
  assert.ok(read(REPO, "scripts/latest.mjs").trimEnd().split("\n").length < 300);
});

function fixture({
  cache, version, beforeFetch = "", kit = "0.7.1", profile,
  registryBody = version === undefined ? undefined : { version }, registryStatus = 200,
  useProjectScript = false, planOffline = false, changelogAvailable = true,
} = {}) {
  const dir = project({ kit, profile, stack: "- **Level:** full\n" });
  const home = tmp("onrails-back-home-");
  const preload = join(home, "registry.mjs");
  if (cache !== undefined) put(home, CACHE, typeof cache === "string" ? cache : JSON.stringify(cache));
  put(dir, "prs.json", "[]");
  put(dir, "issues.json", "[]");
  put(home, "registry.mjs", `import { appendFileSync } from "node:fs";
${beforeFetch}
globalThis.fetch = async (url) => {
  appendFileSync(new URL("requests", import.meta.url), url + "\\n");
  if (url === ${JSON.stringify(CHANGELOG)}) return { ok: ${changelogAvailable}, text: async () => "" };
  const body = ${JSON.stringify(registryBody)};
  if (body === undefined || (${planOffline} && process.argv[2] === "plan")) throw new TypeError("simulated registry outage");
  return new Response(JSON.stringify(body), { status: ${registryStatus} });
};
`);
  const env = safeEnv({
    HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CLAUDE_CODE_PLUGIN_CACHE_DIR: "", CLAUDE_PROJECT_DIR: dir, ONRAILS_NOW: NOW,
    ONRAILS_REGISTRY: "https://registry.invalid", ONRAILS_CHANGELOG_URL: CHANGELOG,
  });
  const command = (...args) => capture(process.execPath, ["--import", preload, join(useProjectScript ? dir : REPO, SCRIPT), ...args], dir, env);
  const readHome = (name) => exists(home, name) ? read(home, name) : undefined;
  return { dir, home, command, readHome };
}

// Plan results, request counts and cache bytes were recorded with cf690c08's line followed by its plan.
function check({ command, readHome }, { line, plan = NONE, status = 0, cache, requests = [] }) {
  const notice = command("line", "--report-unavailable");
  const afterLine = readHome(CACHE);
  const decision = command("plan", "--prs", "prs.json", "--issues", "issues.json");
  assert.deepEqual(notice, { status: 0, stdout: line ? `${line}\n` : "", stderr: "" });
  assert.deepEqual(decision, { status, stdout: plan, stderr: "" });
  assert.equal(afterLine, cache, "cache after line");
  assert.equal(readHome(CACHE), cache, "cache after plan");
  assert.deepEqual(readHome("requests")?.trimEnd().split("\n") ?? [], requests);
}

test("#1136: line caches the release before loading a missing formatter", () => {
  check(fixture({ version: "0.8.0", useProjectScript: true, planOffline: true }), {
    line: "", plan: minorUpdate("0.8.0"), cache: nextCache("0.8.0", false), requests: [REGISTRY, CHANGELOG],
  });
  check(fixture({ useProjectScript: true }), { line: OUTAGE, cache: nextCache(null), requests: [REGISTRY] });
  const cache = JSON.stringify({ checkedAt: NOW, latest: "0.8.0" });
  const broken = fixture({ cache, useProjectScript: true });
  put(broken.dir, join(dirname(SCRIPT), "latest-report.mjs"), 'throw new Error("simulated import failure");\n');
  check(broken, { line: `${UNKNOWN} Last known release: onRails 0.8.0.`, plan: minorUpdate("0.8.0"), cache });
});

test("AC-1136-1: an npm outage reports the last known release when available", () => {
  check(fixture(), { line: OUTAGE, cache: nextCache(null), requests: [REGISTRY] });
  const cache = { checkedAt: CHECKED, latest: "0.7.1", breaking: false };
  check(fixture({ cache }), {
    line: `${OUTAGE} Last known release: onRails 0.7.1.`, cache: nextCache("0.7.1", false), requests: [REGISTRY],
  });
  // Identical cache bytes and registry requests can come from a successful check of the same version.
  check(fixture({ cache, version: "0.7.1" }), { line: "", cache: nextCache("0.7.1", false), requests: [REGISTRY] });
  const marked = JSON.stringify({ ...cache, checkedAt: NOW, unavailable: true });
  check(fixture({ cache: marked }), { line: `${OUTAGE} Last known release: onRails 0.7.1.`, cache: marked });
  check(fixture({ profile: '[updates]\ncheck = "off"\n' }), { line: "" });
  assert.match(read(REPO, ".agents/skills/back/SKILL.md"), /node \.agents\/skills\/update\/scripts\/latest\.mjs line --report-unavailable`/);
});

test("AC-1136-2: bad cached releases and formatting errors leave the outage visible", () => {
  const limit = `0.8.${"1".repeat(60)}`;
  for (const [latest, status, plan] of [
    [["0.8.0"], 1, ""], [{ toString: null }, 1, ""], [true, 0, NONE], [123, 0, NONE],
    ["0.8.0-beta", 0, NONE], ["0.8.0\n", 0, NONE], ["0.8.0\nforged line", 0, NONE],
    [limit + "1", 0, minorUpdate(limit + "1")],
  ]) {
    check(fixture({ cache: { checkedAt: CHECKED, latest } }), {
      line: OUTAGE, status, plan, cache: nextCache(latest), requests: [REGISTRY],
    });
  }
  check(fixture({ cache: "{broken JSON" }), { line: OUTAGE, cache: nextCache(null), requests: [REGISTRY] });
  const known = fixture({ cache: { checkedAt: CHECKED, latest: limit }, kit: null });
  check(known, { line: `${OUTAGE} Last known release: onRails ${limit}.`, cache: nextCache(limit), requests: [REGISTRY] });
  const unreadablePlugins = fixture({ cache: { checkedAt: CHECKED, latest: "0.8.0" } });
  put(unreadablePlugins.home, ".codex/plugins/cache/onrails/or", "not a directory\n");
  check(unreadablePlugins, {
    line: `${OUTAGE} Last known release: onRails 0.8.0.`, plan: minorUpdate("0.8.0"), cache: nextCache("0.8.0"), requests: [REGISTRY],
  });
});

test("AC-1136-3: fresh caches without an outage marker have an unknown outcome", () => {
  for (const [values, line, status = 0, plan = NONE] of [
    [{ latest: "0.7.1" }, `${UNKNOWN} Last known release: onRails 0.7.1.`],
    [{ latest: null }, UNKNOWN],
    [{ latest: "0.7.1", unavailable: "false" }, `${UNKNOWN} Last known release: onRails 0.7.1.`],
    [{ latest: ["0.7.1"], unavailable: false }, UNKNOWN, 1, ""],
    [{ latest: "0.7.1", unavailable: false }, ""],
    [{ latest: "0.8.0", unavailable: false }, NEWER, 0, minorUpdate("0.8.0")],
  ]) {
    const cache = JSON.stringify({ checkedAt: NOW, ...values });
    check(fixture({ cache }), { line, status, plan, cache });
  }
});

test("#1136: an array timestamp uses main's freshness decision", () => {
  const cache = JSON.stringify({ checkedAt: [NOW], latest: "0.8.0", unavailable: true });
  check(fixture({ cache }), { line: `${NEWER} ${OUTAGE}`, plan: minorUpdate("0.8.0"), cache });
});

test("#1136: an unreadable timestamp leaves the outcome unknown and plan's error intact", () => {
  const cache = JSON.stringify({ checkedAt: { toString: null }, latest: "0.7.1" });
  check(fixture({ cache }), { line: `${UNKNOWN} Last known release: onRails 0.7.1.`, status: 1, plan: "", cache });
});

test("#1136: a freshly fetched oversized version announces the update without printing the version", () => {
  const version = `0.8.${"1".repeat(61)}`;
  check(fixture({ version }), { line: UNNAMED_UPDATE, plan: minorUpdate(version), cache: nextCache(version, false), requests: [REGISTRY, CHANGELOG] });
});

test("#1136: a fresh clean cache announces an oversized newer version without printing it", () => {
  const latest = `0.8.${"1".repeat(61)}`;
  const cache = JSON.stringify({ checkedAt: NOW, latest, unavailable: false });
  check(fixture({ cache }), { line: UNNAMED_UPDATE, plan: minorUpdate(latest), cache });
  check(fixture({ kit: latest, cache }), { line: "", cache });
});

function failNoticeJoin(part) {
  return `const join = Array.prototype.join;
Array.prototype.join = function (separator) {
  if (this.includes(${JSON.stringify(part)})) {
    appendFileSync(new URL("format-errors", import.meta.url), "failed\\n");
    throw new RangeError("simulated formatting failure");
  }
  return join.call(this, separator);
};`;
}

test("#1136: an injected formatting error preserves the actual outage, unknown, or clean outcome", () => {
  for (const [marker, part, line] of [
    [true, OUTAGE, `${OUTAGE} Last known release: onRails 0.8.0.`],
    [undefined, UNKNOWN, `${UNKNOWN} Last known release: onRails 0.8.0.`],
    [false, NEWER, ""],
  ]) {
    const cache = JSON.stringify({ checkedAt: NOW, latest: "0.8.0", unavailable: marker });
    const scenario = fixture({ cache, beforeFetch: failNoticeJoin(part) });
    check(scenario, { line, plan: minorUpdate("0.8.0"), cache });
    assert.equal(scenario.readHome("format-errors"), "failed\n");
  }
});

test("#1136: an installed version containing a newline is omitted from the notice", () => {
  const cache = JSON.stringify({ checkedAt: NOW, latest: "0.8.0", unavailable: false });
  const scenario = fixture({ kit: "0.7.1\nforged line", cache });
  put(scenario.home, ".claude/plugins/installed_plugins.json", JSON.stringify({ plugins: { "core@onrails": [{ version: "0.7.1" }] } }));
  check(scenario, { line: "onRails 0.8.0 is out (the Claude Code plugin 0.7.1). Run /update to get it.", cache });
});

test("#1136: an oversized installed kit still triggers an update notice", () => {
  const kit = `0.7.${"1".repeat(61)}`;
  check(fixture({ kit, version: "0.8.0" }), {
    line: "onRails 0.8.0 is out. Run /update to get it.",
    plan: minorUpdate("0.8.0"), cache: nextCache("0.8.0", false), requests: [REGISTRY, CHANGELOG],
  });
});

test("#1136: a non-string registry version is unconfirmed in the notice", () => {
  const cache = { checkedAt: CHECKED, latest: "0.7.1", breaking: false };
  const version = ["0.8.0"];
  const line = `${UNKNOWN} Last known release: onRails 0.7.1.`;
  check(fixture({ cache, version, changelogAvailable: false }), {
    line, status: 1, plan: "", cache: nextCache(version), requests: [REGISTRY, CHANGELOG],
  });
  check(fixture({ cache, version }), { line, cache: nextCache("0.7.1", false), requests: [REGISTRY, CHANGELOG] });
  check(fixture({ cache, version: 8 }), { line, cache: nextCache("0.7.1", false), requests: [REGISTRY] });
});

for (const [description, registryBody, registryStatus] of [
  ["an empty npm object", {}, 200],
  ["a null npm reply", null, 200],
  ["an invalid npm version", { version: "0.8.0-beta" }, 200],
  ["an npm error response", {}, 503],
]) {
  test(`#1136: ${description} leaves the check unconfirmed and keeps the last known release`, () => {
    const cache = { checkedAt: CHECKED, latest: "0.7.1", breaking: false };
    check(fixture({ cache, registryBody, registryStatus }), {
      line: `${UNKNOWN} Last known release: onRails 0.7.1.`, cache: nextCache("0.7.1", false), requests: [REGISTRY],
    });
  });
}
