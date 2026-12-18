// #2363: the permission mode a session the kit starts runs in, the prompt-wait record its Notification hook keeps,
// and the sweep's report of a session stalled on a permission prompt. Times are written out, not computed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchArgs, sessionMode } from "../../.agents/skills/coordinate/scripts/session-mode.mjs";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/session-mode.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const stack = (level) => `# Stack\n\n## Automation level\n\n- **Level:** ${level}  <!-- recommended | full | hands-on | custom -->\n`;
const sessions = (mode) => `[sessions]\nprefer = "local"\npermission_mode = "${mode}"\n`;
const FORBIDDEN = /bypassPermissions|dangerously|--allowedTools|--allowed-tools|--settings|--add-dir/;

/** A project folder with docs/stack.md and, if given, docs/profile.toml, a home for the board, and a runner. */
function project({ level = "full", profile = null } = {}) {
  const dir = tmp("onrails-session-mode-"), home = tmp("onrails-session-mode-home-");
  mkdirSync(join(dir, "docs"));
  if (level !== null) writeFileSync(join(dir, "docs", "stack.md"), stack(level));
  if (profile !== null) writeFileSync(join(dir, "docs", "profile.toml"), profile);
  const run = (args, { env = {}, input, now = "2026-12-18T10:00:00Z" } = {}) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--project", "app"], {
      cwd: dir, encoding: "utf8", input,
      env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, ...env }),
    });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  return { dir, run };
}

test("AC-2363-1: WHEN the level is Hands-on THEN a kit-started session gets no mode flag and keeps the person's own mode", () => {
  assert.deepEqual(sessionMode({ stack: stack("hands-on"), profile: null }), "own");
  assert.deepEqual(sessionMode({ stack: stack("hands-on"), profile: sessions("auto") }), "own");
  assert.deepEqual(launchArgs("own"), []);
  const { run } = project({ level: "hands-on" });
  assert.deepEqual(run(["args"]), { code: 0, out: "", err: "" });
  assert.equal(run(["mode"]).out, "own");
});

test("AC-2363-1: WHEN the level is custom, missing or unreadable THEN no mode flag is passed", () => {
  assert.equal(sessionMode({ stack: stack("custom"), profile: null }), "own");
  assert.equal(sessionMode({ stack: "# Stack\n", profile: null }), "own");
  assert.equal(sessionMode({ stack: null, profile: null }), "own");
  assert.equal(project({ level: null }).run(["args"]).out, "");
});

test("AC-2363-2: WHEN the level is Full or Recommended THEN a kit-started session starts in auto", () => {
  for (const level of ["full", "recommended", "Full"]) {
    assert.equal(sessionMode({ stack: stack(level), profile: null }), "auto");
    const { run } = project({ level });
    assert.deepEqual(run(["args"]), { code: 0, out: "--permission-mode auto", err: "" });
    assert.equal(run(["mode"]).out, "auto");
  }
  assert.deepEqual(launchArgs("auto"), ["--permission-mode", "auto"]);
});

test("AC-2363-2: WHEN the profile sets [sessions] permission_mode THEN that opt-out wins over auto", () => {
  for (const mode of ["default", "acceptEdits", "plan", "dontAsk"]) {
    assert.equal(sessionMode({ stack: stack("full"), profile: sessions(mode) }), mode);
    assert.equal(project({ level: "recommended", profile: sessions(mode) }).run(["args"]).out, `--permission-mode ${mode}`);
  }
  assert.equal(sessionMode({ stack: stack("full"), profile: "[sessions]\nprefer = \"cloud\"\n" }), "auto");
});

test("AC-2363-3: WHEN anything asks for bypassPermissions THEN it is refused, so the auto-mode classifier keeps running", () => {
  for (const mode of ["bypassPermissions", "BypassPermissions", "yolo", ""]) {
    assert.throws(() => sessionMode({ stack: stack("full"), profile: sessions(mode) }), /permission_mode/);
    const r = project({ profile: sessions(mode) }).run(["args"]);
    assert.equal(r.code, 2);
    assert.equal(r.out, "", "a refusal prints no flag a launcher could use");
  }
  assert.throws(() => launchArgs("bypassPermissions"), /not a mode/);
  assert.throws(() => sessionMode({ stack: stack("full"), profile: "[sessions\n" }), /profile/);
});

test("AC-2363-4: WHEN the kit starts a session THEN its flags grant nothing beyond the mode: no tool list, settings or folder", () => {
  for (const mode of ["own", "auto", "default", "acceptEdits", "plan", "dontAsk"]) {
    assert.doesNotMatch(launchArgs(mode).join(" "), FORBIDDEN);
  }
  assert.doesNotMatch(project().run(["args"]).out, FORBIDDEN);
});

const PROMPT = (transcript) => JSON.stringify({
  hook_event_name: "Notification", notification_type: "permission_prompt", session_id: "s-1",
  transcript_path: transcript, cwd: "/work/app", message: "Claude needs your permission to use Bash",
});

/** A transcript file last written at `iso`. */
function transcript(dir, iso) {
  const file = join(dir, "t.jsonl");
  writeFileSync(file, "{}\n");
  const t = new Date(iso);
  utimesSync(file, t, t);
  return file;
}

test("AC-2363-5: WHEN a session the person started by hand waits on a prompt THEN nothing is recorded or reported", () => {
  const { dir, run } = project();
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  assert.equal(run(["hook"], { input: PROMPT(file) }).code, 0);
  assert.deepEqual(run(["stalled"], { now: "2026-12-18T10:30:00Z" }), { code: 0, out: "", err: "" });
});

