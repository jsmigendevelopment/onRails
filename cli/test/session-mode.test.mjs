// #2363: the permission mode a session the kit starts runs in, the prompt-wait record its Notification hook keeps,
// and the sweep's report of a session stalled on a permission prompt. Times are written out, not computed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeStart, launchArgs, sessionMode } from "../../.agents/skills/coordinate/scripts/session-mode.mjs";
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
    const r = spawnSync(process.execPath, [SCRIPT, args[0], "--project", "app", ...args.slice(1)], {
      cwd: dir, encoding: "utf8", input,
      env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, ...env }),
    });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  run.home = home;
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

/** A fake `claude` that writes the flags and the session env it was started with, and the launcher's run. */
function fakeClaude(dir) {
  const bin = join(dir, "bin"), seen = join(dir, "seen.json");
  mkdirSync(bin);
  const keys = ["ONRAILS_SESSION_MODE", "ONRAILS_SESSION_LINK", "ONRAILS_SESSION_PROJECT"];
  writeFileSync(join(bin, "claude"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), env: Object.fromEntries(${JSON.stringify(keys)}.map((k) => [k, process.env[k]])) }));\n`);
  chmodSync(join(bin, "claude"), 0o755);
  return { claude: join(bin, "claude"), seen: () => (existsSync(seen) ? JSON.parse(readFileSync(seen, "utf8")) : null) };
}

const ROW = ["job=build #7", "kind=builder", "where=detached", "proof=pr:feat/7-x", "check_by=2026-12-18T12:00Z"];

test("AC-2363-2, AC-2363-6: WHEN the coordinator launches a builder on Full THEN claude gets the auto flag and the ledger row records it", { skip: process.platform === "win32" }, () => {
  const { dir, run } = project({ level: "full" });
  const { claude, seen } = fakeClaude(dir);
  const r = run(["launch", "--link", KIT.ONRAILS_SESSION_LINK, ...ROW, "--", claude, "-p", "build #7"]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(seen(), {
    args: ["--permission-mode", "auto", "-p", "build #7"],
    env: { ONRAILS_SESSION_MODE: "auto", ONRAILS_SESSION_LINK: KIT.ONRAILS_SESSION_LINK, ONRAILS_SESSION_PROJECT: "app" },
  });
  const listed = spawnSync(process.execPath, [LEDGER, "list", "--json", "--project", "app"], {
    cwd: dir, encoding: "utf8", env: safeEnv({ HOME: run.home, USERPROFILE: run.home, CLAUDE_PROJECT_DIR: "" }),
  });
  const [row] = JSON.parse(listed.stdout);
  assert.equal(row.job, "build #7");
  assert.equal(row.mode, "auto");
  assert.deepEqual(row.attempt, { generation: 1, status: "dispatched" });
});

test("a Claude launch reuses an owner ask and can dispatch its generation only once", { skip: process.platform === "win32" }, () => {
  const { dir, run } = project();
  const { claude, seen } = fakeClaude(dir);
  const ledger = (...args) => spawnSync(process.execPath, [LEDGER, "--project", "app", ...args], {
    cwd: dir, encoding: "utf8", env: safeEnv({ HOME: run.home, USERPROFILE: run.home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: "2026-12-18T10:00:00Z" }),
    input: JSON.stringify({ source: "chat/7", asks: [{
      job: "build #7", owner: "owner", restrictions: ["stay on the PR branch"],
      where: "detached", proof: "pr:feat/7-x", check_by: "2026-12-18T12:00Z",
    }] }),
  });
  const registered = ledger("register");
  assert.equal(registered.status, 0, registered.stderr);
  const [id] = JSON.parse(registered.stdout);
  const launch = ["launch", "--attempt", id, "1", "--", claude];
  assert.equal(run([...launch, "first"]).code, 0);
  const rows = JSON.parse(ledger("list", "--json").stdout);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, id);
  assert.deepEqual(rows[0].restrictions, ["stay on the PR branch"]);
  assert.equal(rows[0].mode, "auto");
  assert.deepEqual(rows[0].attempt, { generation: 1, status: "dispatched" });
  const duplicate = run([...launch, "duplicate"]);
  assert.equal(duplicate.code, 2);
  assert.match(duplicate.err, /attempt already dispatched/);
  assert.deepEqual(seen().args, ["--permission-mode", "auto", "first"]);
});

test("AC-2363-1: WHEN the coordinator launches a builder on Hands-on THEN claude gets no mode flag and the row says own", { skip: process.platform === "win32" }, () => {
  const { dir, run } = project({ level: "hands-on" });
  const { claude, seen } = fakeClaude(dir);
  assert.equal(run(["launch", ...ROW, "--", claude, "-p", "build #7"]).code, 0);
  assert.deepEqual(seen().args, ["-p", "build #7"]);
  assert.equal(seen().env.ONRAILS_SESSION_MODE, "own");
});

test("AC-2363-3: WHEN the opt-out is bypassPermissions or the row can't be written THEN the launch starts nothing", { skip: process.platform === "win32" }, () => {
  const bad = project({ profile: sessions("bypassPermissions") });
  const one = fakeClaude(bad.dir);
  assert.equal(bad.run(["launch", ...ROW, "--", one.claude]).code, 2);
  assert.equal(one.seen(), null);
  const good = project();
  const two = fakeClaude(good.dir);
  const r = good.run(["launch", "job=build #7", "kind=nonsense", "--", two.claude]);
  assert.equal(r.code, 2);
  assert.match(r.err, /ledger row was not written/);
  assert.equal(two.seen(), null);
  assert.equal(good.run(["launch", ...ROW, "mode=auto", "--", two.claude]).code, 2, "the caller can't set the mode");
  assert.equal(good.run(["launch", ...ROW, "--", "/bin/sh", "-c", "true"]).code, 2, "launch starts only claude");
});

test("AC-2363-3: WHEN claude can't start THEN the launch writes no ledger row", { skip: process.platform === "win32" }, () => {
  const { dir, run } = project();
  const r = run(["launch", ...ROW, "--", join(dir, "nowhere", "claude"), "-p", "build #7"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /claude can't start/);
  const listed = spawnSync(process.execPath, [LEDGER, "list", "--json", "--project", "app"], {
    cwd: dir, encoding: "utf8", env: safeEnv({ HOME: run.home, USERPROFILE: run.home, CLAUDE_PROJECT_DIR: "" }),
  });
  assert.deepEqual(JSON.parse(listed.stdout || "[]"), []);
});

// The .cmd shim npm writes for a package's bin (cmd-shim), with its CRLF lines. Its node.exe line is not the target.
const NPM_SHIM = (target) => [
  "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"', "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, "",
].join("\r\n");

/** An npm-installed claude on Windows: the shim on PATH, and the script it runs, which records the words it got. */
function npmClaude(target = "node_modules\\@anthropic-ai\\claude-code\\cli.js") {
  const prefix = tmp("onrails-session-npm-"), seen = join(prefix, "seen.json");
  const script = join(prefix, ...target.split("\\"));
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, `import("node:fs").then((fs) => fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2))));\n`);
  writeFileSync(join(prefix, "claude.cmd"), NPM_SHIM(target));
  return { prefix, script, seen: () => JSON.parse(readFileSync(seen, "utf8")) };
}

// cmd.exe would read each of these as syntax: quotes, &, |, >, %VAR%, ^ and !VAR!.
const WORDS = `Use the "build" skill: fix #7 & | > %PATH% ^ !x! 'q'`;
// Windows with a lower-case PATHEXT, so the lookup finds the shim on a case-sensitive test filesystem too.
const WIN = (prefix) => ({ PATH: prefix, PATHEXT: ".com;.exe;.bat;.cmd" });

