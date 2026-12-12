// Test helpers: temp folders, captured output, small fake kits for update tests, and a safe PATH for every child.
// First, so this file's process has the safe PATH before anything else loads (#191, #197).
import { GH_FAKE, PATH_KEY, checkFakeGh, checkPath, fakes, ghFakes, ownNode, recordGhFake, removeOwnNode, safePath } from "./safe-path-preload.mjs";
import { after, beforeEach } from "node:test";
import { chmodSync, copyFileSync, cpSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { basename, dirname, join, resolve } from "node:path";
import { repoRoot } from "../../.agents/skills/ask/scripts/command-for.mjs";
import { hash, toNative, writeFile } from "../src/files.mjs";
import { storedName } from "../src/kit.mjs";

export { checkPath, safePath };

// Every folder tmp() makes is removed when the test file ends, so a run leaves nothing in TMPDIR (#142).
// Retries, because a child a test started may still be closing a file in it.
const made = [];
const removeMade = () => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
};
// Registered when a test file first imports this file, so it runs before that file's own root after() hooks (#180).
after(removeMade);
// A file that throws while it loads ends with no after() hook and no exit event, so the throw's monitor removes what
// tmp() made by then (#180), and the copy of node this process made when run alone, not under `npm test` (#229).
// Once a test starts, a throw fails only the test it hits, so the folders and the copy stay.
let loading = true;
beforeEach(() => {
  loading = false;
});
process.on("uncaughtExceptionMonitor", () => {
  if (!loading) return;
  removeMade();
  removeOwnNode();
});

