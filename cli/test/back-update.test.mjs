import assert from "node:assert/strict";
import { readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { capture } from "./agent-identity-fakes.mjs";
import { exists, put, read, safeEnv, tmp } from "./helpers.mjs";
import { project, SCRIPT } from "./latest-fakes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const BASELINE = new URL("fixtures/back-update-main.json", import.meta.url);
const CACHE = ".onrails/latest.json";
const NOW = "2026-11-30T09:00:00.000Z";
const STALE = "2026-11-28T09:00:00.000Z";
const REGISTRY = "https://registry.invalid/onrails/latest";
const CHANGELOG = "https://registry.invalid/CHANGELOG.md";
const OUTAGE = "onRails update check: could not reach npm for the latest version.";
const UNKNOWN = "onRails update check: the cached npm check outcome is unknown.";
const UNCONFIRMED = "onRails update check: npm did not confirm a release.";
const UPDATE = "onRails 0.8.0 is out (this repo has 0.7.1). Run /update to get it.";
const UNNAMED = "A newer onRails release is available.";
const KNOWN = "Last known release: onRails 0.8.0.";
const LIMIT = `0.8.${"1".repeat(60)}`;
const LONG = `${LIMIT}1`;
const REPORT = join(dirname(SCRIPT), "latest-report.mjs");
// From the repo root on POSIX, regenerate every case with:
// ONRAILS_BACK_UPDATE_BASE=b21799bb167279c4f23e873053314af08921dfd6 node --test cli/test/back-update.test.mjs
const baselineCommit = process.env.ONRAILS_BACK_UPDATE_BASE;
const baselineSource = baselineCommit && capture("git", ["show", `${baselineCommit}:${SCRIPT}`], REPO, safeEnv());
const baselineCases = baselineSource ? {} : JSON.parse(readFileSync(BASELINE, "utf8")).cases;
if (baselineSource) {
  assert.equal(baselineSource.status, 0, baselineSource.stderr);
  after(() => {
    const rows = Object.entries(baselineCases).map(([name, pairs]) => `    ${JSON.stringify(name)}: ${JSON.stringify(pairs)}`);
    writeFileSync(BASELINE, `{"commit":${JSON.stringify(baselineCommit)},"cases":{\n${rows.join(",\n")}\n}}\n`);
  });
}
const fresh = (entry = {}) => ({ checkedAt: NOW, latest: "0.8.0", ...entry });
const stale = (entry = {}) => ({ ...fresh(entry), checkedAt: STALE });

function fixture({ cache, version, body = version === undefined ? undefined : JSON.stringify({ version }), status = 200,
  hang, kit, profile, changelog = "", planOffline, beforeFetch = "", files = {}, report, repeat = false, flag = true,
  fifoManifest, rootArg }, baseline) {
  const projectDir = project({ kit, profile, stack: "- **Level:** full\n" });
  const dir = rootArg ? join(tmp("onrails-back-root-"), rootArg) : projectDir;
  if (rootArg) renameSync(projectDir, dir);
  const home = tmp("onrails-back-home-");
  if (baseline) put(dir, SCRIPT, baselineSource.stdout);
  else if (report !== null && exists(REPO, "scripts/latest-report.mjs")) put(dir, REPORT, report ?? read(REPO, "scripts/latest-report.mjs"));
  if (cache !== undefined) put(home, CACHE, typeof cache === "string" ? cache : JSON.stringify(cache));
  for (const [path, text] of Object.entries(files)) put(home, path, text);
  put(dir, "prs.json", "[]");
  put(dir, "issues.json", "[]");
  put(home, "registry.mjs", `import { appendFileSync } from "node:fs";
${beforeFetch}
${hang ? 'AbortSignal.timeout = () => { const c = new AbortController(); setImmediate(() => c.abort(new DOMException("test timeout", "TimeoutError"))); return c.signal; };' : ""}
const waitForTimeout = (signal) => new Promise((resolve, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
});
globalThis.fetch = async (url, { signal }) => {
  appendFileSync(new URL("requests", import.meta.url), url + "\\n");
  if (url === ${JSON.stringify(CHANGELOG)}) return { ok: ${changelog !== null}, text: async () => ${JSON.stringify(changelog)} };
  if (url !== ${JSON.stringify(REGISTRY)}) throw new Error("unexpected request");
  if (${hang === "headers"}) return waitForTimeout(signal);
  if (${hang === "body"}) return new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('{"version":'));
    signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
  } }));
  const body = ${Buffer.isBuffer(body) ? `Buffer.from(${JSON.stringify([...body])})` : JSON.stringify(body)};
  if (body === undefined || (${Boolean(planOffline)} && process.argv[2] === "plan")) throw new TypeError("simulated registry outage");
  return new Response(${status === 204 ? "null" : "body"}, { status: ${status} });
};
`);
  const env = safeEnv({
    HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CLAUDE_CODE_PLUGIN_CACHE_DIR: "", CLAUDE_PROJECT_DIR: dir, ONRAILS_NOW: NOW,
    ONRAILS_REGISTRY: "https://registry.invalid", ONRAILS_CHANGELOG_URL: CHANGELOG,
  });
  const command = (args, cwd = dir) => capture(process.execPath, ["--import", join(home, "registry.mjs"), join(dir, SCRIPT), ...args], cwd, env);
  const bytes = (path) => exists(home, path) ? readFileSync(join(home, path)) : undefined;
  const pair = () => {
    if (fifoManifest) {
      const fifo = capture("mkfifo", ["manifest-pipe"], dir, env);
      assert.equal(fifo.status, 0, fifo.stderr);
      rmSync(join(dir, ".onrails.json"));
      symlinkSync("manifest-pipe", join(dir, ".onrails.json"));
    }
    const line = command(["line", ...(flag ? ["--report-unavailable"] : []), ...(rootArg ? ["--root", rootArg] : [])], rootArg ? dirname(dir) : dir);
    if (fifoManifest) {
      // Plan always reads the kit version, so put back its regular manifest.
      rmSync(join(dir, ".onrails.json"));
      put(dir, ".onrails.json", JSON.stringify({ kitVersion: kit ?? "0.7.1" }));
    }
    const afterLine = bytes(CACHE);
    const plan = command(["plan", "--prs", "prs.json", "--issues", "issues.json"]);
    return { line, plan, afterLine, afterPlan: bytes(CACHE), requests: bytes("requests"), formatErrors: bytes("format-errors") };
  };
  return repeat ? [pair(), pair()] : [pair()];
}

function check({ name }, input, expected, requests, formatError = false) {
  if (baselineSource) {
    baselineCases[name] = fixture(input, true).map(({ plan, afterLine, afterPlan, requests }) => ({
      plan, afterLine: afterLine?.toString("base64"), afterPlan: afterPlan?.toString("base64"), requests: requests?.toString("base64"),
    }));
    return;
  }
  const baseline = baselineCases[name];
  assert.ok(baseline, `Missing main baseline for ${name}`);
  const actual = fixture(input, false);
  const lines = input.repeat ? expected : [expected];
  const bytes = (base64) => base64 === undefined ? undefined : Buffer.from(base64, "base64");
  assert.equal(actual.length, baseline.length);
  for (const [index, result] of actual.entries()) {
    assert.deepEqual(result.plan, baseline[index].plan, "plan exit code, stdout and stderr");
    assert.deepEqual(result.afterLine, bytes(baseline[index].afterLine), "cache bytes immediately after line");
    assert.deepEqual(result.afterPlan, bytes(baseline[index].afterPlan), "cache bytes after plan");
    assert.deepEqual(result.requests, bytes(baseline[index].requests), "requests made by line and plan");
    assert.equal(result.requests?.toString() ?? "", requests.map((url) => `${url}\n`).join(""));
    assert.deepEqual(result.line, { status: 0, stdout: lines[index] ? `${lines[index]}\n` : "", stderr: "" });
    assert.equal(result.formatErrors?.toString(), formatError ? "failed\n" : undefined);
  }
}

const rows = [
  ["AC-1136-1: fresh marked outage", { cache: fresh({ unavailable: true }) }, `${OUTAGE} ${KNOWN} ${UPDATE}`, []],
  ["AC-1136-3: fresh legacy cache", { cache: fresh() }, `${UNKNOWN} ${KNOWN} ${UPDATE}`, []],
  ["fresh clean cache", { cache: fresh({ unavailable: false }) }, UPDATE, []],
  ["AC-1136-1: failed request", { cache: stale() }, `${OUTAGE} ${KNOWN} ${UPDATE}`, [REGISTRY]],
  ["confirmed reply", { cache: stale({ unavailable: true }), version: "0.8.0" }, UPDATE, [REGISTRY, CHANGELOG]],
  ["unconfirmed reply", { cache: stale(), body: "{}" }, `${UNCONFIRMED} ${KNOWN} ${UPDATE}`, [REGISTRY]],
];
for (const [name, input, line, requests] of rows) {
  test(`${name} (#1136 table row)`, (t) => check(t, input, line, requests));
}

const noRequests = [];
const registry = [REGISTRY];
const both = [REGISTRY, CHANGELOG];
const badPlugins = { ".codex/plugins/cache/onrails/or": "not a directory\n" };
const claude = (version) => ({ ".claude/plugins/installed_plugins.json": JSON.stringify({ plugins: { "core@onrails": [{ version }] } }) });
const lastKnown = (version) => `Last known release: onRails ${version}.`;
const older = "0.7.1";
const notices = [OUTAGE, UNKNOWN, UNCONFIRMED];
const failNoticeJoin = (part) => `const join = Array.prototype.join;
Array.prototype.join = function (separator) {
  if (this.includes(${JSON.stringify(part)})) {
    appendFileSync(new URL("format-errors", import.meta.url), "failed\\n");
    throw new RangeError("simulated formatting failure");
  }
  return join.call(this, separator);
};`;

const cacheCases = [
  ["AC-1136-1: marked array timestamp keeps main's freshness", { cache: fresh({ checkedAt: [NOW], unavailable: true }) }, `${OUTAGE} ${KNOWN} ${UPDATE}`],
  ["marked cache without a release", { cache: fresh({ latest: null, unavailable: true }) }, OUTAGE],
  ["marked cache with an oversized release", { cache: fresh({ latest: LONG, unavailable: true }) }, `${OUTAGE} ${UNNAMED}`],
  ["marked cache with a bad version", { cache: fresh({ latest: ["0.8.0"], unavailable: true }) }, OUTAGE],
  ["AC-1136-3: string marker is still unknown", { cache: fresh({ latest: older, unavailable: "false" }) }, `${UNKNOWN} ${lastKnown(older)}`],
  ["legacy cache with an older release", { cache: fresh({ latest: older }) }, `${UNKNOWN} ${lastKnown(older)}`],
  ["legacy cache with no release", { cache: fresh({ latest: null }) }, UNKNOWN],
  ["legacy cache with an oversized release", { cache: fresh({ latest: LONG }) }, `${UNKNOWN} ${UNNAMED}`],
  ["legacy cache whose timestamp cannot be read", { cache: fresh({ checkedAt: { toString: null }, latest: older }) }, `${UNKNOWN} ${lastKnown(older)}`],
  ["outage marker with an unreadable timestamp cannot establish freshness", { cache: fresh({ checkedAt: { toString: null }, unavailable: true }) }, `${UNKNOWN} ${KNOWN} ${UPDATE}`],
  ["clean cache with a typed invalid release", { cache: fresh({ latest: [older], unavailable: false }) }, ""],
  ["clean cache at the installed release", { cache: fresh({ latest: older, unavailable: false }) }, ""],
  ["clean cache with an oversized newer release", { cache: fresh({ latest: LONG, unavailable: false }) }, UNNAMED],
  ["clean cache at the same oversized release", { cache: fresh({ latest: LONG, unavailable: false }), kit: LONG }, ""],
  ["weekly check honors a two-day-old marked cache", { cache: stale({ unavailable: true }), profile: '[updates]\ncheck = "weekly"\n' }, `${OUTAGE} ${KNOWN} ${UPDATE}`],
  ["AC-1136-1: disabled checks stay quiet", { cache: fresh({ unavailable: true }), profile: '[updates]\ncheck = "off"\n' }, ""],
];
for (const [name, input, expected] of cacheCases) {
  test(`#1136: ${name}`, (t) => check(t, input, expected, noRequests));
}

const failedCases = [
  ["no cache and no reply", {}, OUTAGE],
  ["older release in cache", { cache: stale({ latest: older, breaking: false }) }, `${OUTAGE} ${lastKnown(older)}`],
  ["stale clean marker with HTTP 502", { status: 502, version: "0.8.0", cache: stale({ unavailable: false }) }, `${OUTAGE} ${KNOWN} ${UPDATE}`],
  ["HTTP 503 with valid JSON", { status: 503, body: "{}" }, OUTAGE],
  ["HTTP 503 with a valid version in its error body", { status: 503, version: "0.8.0" }, OUTAGE],
  ["HTTP 404", { status: 404, version: "0.8.0" }, OUTAGE],
  ["HTTP 204 with an empty body", { status: 204, body: "" }, OUTAGE],
  ["invalid 2xx JSON", { body: '<html>proxy error</html>', cache: stale() }, `${OUTAGE} ${KNOWN} ${UPDATE}`],
  ["empty 2xx body", { body: "" }, OUTAGE],
  ["timeout before headers", { hang: "headers" }, OUTAGE],
  ["timeout mid-body", { cache: stale(), hang: "body" }, `${OUTAGE} ${KNOWN} ${UPDATE}`],
  ["broken cache JSON", { cache: "{broken JSON" }, OUTAGE],
  ["64-character last known release", { cache: stale({ latest: LIMIT }), kit: null }, `${OUTAGE} ${lastKnown(LIMIT)}`],
  ["65-character last known release with no installed version", { cache: stale({ latest: LONG }), kit: null }, OUTAGE],
  ["oversized cached update", { cache: stale({ latest: LONG }) }, `${OUTAGE} ${UNNAMED}`],
  ["older oversized cached release", { cache: stale({ latest: LONG }), kit: "0.9.0" }, OUTAGE],
  ["unreadable installed plugin directory", { cache: stale(), files: badPlugins }, `${OUTAGE} ${KNOWN}`],
  ["unformattable installed kit", { cache: stale(), kit: { toString: null } }, `${OUTAGE} ${KNOWN}`],
  ["cached breaking warning", { cache: stale({ breaking: true }) }, `${OUTAGE} ${KNOWN} onRails 0.8.0 is out (this repo has 0.7.1) and its changelog has a Breaking section: https://github.com/jsmigendevelopment/onrails/blob/main/CHANGELOG.md. Run /update to get it.`],
  ...[["0.8.0"], { toString: null }, true, 123, null, "0.8", "0.8.0-beta", "0.8.0\n", "0.8.0\nforged line"]
    .map((latest) => [`invalid cached release ${JSON.stringify(latest)}`, { cache: stale({ latest }) }, OUTAGE]),
];
for (const [name, input, expected] of failedCases) {
  test(`AC-1136-2: ${name}`, (t) => check(t, input, expected, registry));
}
test("AC-1136-2: outage without a usable release skips a manifest linked to a FIFO", { skip: process.platform === "win32" }, (t) => {
  check(t, { fifoManifest: true }, OUTAGE, registry);
});
test("AC-1136-2: invalid UTF-8 in an HTTP 200 reply reports the failed row", (t) => {
  const body = Buffer.concat([Buffer.from('{"version":"0.8.0","description":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  check(t, { body }, OUTAGE, both);
});

const confirmedCases = [
  ["same result bytes as a failed check", { cache: stale({ latest: older, breaking: false }), version: older }, "", registry],
  ["older valid reply replaces a newer stale cache entry", { cache: stale(), version: "0.7.0" }, "", both],
  ["64-character release", { version: LIMIT }, `onRails ${LIMIT} is out (this repo has 0.7.1). Run /update to get it.`, both],
  ["65-character release", { version: LONG }, UNNAMED, both],
  ["older oversized reply", { version: LONG, kit: "0.9.0" }, "", both],
  ["changelog unavailable", { version: "0.8.0", changelog: null }, UPDATE, both],
  ["oversized installed kit is compared", { version: "0.8.0", kit: `0.7.${"1".repeat(61)}` }, "onRails 0.8.0 is out. Run /update to get it.", both],
  ["malformed installed kit is omitted", { cache: fresh({ unavailable: false }), kit: "0.7.1\nforged line", files: claude(older) },
    "onRails 0.8.0 is out (the Claude Code plugin 0.7.1). Run /update to get it.", noRequests],
  ["oversized installed plugin is compared", { version: "0.8.0", kit: null, files: claude(`0.7.${"1".repeat(61)}`) },
    "onRails 0.8.0 is out. Run /update to get it.", both],
  ["64-character installed plugin is printed", { version: "0.8.0", kit: null, files: claude(`0.7.${"1".repeat(60)}`) },
    `onRails 0.8.0 is out (the Claude Code plugin 0.7.${"1".repeat(60)}). Run /update to get it.`, both],
];
for (const [name, input, expected, requests] of confirmedCases) {
  test(`#1136: ${name}`, (t) => check(t, input, expected, requests));
}
test("#1136: a confirmed reply uses the cached release after the changelog regex fails", (t) => {
  check(t, { kit: "0.8.0", cache: stale({ latest: "0.9.0" }), version: `0.7.${"1".repeat(100_000)}` },
    "onRails 0.9.0 is out (this repo has 0.8.0). Run /update to get it.", both);
});

for (const body of ["{}", "null", "[]", '"0.8.0"', '{"version":null}', '{"version":true}', '{"version":8}',
  '{"version":{}}', '{"version":{"toString":null}}', '{"version":"0.8.0-beta"}', '{"version":"0.8.0\\n"}']) {
  test(`#1136: parsed body ${body} cannot confirm a release`, (t) => {
    check(t, { cache: stale({ latest: older, breaking: false }), body }, `${UNCONFIRMED} ${lastKnown(older)}`, registry);
  });
}
for (const changelog of ["", null]) {
  test(`#1136: typed registry version is unconfirmed with changelog ${JSON.stringify(changelog)}`, (t) => {
    check(t, { cache: stale({ latest: older, breaking: false }), version: ["0.8.0"], changelog },
      `${UNCONFIRMED} ${lastKnown(older)}`, both);
  });
}
test("#1136: an unconfirmed reply uses the previous oversized release for the update decision", (t) => {
  check(t, { cache: stale({ latest: LONG }), body: "{}" }, `${UNCONFIRMED} ${UNNAMED}`, registry);
});
test("#1136: an unconfirmed reply without a usable cache still prints a notice", (t) => {
  check(t, { cache: stale({ latest: ["0.8.0"] }), body: "{}" }, UNCONFIRMED, registry);
});

for (const [index, [, input, , requests]] of rows.entries()) {
  const notes = [OUTAGE, UNKNOWN, "", OUTAGE, "", UNCONFIRMED];
  const part = notes[index] || UPDATE;
  const fallback = notes[index] ? `${notes[index]} ${KNOWN}` : "";
  test(`#1136: formatting failure in table row ${index + 1} keeps its fixed line`, (t) => {
    check(t, { ...input, beforeFetch: failNoticeJoin(part) }, fallback, requests, true);
  });
}
for (const note of notices) {
  test(`#1136: ${note} survives a formatting failure without a cached release`, (t) => {
    const input = note === UNKNOWN ? { cache: fresh({ latest: null }) } : note === OUTAGE ? {} : { body: "{}" };
    check(t, { ...input, beforeFetch: failNoticeJoin(note) }, note, note === UNKNOWN ? noRequests : registry, true);
  });
}
test("#1136: a missing formatter cannot stop a successful check from populating the cache", (t) => {
  check(t, { version: "0.8.0", report: null, planOffline: true }, "", both);
});
test("#1136: a missing formatter leaves the outage visible", (t) => {
  check(t, { report: null }, OUTAGE, registry);
});
test("#1136: a formatter import error keeps a legacy cache's unknown notice", (t) => {
  check(t, { cache: fresh(), report: 'throw new Error("simulated import failure");\n' }, `${UNKNOWN} ${KNOWN}`, noRequests);
});
test("#1136: a failed refresh becomes an unknown cached outcome on the next line", (t) => {
  check(t, { cache: stale({ latest: older }), repeat: true }, [`${OUTAGE} ${lastKnown(older)}`, `${UNKNOWN} ${lastKnown(older)}`], registry);
});
test("#1136: plain line stays quiet on an outage", (t) => {
  check(t, { flag: false, repeat: true }, ["", ""], registry);
});
test("#1136: a root directory named --report-unavailable is consumed as an option value", (t) => {
  check(t, { flag: false, rootArg: "--report-unavailable" }, "", registry);
});
test("#1136: comparison tests run without the baseline commit", { skip: Boolean(baselineSource) }, () => {
  const env = safeEnv({ GIT_DIR: join(tmp("onrails-back-no-history-"), ".git") });
  delete env.NODE_TEST_CONTEXT;
  const result = capture(process.execPath, ["--test-name-pattern", "fresh marked outage", fileURLToPath(import.meta.url)], REPO, env);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /fresh marked outage/);
});
test("#1136: /back requests the report and latest.mjs stays under 300 lines", () => {
  assert.match(read(REPO, ".agents/skills/back/SKILL.md"), /node \.agents\/skills\/update\/scripts\/latest\.mjs line --report-unavailable`/);
  assert.ok(read(REPO, "scripts/latest.mjs").trimEnd().split("\n").length < 300);
});
