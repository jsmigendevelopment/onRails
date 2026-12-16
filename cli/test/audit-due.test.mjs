// Tests for when the full-suite audit of main is due (#2264). The clock is ONRAILS_NOW, and the merges are
// real commits in a temp repo, so the first-parent count is the one git gives.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/audit.mjs", import.meta.url));
const STATE = "# State\n\n## Loop\n\n- **Phase:** building\n\n## Waiting on you\n\n";
const NOW = "2026-12-15T12:00:00Z";
const env = (extra) => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", ...extra });

/** A repo with `n` commits after the first, the state file and a runner for the real script. Shas are oldest first. */
function setup(n, stateText = STATE) {
  const dir = tmp("onrails-audit-");
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", env: env() }).stdout.trim();
  git("init", "-q", "-b", "main");
  const shas = [];
  for (let i = 0; i <= n; i++) {
    git("commit", "-q", "--allow-empty", "-m", `c${i}`);
    shas.push(git("rev-parse", "HEAD"));
  }
  const file = join(dir, "state.md");
  writeFileSync(file, stateText);
  const audit = (now, ...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--file", file, "--repo", dir], { encoding: "utf8", env: env({ ONRAILS_NOW: now }) });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  return { shas, audit, text: () => readFileSync(file, "utf8"), write: (t) => writeFileSync(file, t) };
}

const line = (sha, state, started, green = "none") => `${STATE}Last audit: ${sha} · ${state} · started ${started} · green ${green}\n`;

test("AC-2264-1: WHEN 10 merges landed since the last audit started THEN due, exit 0", () => {
  const s = setup(10);
  s.write(line(s.shas[0], "pass", "2026-12-15T11:30:00Z", s.shas[0]));
  const r = s.audit(NOW, "due", "--sha", s.shas[10]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^due: 10 merges/);
});

test("AC-2264-2: WHEN 2 hours passed and main has moved THEN due, exit 0", () => {
  const s = setup(1);
  s.write(line(s.shas[0], "pass", "2026-12-15T10:00:00Z", s.shas[0]));
  const r = s.audit(NOW, "due", "--sha", s.shas[1]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^due: 120 minutes/);
});

test("AC-2264-3: WHEN under 10 merges and under 2 hours THEN not due with the count and the minutes left, exit 1", () => {
  const s = setup(9);
  s.write(line(s.shas[0], "pass", "2026-12-15T10:30:00Z", s.shas[0]));
  const r = s.audit(NOW, "due", "--sha", s.shas[9]);
  assert.deepEqual(r, { code: 1, out: "not due: 9 of 10 merges, 30 minutes left", err: "" });
});

test("AC-2264-4: WHEN main is the last audited sha THEN not due, whatever the time", () => {
  const s = setup(2);
  s.write(line(s.shas[2], "pass", "2026-12-14T00:00:00Z", s.shas[2]));
  const r = s.audit(NOW, "due", "--sha", s.shas[2]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^not due: main is still/);
});

test("AC-2264-5: WHEN the last audit is running and started under 4 hours ago THEN not due and the start time", () => {
  const s = setup(12);
  s.write(line(s.shas[0], "running", "2026-12-15T08:30:00Z"));
  const r = s.audit(NOW, "due", "--sha", s.shas[12]);
  assert.deepEqual(r, { code: 1, out: "not due: an audit is running, started 2026-12-15T08:30:00Z", err: "" });
});

test("AC-2264-6: WHEN the last audit is running and started 4 hours ago or more THEN due, and it looks stuck", () => {
  const s = setup(1);
  s.write(line(s.shas[0], "running", "2026-12-15T08:00:00Z"));
  const r = s.audit(NOW, "due", "--sha", s.shas[1]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^due: .*looks stuck/);
});

test("AC-2264-7: WHEN docs/state.md has no Last audit line THEN due", () => {
  const s = setup(1);
  const r = s.audit(NOW, "due", "--sha", s.shas[1]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^due: no audit has run yet/);
});

test("AC-2264-8: WHEN record --state pass runs THEN only the Last audit line changes, with sha, state, start time and green sha", () => {
  const s = setup(2);
  s.write(line(s.shas[1], "running", "2026-12-15T11:00:00Z", s.shas[0]));
  const before = s.text();
  const r = s.audit(NOW, "record", "--sha", s.shas[1], "--state", "pass");
  assert.equal(r.code, 0);
  const want = `Last audit: ${s.shas[1]} · pass · started 2026-12-15T11:00:00Z · green ${s.shas[1]}`;
  assert.equal(s.text(), before.replace(/^Last audit:.*$/m, want));
  // A first record puts the line after the first heading and keeps the rest.
  const fresh = setup(1);
  fresh.audit(NOW, "record", "--sha", fresh.shas[1], "--state", "running");
  assert.equal(fresh.text(), STATE.replace("# State\n", `# State\n\nLast audit: ${fresh.shas[1]} · running · started ${NOW} · green none\n`));
});

test("AC-2264-9: WHEN record --state fail runs THEN the line keeps the earlier green sha", () => {
  const s = setup(2);
  s.write(line(s.shas[1], "running", "2026-12-15T11:00:00Z", s.shas[0]));
  assert.equal(s.audit(NOW, "record", "--sha", s.shas[1], "--state", "fail").code, 0);
  assert.match(s.text(), new RegExp(`^Last audit: ${s.shas[1]} · fail · started 2026-12-15T11:00:00Z · green ${s.shas[0]}$`, "m"));
});

test("AC-2264-10: WHEN the arguments or the Last audit line can't be read, or other input is given THEN exit 2 with a reason and nothing changes", () => {
  const s = setup(1);
  const garbled = `${STATE}Last audit: soon\n`;
  s.write(garbled);
  const cases = [
    s.audit(NOW, "due", "--sha", s.shas[1]),
    s.audit(NOW, "record", "--sha", s.shas[1], "--state", "pass"),
    s.audit(NOW, "due"),
    s.audit(NOW, "due", "--sha", "not-a-sha"),
    s.audit(NOW, "record", "--sha", s.shas[1], "--state", "done"),
    s.audit(NOW, "due", "--sha", s.shas[1], "--bogus", "x"),
    s.audit(NOW, "sweep"),
    s.audit("yesterday", "due", "--sha", s.shas[1]),
  ];
  for (const r of cases) {
    assert.equal(r.code, 2);
    assert.equal(r.out, "");
    assert.notEqual(r.err, "");
  }
  assert.equal(s.text(), garbled);
});