const KIT = { ONRAILS_SESSION_MODE: "auto", ONRAILS_SESSION_LINK: "https://github.com/acme/app/issues/7" };

test("AC-2: WHEN a kit-started session has waited on a permission prompt for 10 minutes THEN the sweep reports it stalled with its link", () => {
  const { dir, run } = project();
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  assert.equal(run(["hook"], { env: KIT, input: PROMPT(file) }).code, 0);
  assert.deepEqual(run(["stalled"], { now: "2026-12-18T10:09:59Z" }), { code: 0, out: "", err: "" });
  const r = run(["stalled"], { now: "2026-12-18T10:10:00Z" });
  assert.equal(r.code, 1);
  assert.equal(r.out, "stalled · s-1 · https://github.com/acme/app/issues/7 · waiting on a permission prompt since 2026-12-18 10:00 UTC · mode auto");
});

test("AC-2: WHEN the session moved on after the prompt THEN it is not stalled", () => {
  const { dir, run } = project();
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  run(["hook"], { env: KIT, input: PROMPT(file) });
  transcript(dir, "2026-12-18T10:02:00Z");
  assert.deepEqual(run(["stalled"], { now: "2026-12-18T10:20:00Z" }), { code: 0, out: "", err: "" });
});

test("AC-2: WHEN the notification is not a permission prompt THEN nothing is recorded", () => {
  const { dir, run } = project();
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  const idle = JSON.stringify({ ...JSON.parse(PROMPT(file)), notification_type: "idle_prompt" });
  run(["hook"], { env: KIT, input: idle });
  assert.equal(run(["stalled"], { now: "2026-12-18T10:30:00Z" }).out, "");
});

test("AC-2: WHEN the link is not a web address THEN the report says so instead of printing it", () => {
  const { dir, run } = project();
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  run(["hook"], { env: { ...KIT, ONRAILS_SESSION_LINK: "javascript:alert(1)" }, input: PROMPT(file) });
  assert.match(run(["stalled"], { now: "2026-12-18T10:30:00Z" }).out, /^stalled · s-1 · no link, folder \/work\/app · /);
});

test("AC-2: WHEN the hook gets input it can't read THEN it exits 0 and never blocks the session", () => {
  const { run } = project();
  assert.equal(run(["hook"], { env: KIT, input: "not json" }).code, 0);
});

const LEDGER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/ledger.mjs", import.meta.url));

test("AC-2363-6: WHEN a session's launch is recorded THEN its row names the mode, and the list shows it", () => {
  const dir = tmp("onrails-session-ledger-"), home = tmp("onrails-session-ledger-home-");
  const ledger = (...args) => spawnSync(process.execPath, [LEDGER, ...args, "--project", "app"], {
    cwd: dir, encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: "2026-12-18T10:00:00Z" }),
  });
  const row = ["add", "job=build #7", "kind=builder", "where=detached", "proof=pr:feat/7-x", "check_by=2026-12-18T12:00Z"];
  const added = ledger(...row, "mode=auto");
  assert.equal(added.status, 0, added.stderr);
  const [listed] = JSON.parse(ledger("list", "--json").stdout);
  assert.equal(listed.mode, "auto");
  assert.match(ledger("list").stdout, / · mode auto\n$/);
  const bypass = ledger(...row.map((f) => f.replace("#7", "#8").replace("7-x", "8-x")), "mode=bypassPermissions");
  assert.equal(bypass.status, 2);
  assert.match(bypass.stderr, /mode is one of auto, default, acceptEdits, plan, dontAsk, own/);
});

test("AC-2: WHEN Claude Code's Notification hook (notify.mjs) gets a kit-started session's prompt THEN the sweep sees it", () => {
  const dir = tmp("onrails-session-notify-"), home = tmp("onrails-session-notify-home-");
  cpSync(join(REPO, ".agents", "skills"), join(dir, ".agents", "skills"), { recursive: true });
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  const input = JSON.stringify({ ...JSON.parse(PROMPT(file)), cwd: dir });
  const env = (extra) => safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOTIFY_PRINT: "1", ONRAILS_NOW: "2026-12-18T10:00:00Z", ...extra });
  const hand = spawnSync(process.execPath, [join(REPO, ".claude", "hooks", "notify.mjs")], { cwd: dir, input, encoding: "utf8", env: env({}) });
  assert.equal(hand.status, 0, hand.stderr);
  const stalled = () => spawnSync(process.execPath, [SCRIPT, "stalled", "--project", basename(dir)], {
    cwd: dir, encoding: "utf8", env: env({ ONRAILS_NOW: "2026-12-18T10:15:00Z" }),
  });
  assert.equal(stalled().stdout, "", "a session started by hand is never recorded");
  const kit = spawnSync(process.execPath, [join(REPO, ".claude", "hooks", "notify.mjs")], { cwd: dir, input, encoding: "utf8", env: env(KIT) });
  assert.equal(kit.status, 0, kit.stderr);
  assert.match(stalled().stdout, /^stalled · s-1 · https:\/\/github\.com\/acme\/app\/issues\/7 · /);
});

test("AC-2: WHEN the hook's session ID or folder holds a control character THEN the report never prints it", () => {
  const { dir, run } = project();
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  const input = JSON.stringify({ ...JSON.parse(PROMPT(file)), session_id: "s\u001b[2J", cwd: "/w\u0007" });
  run(["hook"], { env: { ...KIT, ONRAILS_SESSION_LINK: "" }, input });
  assert.equal(run(["stalled"], { now: "2026-12-18T10:30:00Z" }).out,
    "stalled · unknown · no link, folder unknown · waiting on a permission prompt since 2026-12-18 10:00 UTC · mode auto");
});