test("AC-2363-2: WHEN claude on Windows is an npm .cmd shim THEN launch starts its script under node, never cmd.exe, and the prompt reaches claude unchanged", () => {
  const { dir } = project();
  const npm = npmClaude();
  const env = { ...WIN(npm.prefix), ONRAILS_SESSION_MODE: "auto" };
  const flags = launchArgs("auto");
  for (const program of ["claude", "claude.cmd", join(npm.prefix, "claude.cmd")]) {
    const start = claudeStart(program, [...flags, "-p", WORDS], { platform: "win32", env, cwd: dir });
    assert.equal(start.file, process.execPath, program);
    assert.deepEqual(start.args, [npm.script, ...flags, "-p", WORDS], program);
    assert.equal(start.env.ONRAILS_SESSION_MODE, "auto");
    assert.equal(start.env.NoDefaultCurrentDirectoryInExePath, "1");
  }
  // Print mode, an interactive first prompt with no -p, a prompt after other flags, and a flag value cmd.exe would split.
  for (const words of [["-p", WORDS], ["Review the queue"], ["-p", "--model", "x", "build #7: fix the list"], ["-p", "build"],
    ["-p", "--append-system-prompt", "a & b", WORDS]]) {
    const start = claudeStart("claude", [...flags, ...words], { platform: "win32", env, cwd: dir });
    const r = spawnSync(start.file, start.args, { encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(npm.seen(), [...flags, ...words]);
  }
});

test("AC-2363-2: WHEN claude.cmd and claude.exe sit side by side THEN the file named is the file that starts", () => {
  const { dir } = project();
  const npm = npmClaude();
  const exe = join(npm.prefix, "claude.exe");
  writeFileSync(exe, "");
  const env = { PATH: npm.prefix, PATHEXT: ".exe;.cmd" };
  for (const program of [join(npm.prefix, "claude.cmd"), "claude.cmd"]) {
    const start = claudeStart(program, ["Review the queue"], { platform: "win32", env, cwd: dir });
    assert.deepEqual([start.file, start.args], [process.execPath, [npm.script, "Review the queue"]], program);
  }
  for (const program of [exe, "claude.exe", "claude"]) {
    assert.equal(claudeStart(program, [], { platform: "win32", env, cwd: dir }).file, exe, program);
  }
});

test("AC-2363-2: WHEN a bare claude.exe is named off Windows (WSL) THEN that very file starts, alone on PATH or beside claude", () => {
  const { dir } = project();
  const bin = tmp("onrails-session-wsl-");
  const exe = join(bin, "claude.exe");
  writeFileSync(exe, "");
  chmodSync(exe, 0o755);
  assert.equal(claudeStart("claude.exe", [], { platform: "linux", env: { PATH: bin }, cwd: dir }).file, exe);
  writeFileSync(join(bin, "claude"), "");
  chmodSync(join(bin, "claude"), 0o755);
  assert.equal(claudeStart("claude.exe", [], { platform: "linux", env: { PATH: bin }, cwd: dir }).file, exe);
  assert.equal(claudeStart("claude", [], { platform: "linux", env: { PATH: bin }, cwd: dir }).file, join(bin, "claude"));
});

test("AC-2363-2: WHEN claude on Windows is an .exe, or a shim for one THEN launch starts the .exe with the words as they are", () => {
  const { dir } = project();
  const npm = npmClaude("node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe");
  const args = ["-p", WORDS];
  assert.deepEqual(claudeStart("claude", args, { platform: "win32", env: WIN(npm.prefix), cwd: dir }).args, args);
  assert.equal(claudeStart("claude", args, { platform: "win32", env: WIN(npm.prefix), cwd: dir }).file, npm.script);
  const native = tmp("onrails-session-native-");
  writeFileSync(join(native, "claude.exe"), "");
  const start = claudeStart("claude", args, { platform: "win32", env: WIN(native), cwd: dir });
  assert.deepEqual([start.file, start.args], [join(native, "claude.exe"), args]);
});

test("AC-2363-3: WHEN a Windows shim's target can't be found THEN launch refuses with exit 2 rather than hand the prompt to cmd.exe", () => {
  const { dir } = project();
  const odd = tmp("onrails-session-odd-");
  writeFileSync(join(odd, "claude.cmd"), "@echo off\r\nnode C:\\elsewhere\\cli.js %*\r\n");
  const missing = npmClaude();
  rmSync(missing.script);
  for (const prefix of [odd, missing.prefix]) {
    assert.throws(() => claudeStart("claude", ["-p", WORDS], { platform: "win32", env: WIN(prefix), cwd: dir }),
      (e) => e.exit === 2 && /claude can't start: .*cmd\.exe would read the prompt/.test(e.message), prefix);
  }
  assert.throws(() => claudeStart("claude", [], { platform: "win32", env: WIN(tmp("onrails-session-empty-")), cwd: dir }),
    (e) => e.exit === 2 && /claude can't start: claude isn't on your PATH/.test(e.message));
});

test("AC-2: WHEN a worktree's folder name differs from the board's project THEN the hook records the prompt where the sweep reads it", () => {
  const dir = tmp("onrails-session-worktree-"), home = tmp("onrails-session-worktree-home-");
  cpSync(join(REPO, ".agents", "skills"), join(dir, ".agents", "skills"), { recursive: true });
  const file = transcript(dir, "2026-12-18T10:00:00Z");
  const input = JSON.stringify({ ...JSON.parse(PROMPT(file)), cwd: dir });
  const env = (extra) => safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOTIFY_PRINT: "1", ONRAILS_NOW: "2026-12-18T10:00:00Z", ...extra });
  assert.notEqual(basename(dir), "board-app");
  const kit = spawnSync(process.execPath, [join(REPO, ".claude", "hooks", "notify.mjs")], {
    cwd: dir, input, encoding: "utf8", env: env({ ...KIT, ONRAILS_SESSION_PROJECT: "board-app" }),
  });
  assert.equal(kit.status, 0, kit.stderr);
  const stalled = spawnSync(process.execPath, [SCRIPT, "stalled", "--project", "board-app"], {
    cwd: dir, encoding: "utf8", env: env({ ONRAILS_NOW: "2026-12-18T10:15:00Z" }),
  });
  assert.match(stalled.stdout, /^stalled · s-1 · https:\/\/github\.com\/acme\/app\/issues\/7 · /);
});