/** A new empty temp folder, removed when the test file ends. */
export function tmp(prefix = "onrails-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/**
 * Writes an executable fake tool and records it as one of this test's fakes, the only claude or codex a child may see. A
 * gh gets fakeGh()'s checks, unless it is a `decoy`: one planted where the script under test must skip it (#1479).
 */
export function fake(dir, name, body, { decoy = false } = {}) {
  const file = join(dir, name);
  const gh = basename(file) === "gh" && !decoy;
  if (gh) checkNoCheckout(dirname(file));
  put(dir, name, body);
  chmodSync(file, 0o755);
  fakes.add(realpathSync(file));
  if (basename(file) === "gh") recordGhFake(file, decoy);
}

/** Puts a copy of node in dir (a new temp folder by default) and returns dir, so `#!/usr/bin/env node` fakes start. */
export function nodeOnly(dir = tmp("onrails-node-")) {
  const name = basename(ownNode);
  // A hard link to the run's one copy costs no disk. Another drive, or a system without hard links, gets a copy.
  try {
    linkSync(ownNode, join(dir, name));
  } catch {
    copyFileSync(ownNode, join(dir, name));
  }
  return dir;
}

const isGhFake = (dir) => existsSync(join(dir, "gh")) && ghFakes.has(realpathSync(join(dir, "gh")));

// command-for.mjs skips a gh inside the checkout of the child's folder and starts the next gh on PATH: the real one
// (#1468). Any such checkout that holds the fake is at or above it, as written or by real path.
function checkNoCheckout(bin) {
  mkdirSync(bin, { recursive: true });
  const checkout = [resolve(bin), realpathSync(bin)].map(repoRoot).find((root) => root && dirname(root) !== root);
  if (checkout) throw new Error(`fakeGh: the temp folder is inside a git checkout at ${checkout} (it holds ${join(checkout, ".git")}); the fake gh would be skipped`);
}

/** The env for a child: the shell's variables without any PATH key, a safePath() of `bins`, then `extra`, checked. */
export function safeEnv(extra = {}, { bins = [], cwd } = {}) {
  // The marker is this function's alone: a caller's value, even an empty one, would switch the checks off (#1479).
  if (GH_FAKE in extra) throw new Error(`safeEnv sets ${GH_FAKE} itself; extra can't name it`);
  const shell = Object.fromEntries(Object.entries(process.env).filter(([name]) => !PATH_KEY.test(name) && name !== GH_FAKE));
  const gh = bins.find(isGhFake);
  const env = checkPath({ ...shell, PATH: safePath(...bins), ...extra, ...(gh && { [GH_FAKE]: resolve(gh) }) }, cwd);
  return checkFakeGh(env, cwd);
}

export function logger() {
  const lines = [];
  const log = (...args) => lines.push(args.join(" "));
  log.text = () => lines.join("\n");
  return log;
}

export const read = (dir, path) => readFileSync(toNative(dir, path), "utf8");
export const exists = (dir, path) => existsSync(toNative(dir, path));
export const put = (dir, path, text) => writeFile(toNative(dir, path), text);

// A kit folder with the given core files ({ path: text }); returns its path.
export function makeKit(version, core, packs = {}) {
  const dir = tmp("onrails-kit-");
  const shas = {};
  for (const [path, text] of Object.entries(core)) {
    writeFile(toNative(join(dir, "files", "core"), storedName(path)), text);
    shas[path] = hash(Buffer.from(text));
  }
  writeFile(join(dir, "manifest.json"), JSON.stringify({ kitVersion: version, core: shas, packs }));
  return dir;
}

// A fake outside world for doctor: which commands exist, what probes answer, what ran.
// probes: { "cmd args": { ok, out, all } | null } overrides the default (ok if cmd exists).
export function fakeSystem({ platform = "linux", commands = [], probes = {}, isRoot = false, home = tmp("onrails-home-"), env = {} } = {}) {
  const ran = [];
  const has = (name) => commands.includes(name);
  const probe = (cmd, args) => {
    const key = [cmd, ...args].join(" ");
    if (key in probes) return probes[key];
    return has(cmd) ? { ok: true, out: `${cmd} 1.0.0`, all: `${cmd} 1.0.0` } : null;
  };
  const exec = (argv, { cwd } = {}) => (ran.push(cwd ? `${argv.join(" ")} @ ${cwd}` : argv.join(" ")), true);
  return { platform, isRoot, home, env, has, probe, exec, ran };
}

// Answers questions from a list, in order; "" once the list runs out. Records the questions.
export function fakeAsk(answers = []) {
  const queue = [...answers];
  const ask = async (question) => (ask.questions.push(question), queue.shift() ?? "");
  ask.questions = [];
  return ask;
}

// A fake `gh` for the coordinate scripts: `gh api <path>` answers from a map, and every call is logged.
const FAKE_GH = `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, argv.join(" ") + "\\n");
// trust.mjs names the host it asks, last. The fake answers by path alone.
const host = argv.indexOf("--hostname");
if (host >= 0) argv.splice(host, 2);
const api = JSON.parse(fs.readFileSync(process.env.FAKE_API, "utf8"));
const path = argv.filter((a) => a !== "api" && !a.startsWith("--")).at(-1);
if (!(path in api)) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }
let answer = api[path];
if (Array.isArray(answer?.sequence)) {
  const seen = fs.readFileSync(process.env.FAKE_LOG, "utf8").split("\\n").filter((l) => l.split(" ").at(-1) === path).length;
  answer = answer.sequence[Math.min(seen, answer.sequence.length) - 1];
}
if (answer?.ghError) { process.stderr.write(answer.ghError + "\\n"); process.exit(1); }
if (typeof answer?.raw === "string") { process.stdout.write(answer.raw); process.exit(0); }
process.stdout.write(JSON.stringify(argv.includes("--slurp") ? [answer] : answer));
`;
export const unixOnly = { skip: process.platform === "win32" ? "the fake gh is a shebang script" : false };

// A fixture post or comment says it was never edited unless it says otherwise: trust.mjs needs the edit fields (AC-955-9).
// Real REST posts carry a node_id, which is checked against GitHub's edit data instead.
const unedited = (answer) => Array.isArray(answer) ? answer.map(unedited)
  : Array.isArray(answer?.sequence) ? { ...answer, sequence: answer.sequence.map(unedited) }
  : answer && typeof answer === "object" && ["user", "author"].some((key) => key in answer) && !["editor", "lastEditedAt", "node_id"].some((key) => key in answer)
    ? { editor: null, lastEditedAt: null, ...(answer.updated_at && !answer.created_at ? { created_at: answer.updated_at } : {}), ...answer } : answer;

// Puts the fake gh in dir/bin. `api` maps an API path to its answer; `{ ghError: "<stderr>" }` makes gh fail with
// that text, the way a refused or broken call does. `{ raw: "<text>" }` prints the text as is, like a raw file read. `{ sequence: [a, b] }` answers a on the first call to that
// path, b on the second, and the last one from then on. The env to spawn with drops the shell's
// REPO and HEAD_SHA, so a test never depends on them; `env` adds variables. `calls()` is the log so far. `cwd` is the
// folder the child will run in, if the test knows it here; child.mjs checks it again at each spawn.
// Throws when a script under test would skip the fake and start another gh: dir is inside a git checkout, cwd holds the
// fake, a PATH in `env` puts another gh ahead of it, or bin/gh is a folder. An existing bin/gh file or link is
// replaced, never written through. Each spawn through child.mjs checks again, against the disk as it is then: a .git
// made later, or a PATH that names the fake through a link, throws there (#1468, #1479, #1492).
export function fakeGh(dir, api, env = {}, { cwd } = {}) {
  const bin = join(dir, "bin");
  checkNoCheckout(bin);
  rmSync(join(bin, "gh"), { force: true });
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  recordGhFake(join(bin, "gh"));
  writeFileSync(join(dir, "api.json"), JSON.stringify(Object.fromEntries(Object.entries(api).map(([path, answer]) => [path, unedited(answer)]))));
  const log = join(dir, "calls.log");
  return {
    env: safeEnv({ REPO: undefined, HEAD_SHA: undefined, FAKE_API: join(dir, "api.json"), FAKE_LOG: log, ...env }, { bins: [bin], cwd }),
    calls: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
  };
}

/** Install the trust scripts alongside the skill a test copies into a fixture checkout. */
export function copyGitHubTrust(dir) {
  const path = ".agents/skills/ask/scripts";
  // trust.mjs imports its settings reader, the layout checks and the process registry helpers behind them.
  for (const name of readdirSync(fileURLToPath(new URL(`../../${path}`, import.meta.url))).filter((file) => file.endsWith(".mjs"))) {
    const source = new URL(`../../${path}/${name}`, import.meta.url);
    put(dir, `${path}/${name}`, readFileSync(fileURLToPath(source), "utf8"));
  }
}

let switchOff;
/**
 * A folder holding a copy of the kit's skills, in no checkout, cached per test file (#1941). The insights writer and
 * check-review.mjs also read the switch in their own checkout, which for the repo's own scripts is onRails', with it on.
 * A test that expects the writer to keep a model name runs the copy's script, so only the folder it works in decides.
 */
export function switchOffKit() {
  if (switchOff) return switchOff;
  const dir = tmp("switch-off-kit-");
  cpSync(fileURLToPath(new URL("../../.agents", import.meta.url)), join(dir, ".agents"), { recursive: true });
  switchOff = dir;
  return dir;
}
