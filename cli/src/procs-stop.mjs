// How the process registry (procs.mjs) stops a process: one check before every signal, then TERM to its
// group or tree, and KILL after the grace to what's left. The registry is a file, so no record is trusted
// as written: it never signals anything it didn't start. It also says which Bash commands must start through the
// registry (the PreToolUse guard, #842). No dependencies.
// The master copy is scripts/procs-stop.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.
import { realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { base, callCommands, commandWords, ENV_READS, findAgent, isFlag, namesOptions, nodeWatch, sameStart, segments, setterOf, shellTexts, UNREAD, unreadFrom } from "./procs-records.mjs";
import { update } from "./procs-store.mjs";

export const GRACE_S = 5;
export const NO_LIST = "the process list can't be read";
const NO_TREE = "the process tree can't be read, so whether it holds this script, its parent or the agent can't be told";
export const NO_AGENT = "the agent can't be found from here, so whether its group or tree holds the agent can't be told";

/** The PIDs nothing may signal: this process, its parent, the agent, the agent's parent (#174) and any also given. */
export function guarded(sys, also = []) {
  const agent = findAgent(sys);
  const parent = Number.isInteger(agent) ? sys.info([agent])?.get(agent)?.parent : null;
  return new Set([sys.selfPid, sys.parentPid, agent, parent, ...also].filter(Number.isInteger));
}

/** What a record must be before any process is looked at: a PID of its own, not ours, and a start time. Why not, or null. */
export function floor(r, guard) {
  if (!Number.isInteger(r.pid) || r.pid <= 1) return `PID ${r.pid} can't be a process onRails started`;
  if (guard.has(r.pid) || r.pid === r.agent?.pid) return `PID ${r.pid} is this script, its parent, the agent or the agent's parent`;
  if (typeof r.start !== "string" || !r.start) return "it has no start time, so a reused PID can't be told apart";
  return null;
}

/**
 * Why a record must not be signalled, or null. Run right before every signal, on every record read from disk:
 * the floor, then the live process p: running, the same start time, and for a group signal, its own group's
 * leader, in a group that holds none of the guarded processes (groups: their group ids). A signal to a tree
 * (taskkill /T, or a record that isn't a group) needs the process table, rows, and a tree with none of them in it.
 */
export function refusal(r, p, { guard, platform, groups = new Set(), rows }) {
  const why = floor(r, guard);
  if (why) return why;
  if (!p) return "it isn't running";
  if (!sameStart(r.start, p)) return "its PID belongs to another process now";
  if (r.group && platform !== "win32" && p.group !== r.pid) return "it doesn't lead its own process group";
  if (r.group && platform !== "win32" && groups.has(r.pid)) return "its process group holds this script, its parent or the agent";
  if (!byTree(r, platform)) return null;
  if (!rows) return NO_TREE;
  return descendants(rows, r.pid, new Set()).some((pid) => guard.has(pid)) ? "its process tree holds this script, its parent or the agent" : null;
}

// Whether its signal reaches its tree: taskkill /T always, and on Linux and macOS a record that isn't a group.
const byTree = (r, platform) => platform === "win32" || !r.group;

// The group ids of the guarded processes, from a process list that includes them. A group signal to one of
// these would reach this script, its parent or the agent, whoever leads it.
const groupsOf = (live, guard) => new Set([...guard].map((pid) => live?.get(pid)?.group).filter(Number.isInteger));

function descendants(rows, pid, guard) {
  const out = [];
  for (let todo = [pid]; todo.length;) {
    const kids = rows.filter((r) => r.ppid === todo[0] && r.pid > 1 && !guard.has(r.pid) && !out.includes(r.pid)).map((r) => r.pid);
    out.push(...kids);
    todo = [...todo.slice(1), ...kids];
  }
  return out;
}

function signal(sys, r, tree, sig) {
  if (sys.platform === "win32") return sys.taskkill(r.pid, sig === "SIGKILL");
  if (r.group) return sys.signal(-r.pid, sig);
  return [r.pid, ...tree].map((pid) => sys.signal(pid, sig)).some(Boolean);
}

// Another process is still in the group. Its leader has exited, but a group's id isn't reused while it has members.
const members = (rows, r) => rows.some((x) => x.pgid === r.pid && x.pid !== r.pid);

// The records with something left: the leader, the same process, or for a group, a member.
function remaining(sys, recs) {
  const live = sys.info(recs.map((r) => r.pid)) ?? new Map();
  const leaderless = recs.filter((r) => r.group && sys.platform !== "win32" && !sameStart(r.start, live.get(r.pid)));
  const rows = leaderless.length ? sys.table() ?? [] : [];
  return recs.filter((r) => sameStart(r.start, live.get(r.pid)) || (leaderless.includes(r) && members(rows, r)));
}

// KILL after the grace, each record checked again first. Returns the records it was sent to.
function kill(sys, left, { guard, platform }) {
  const live = sys.info([...left.map((r) => r.pid), ...guard]);
  if (!live) return []; // can't see the guarded processes' groups now, so nothing gets KILL
  const rows = sys.table();
  const ctx = { guard, platform, groups: groupsOf(live, guard), rows };
  return left.filter((r) => {
    const p = live.get(r.pid);
    const ok = p ? !refusal(r, p, ctx) : r.group && !floor(r, guard) && !ctx.groups.has(r.pid) && members(rows ?? [], r);
    if (ok) signal(sys, r, r.group ? [] : descendants(rows ?? [], r.pid, guard), "SIGKILL");
    return ok;
  });
}

/**
 * TERM to each process's group or tree, then KILL what's still there after the grace.
 * Returns { stopped, killed, refused: [{ r, why }] }. A refused record gets no signal at all.
 * For the detached runners (procs-hooks.mjs): also, more PIDs to guard; blind(r), true when nothing tells
 * where the agent is for r, which is then refused with NO_AGENT.
 */
export async function stopRecords(sys, recs, { grace = GRACE_S, also = [], blind = () => false } = {}) {
  sys.fresh?.(); // never a process list read before a prompt: its PIDs may belong to other processes now (#248)
  const guard = guarded(sys, also);
  const live = sys.info([...recs.map((r) => r.pid).filter(Number.isInteger), ...guard]);
  const rows = recs.some((r) => byTree(r, sys.platform)) ? sys.table() : [];
  const ctx = { guard, platform: sys.platform, groups: groupsOf(live, guard), rows };
  const why = (r) => (blind(r) ? NO_AGENT : live ? refusal(r, live.get(r.pid), ctx) : NO_LIST);
  const refused = recs.map((r) => ({ r, why: why(r) })).filter((x) => x.why);
  const ok = recs.filter((r) => !refused.some((x) => x.r === r));
  for (const r of ok) signal(sys, r, r.group ? [] : descendants(rows ?? [], r.pid, ctx.guard), "SIGTERM");
  let left = ok;
  for (let waited = 0; left.length && waited < grace * 1000; waited += 250) {
    await sys.sleep(250);
    left = remaining(sys, left);
  }
  const killed = left.length ? kill(sys, left, ctx) : [];
  return { stopped: ok.filter((r) => !killed.includes(r)), killed, refused };
}

/** Drops records from whichever registry holds each. */
export function forget(sys, recs) {
  for (const path of new Set(recs.map((r) => r.path))) update(sys, path, (procs) => procs.filter((r) => !recs.some((x) => x.id === r.id && x.path === path)));
}

// Which Bash commands must go through the registry (#842), for the PreToolUse guard (procs.mjs guard). A server, a watcher,
// or a background command that is not known to end is blocked with the exact `procs.mjs start` line to use.
// A package script that serves or watches never ends; one that builds, checks or installs does.
const LONG_SCRIPT = /^(?:dev|start|serve|preview|watch|storybook|develop)(?::\S+)?$|:(?:dev|watch|serve|preview|start)$/;
// A script for a one-shot job ends by itself whatever its suffix (`deploy:preview` uploads and exits, #844); only `:watch` keeps one running.
const ONE_SHOT = /^(?:deploy|publish|release|upload|rollback|promote|build|check|test|lint|typecheck|type-check|e2e|ci|bundle)(?::|$)/;
const SHORT_SCRIPT = /^(?:test|build|check|lint|typecheck|type-check|format|fmt|ci|knip|dupes|icons|e2e|lhci|bundle|sync|generate|migrate|seed|clean|prepare|prepack|install|i|add|remove|rm|update|up|upgrade|audit|outdated|why|list|ls|pack|version|deploy|new)(?::\S+)?$/;
const PM = new Set(["pnpm", "npm", "yarn", "bun", "deno"]);
const VALUE_FLAGS = new Set(["--filter", "-F", "--dir", "-C", "--prefix", "--workspace", "--cwd", "-p", "--package", "-c"]);
// node's --watch-path turns watch mode on by itself, and node takes `_` for `-` in its flags (#1850).
const LONG_FLAG = /^(?:--watch(?:All)?(?:=(?!(?:false|0|no)$).*)?|--watch[-_]path(?:=.*)?|--hot|--serve(?:=.*)?|--ui)$/;
// -w is watch for these tools; for jest it is --maxWorkers and for prettier --write.
const W_TOOLS = new Set(["tsc", "vitest", "rollup", "webpack", "tailwindcss"]);
const FLAG_TOOLS = new Set(["tsc", "tsx", "node", "ts-node", "bun", "deno", "vitest", "jest", "tailwindcss", "sass", "rollup", "esbuild", "webpack", "parcel", "playwright"]);
const ALWAYS_LONG = new Set(["nodemon", "ts-node-dev", "http-server", "live-server", "browser-sync", "serve", "sirv", "light-server", "ngrok", "localtunnel", "webpack-dev-server", "fswatch", "watch", "uvicorn", "gunicorn"]);
const SERVE_WORD = /^(?:dev|serve|server|start|preview|run|s)$/;
const SERVE_TOOLS = new Set(["astro", "next", "nuxt", "nuxi", "remix", "storybook", "hugo", "jekyll", "mkdocs", "flask", "rails", "workerd", "expo"]);
const SERVER_FILE = /^(?:dev|serve|server|preview|watch|serve-static|static-server|dev-server)\.[cm]?[jt]s$/;
// Commands that end by themselves, so a trailing & or run_in_background on them needs no registry record.
const SHORT_TOOLS = new Set(["cd", "echo", "printf", "cat", "ls", "pwd", "git", "gh", "curl", "wget", "sleep", "wait", "kill", "true", "false", "test", "[", "mkdir", "rm", "cp", "mv", "touch", "grep", "rg", "sed", "awk", "head", "tail", "sort", "wc", "jq", "find", "xargs", "diff", "tar", "zip", "unzip", "make", "cargo", "go", "mvn", "gradle", "xcodebuild", "pytest", "pip", "pip3", "uv", "bundle", "tsc", "eslint", "prettier", "jest", "vitest", "playwright", "lhci", "lighthouse", "docker", "ps", "lsof", "date", "export", "set", "source", ".", "node", "tsx", "ts-node", "python", "python3", "py", "ruby", "php", "wrangler", "vite", "turbo", "nx", "caddy", "cloudflared", "esbuild", "rollup", "sass", "webpack", "tailwindcss", "parcel", "bun", "deno"]);

// Drops what comes before the tool in `pnpm exec ...` and `npx ...`: flags, and the value of the ones that take one. A
// version after the tool's name is not part of it: `npx vite@latest preview` runs vite (#843).
function afterFlags(words) {
  const rest = [...words];
  while (isFlag(rest[0])) { const x = rest.shift(); if (VALUE_FLAGS.has(x)) rest.shift(); }
  if (rest.length) rest[0] = rest[0].replace(/(?<=.)@[^@/]*$/, "");
  return rest;
}

// With no way to tell which file is the kit's own procs.mjs, none is (#1848).
const NOT_KIT = () => false;

/**
 * Whether a word names the kit's own procs.mjs, the script self (#1848): the same file once links are resolved. A relative word
 * counts only when relative is true, read from cwd, the folder the command starts in. Fail-closed: a path that can't be resolved isn't it.
 */
export function ownScript(self, cwd) {
  const real = (path) => { try { return realpathSync(path); } catch { return null; } };
  const me = real(self);
  return (word, relative = false) => {
    if (!me || typeof word !== "string" || base(word) !== "procs.mjs") return false;
    if (!isAbsolute(word) && !(relative && typeof cwd === "string" && isAbsolute(cwd))) return false;
    return real(isAbsolute(word) ? word : resolve(cwd, word)) === me;
  };
}

/**
 * What a command's words are: { kind: "long", name } for a server or watcher, "short" when known to end, else "unknown".
 * own.kit(word, relative) says whether a word names the kit's own procs.mjs; own.relative, whether a relative path can (#1848); own.targets,
 * the places of redirect targets node never gets (commandWords, #1961); own.plain, whether PLAIN; own.how and own.seen go on to commands.
 */
export function classify(words, depth = 0, own = {}) {
  if (!words.length) return { kind: "short" };
  const tool = base(words[0]), rest = words.slice(1), kit = own.kit ?? NOT_KIT, read = { plain: own.plain, how: own.how, seen: own.seen };
  if (["bash", "sh", "zsh", "dash", "ksh"].includes(tool) && depth < 3) {
    const { main, shell } = shellTexts(rest);
    if (main || shell) {
      // The reader reads text as bash does. Another shell splits some otherwise (dash reads `&>` as `&` then `>`), and so may the outer
      // one where the text's word is one the scan reads past (targets): either way the scan reads every word past (code review 7660395837).
      const text = (t) => (t ? commands(rest[t], depth + 1, kit, { ...read, foreign: tool !== "bash" || own.targets?.has(rest.length - t) === true })
        .map((s) => (s.timeout ? { kind: "short" } : s.found)) : [{ kind: "unknown", name: tool }]);
      return worst([...text(main), ...(shell ? text(shell) : [])]);
    }
  }
  if (tool === "node" && ownProcs(rest, kit, own.relative)) return { kind: "short", name: "procs" };
  const runs = tool === "node" ? nodeRun(rest, own.targets, own.plain === true) : [];
  if (runs.length) return worst([...runs.map((run) => packageScript(run, depth, kit)), serverOrWatcher(tool, rest) ?? { kind: "short" }]);
  // A package manager can run its command from another folder (-C, --prefix), so a relative path after it is never the kit's. Runners
  // read their own options in ways the guard doesn't model (`npx --tag node --no-warnings false --yes node --run dev` runs `node --run
  // dev`), so after one main's node --run reading counts too (pr-security 7664778552).
  const runner = { ...read, plain: false, kit, targets: own.targets };
  if (PM.has(tool)) return packageManager(tool, rest, depth, runner);
  if (["npx", "pnpx", "bunx"].includes(tool)) return classify(afterFlags(rest), depth, runner);
  const found = serverOrWatcher(tool, rest);
  if (found) return found;
  return SHORT_TOOLS.has(tool) ? { kind: "short" } : { kind: "unknown", name: tool };
}

// The kit's own procs.mjs ends by itself, and the words after it are its own (start's command). It counts only as the word right
// after node: a flag before it may take it as its value (--import, -r, --env-file) and run something else, or be --watch (#1848).
// The one exception is --no-warnings, exactly: it takes no value and changes neither the script nor how long it runs.
const ownProcs = (rest, kit, relative) => {
  const at = rest[0] === "--no-warnings" ? 1 : 0;
  return rest.length > at && kit(rest[at], relative === true);
};

// node's own options that take no value, exactly as written: booleans in Node 22.23's and 24.22's option tables, bare in `node --help`,
// that only report or silence warnings. Any other flag may take the next word as its value, so a new value option blocks more (#1961).
const NODE_NO_VALUE_FLAGS = new Set(["--enable-source-maps", "--no-warnings", "--no-deprecation", "--pending-deprecation", "--throw-deprecation",
  "--trace-deprecation", "--trace-uncaught", "--trace-warnings"]);

// Whether node may read the word after this one as its value: any flag without `=` outside the list above. The same on every node.
const nodeTakesValue = (word) => isFlag(word) && !word.includes("=") && !NODE_NO_VALUE_FLAGS.has(word);

// A word the shell may turn into other words or none before node sees it: `$EMPTY`, `"$@"`, a backtick, a glob under nullglob, a
// leading `~`, `~-` or `~+`. The splitter has already removed quotes, so a quoted `"$x"` counts too (#1854, #1961).
const SHELL_EXPANDS = /^~|[$`*?[{]/;

// Text the shell takes as written (decision 1961-1): ASCII letters, digits, spaces and the `_@%+=:,./-` quote() leaves bare. Only there
// may a no-value flag end the node --run scan at the next word (AC-1961-1); elsewhere main's reading counts too (mainRun).
const PLAIN = /^[\w@%+=:,./ -]*$/;

// Main's reading (d7fe6051), unchanged: a word right after any flag may be that flag's value, so it never ends the scan there.
function mainRun(rest) {
  for (let i = 0; i < rest.length && rest[i] !== "--"; i++) {
    const run = /^--run(?:=([\s\S]*))?$/.exec(rest[i]);
    if (run) return run[1] ?? rest[i + 1] ?? "";
    if (!isFlag(rest[i]) && !(isFlag(rest[i - 1]) && !rest[i - 1].includes("="))) return null;
  }
  return null;
}

// The scripts `node --run <script>` may run from package.json, none when node runs a file (#1850). The scan stops at the file node
// runs, the first word that is neither a flag nor a flag's value (#1854), but never at a word the shell may drop, or at `inspect`,
// whose debugger reads the words after it as node's options (#1961, #1965). A redirect's target (targets) is read both ways (pr-security
// 7651903774, 7653849260): as bash reads it, node never gets it, so it never ends the scan; as main reads it, a `--run` there names a
// script too, and a flag there may take the next word as its value (`>& --r` gives node `-r`). Unless plain, mainRun's script counts too.
function nodeRun(rest, targets = new Set(), plain = false) {
  const runs = [];
  let value = false; // Whether a word node may get before this one may take this one as its value.
  for (let i = 0; i < rest.length; i++) {
    const run = /^--run(?:=([\s\S]*))?$/.exec(rest[i]);
    if (run) runs.push(run[1] ?? rest[i + 1] ?? "");
    if (targets.has(rest.length - i)) {
      value ||= isFlag(rest[i]) && !rest[i].includes("=");
      continue;
    }
    if (run || rest[i] === "--") break;
    if (!isFlag(rest[i]) && !SHELL_EXPANDS.test(rest[i]) && rest[i] !== "inspect" && !value) break;
    value = nodeTakesValue(rest[i]);
  }
  return [...runs, ...[plain ? null : mainRun(rest)].filter((run) => run !== null)];
}

// `node --run <script>` judged as `npm run <script>` judges it, by the script's name.
function packageScript(script, depth, kit) {
  const found = packageManager("node", ["run", script], depth, { kit });
  return found.kind === "short" ? found : { ...found, name: `node --run ${script}` };
}

// Only the `dev` subcommand (or `pages dev`) serves: `dev` as a value (`deploy --env dev`, `versions upload --tag dev`) does not.
const WRANGLER_VALUE_FLAGS = new Set(["-c", "--config", "-e", "--env", "--cwd"]);
function wranglerDev(rest) {
  const words = [];
  for (let i = 0; i < rest.length && words.length < 2; i++) {
    if (WRANGLER_VALUE_FLAGS.has(rest[i])) i++;
    else if (!isFlag(rest[i])) words.push(rest[i]);
  }
  return words[0] === "dev" || (words[0] === "pages" && words[1] === "dev");
}

// `docker compose up` and `docker run -p` stay in the foreground until stopped, unless -d, --detach or --wait hands them back (#843), or
// `--abort-on-container-exit` or `--exit-code-from` stops them when a container ends (the form that ends by itself).
// A `docker run` that publishes no port may be a one-shot, so it only counts when sent to the background.
const DOCKER_VALUE_FLAGS = new Set(["-f", "--file", "-p", "--project-name", "--profile", "--env-file", "--project-directory", "-H", "--host", "-c", "--context"]);
// The flags of `docker run` that take the next word as their value. Only the words before the image are docker's: after it they belong to the container's command.
const RUN_VALUE_FLAGS = new Set(["-a", "--attach", "--add-host", "--blkio-weight", "--cap-add", "--cap-drop", "--cgroup-parent", "--cgroupns", "--cidfile", "-c", "--cpu-shares", "--cpus",
  "--cpuset-cpus", "--cpuset-mems", "--detach-keys", "--device", "--dns", "--dns-option", "--dns-search", "--domainname", "--entrypoint", "-e", "--env", "--env-file", "--expose", "--gpus",
  "--group-add", "--health-cmd", "--health-interval", "--health-retries", "--health-start-period", "--health-timeout", "-h", "--hostname", "--ip", "--ip6", "--ipc", "--isolation", "-l", "--label",
  "--label-file", "--link", "--log-driver", "--log-opt", "--mac-address", "-m", "--memory", "--memory-reservation", "--memory-swap", "--mount", "--name", "--network", "--net", "--network-alias",
  "--oom-score-adj", "--pid", "--pids-limit", "--platform", "--pull", "--restart", "--runtime", "--security-opt", "--shm-size", "--stop-signal", "--stop-timeout", "--storage-opt", "--sysctl",
  "--tmpfs", "-u", "--user", "--userns", "--uts", "-v", "--volume", "--volume-driver", "--volumes-from", "-w", "--workdir", "--ulimit", "--device-read-bps", "--device-write-bps", "--cpu-period", "--cpu-quota"]);
const DETACHED = /^(?:--detach|--wait|--no-start)$|^-[A-Za-z]*d[A-Za-z]*$/;
const PUBLISH = /^(?:--publish(?:-all)?(?:=.*)?|-P|-p\S*)$/;
const COMPOSE_ENDS = /^(?:--abort-on-container-exit|--exit-code-from(?:=.*)?)$/;

// `docker run`: the options before the image (the first word that is not a flag or a flag's value), which say whether it is detached or publishes a port.
function dockerRun(options) {
  let detached = false, published = false;
  for (let i = 0; i < options.length && isFlag(options[i]); i++) {
    if (DETACHED.test(options[i])) detached = true;
    else if (PUBLISH.test(options[i])) published = true;
    else if (RUN_VALUE_FLAGS.has(options[i])) i++;
  }
  if (detached) return null;
  return published ? { kind: "long", name: "docker run -p" } : { kind: "unknown", name: "docker run" };
}

function docker(tool, rest) {
  const at = [];
  for (let i = 0; i < rest.length && at.length < 2; i++) {
    if (DOCKER_VALUE_FLAGS.has(rest[i])) i++;
    else if (!isFlag(rest[i])) at.push(i);
  }
  const [first, second] = tool === "docker-compose" ? ["compose", rest[at[0]]] : at.map((i) => rest[i]);
  if (first === "run") return dockerRun(rest.slice(at[0] + 1));
  if (first !== "compose" || second !== "up") return null;
  return rest.some((w) => DETACHED.test(w) || COMPOSE_ENDS.test(w)) ? null : { kind: "long", name: "docker compose up" };
}

function serverOrWatcher(tool, rest) {
  const sub = rest.find((w) => !isFlag(w)), long = (name) => ({ kind: "long", name });
  if (ALWAYS_LONG.has(tool)) return long(tool);
  if (tool === "docker" || tool === "docker-compose") return docker(tool, rest);
  if (tool === "tail") return rest.some((w) => /^-(?!-)[^-]*[fF]|^--follow/.test(w)) ? long("tail -f") : null;
  if (/^python[\d.]*$|^py$/.test(tool)) return rest.some((w, i) => w === "-m" && /^(?:http\.server|SimpleHTTPServer)$/.test(rest[i + 1] ?? "")) ? long("http.server") : null;
  if (tool === "php") return rest.includes("-S") ? long("php -S") : null;
  if (tool === "vite" || tool === "parcel") return ["build", "optimize", "init", "create"].includes(sub) ? null : long(`${tool} ${sub ?? ""}`.trim());
  if (SERVE_TOOLS.has(tool)) return SERVE_WORD.test(sub ?? "") ? long(`${tool} ${sub}`) : null;
  if (tool === "caddy") return ["run", "file-server"].includes(sub) ? long(`caddy ${sub}`) : null;
  if (tool === "webpack" && sub === "serve") return long("webpack serve");
  if (tool === "cloudflared") return sub === "tunnel" ? long("cloudflared tunnel") : null;
  if (tool === "wrangler") return wranglerDev(rest) ? long("wrangler dev") : null;
  if (tool === "playwright" && ["show-report", "show-trace"].includes(sub)) return long(`playwright ${sub}`);
  if (["vitest", "tsx"].includes(tool) && sub === "watch") return long(`${tool} watch`);
  const file = rest.find((w) => SERVER_FILE.test(base(w)));
  if (["node", "tsx", "ts-node", "bun", "deno"].includes(tool) && file) return long(`${tool} ${base(file)}`);
  const flag = rest.find((w) => LONG_FLAG.test(w) || (w === "-w" && W_TOOLS.has(tool)));
  return flag && FLAG_TOOLS.has(tool) ? long(`${tool} ${flag}`) : null;
}

function packageManager(tool, rest, depth, own) {
  const args = [];
  for (let i = 0; i < rest.length; i++) {
    if (VALUE_FLAGS.has(rest[i])) i++;
    else if (!isFlag(rest[i])) args.push(rest[i]);
  }
  let [first, ...more] = args;
  if (["run", "run-script", "task"].includes(first)) [first, ...more] = more;
  else if (["exec", "dlx", "x"].includes(first)) return classify(afterFlags(rest.slice(rest.indexOf(first) + 1)), depth, own);
  if (!first) return { kind: "short" };
  if (ONE_SHOT.test(first) && !/(?:^|:)watch$/.test(first)) return { kind: "short" };
  if (LONG_SCRIPT.test(first)) return { kind: "long", name: `${tool} ${first}` };
  if (SERVER_FILE.test(base(first))) return { kind: "long", name: `${tool} ${base(first)}` };
  if (SHORT_SCRIPT.test(first)) return { kind: "short" };
  const flag = rest.find((w) => LONG_FLAG.test(w));
  return flag ? { kind: "long", name: `${tool} ${flag}` } : { kind: "unknown", name: `${tool} ${first}` };
}

const RANK = { long: 2, unknown: 1, short: 0 };
const worst = (all) => all.reduce((a, b) => (RANK[b.kind] > RANK[a.kind] ? b : a), { kind: "short" });

/**
 * Every command of text: { found: { kind, name }, argv, assign, op, timeout }.
 * A command a wrapper or a reserved word was stripped from (commandWords: masked) is never "short": `sudo make &` and the `done` or `fi`
 * that ends a loop with a trailing `&` leave a tool that ends by itself, or nothing, but the whole may not. Main judged them unknown, so
 * they stay unknown, and argv is the command as it stood at the first stripped word (#843, review of PR 850).
 * read.foreign: a shell other than bash runs text, so the node --run scan reads every word past (#1961). The rest: longRunning.
 */
export function commands(text, depth = 0, kit = NOT_KIT, { foreign = false, plain = false, how = "shell", seen } = {}) {
  // From a segment bash may read otherwise than the reader (unsure), it may end a command or skip lines and run what follows as another
  // (`node --no-warnings x '<'&node --run dev`), so the scan reads every word past from there, as for another shell's text (#1961).
  let doubt = foreign;
  const parts = segments(text).map(({ words, op, heredoc, unsure }) => {
    doubt ||= unsure !== undefined;
    const part = commandWords(words, doubt ? 0 : Infinity, how);
    if (part.other && seen) seen.other = true;
    return { raw: words, op, heredoc, ...part };
  });
  const from = unreadFrom(text, parts);
  let exported = null;
  return parts.map(({ raw, op, words: rest, timeout, assign, masked, targets }, i) => {
    // A relative path is read from the folder the command starts in, so it can name the kit's script only where nothing ran
    // before it that could have moved: no cd or other command first, no wrapper such as env --chdir, and no shell inside (#1848).
    const relative = depth === 0 && i === 0 && rest.length > 0 && raw.find((w) => !ASSIGN.test(w)) === rest[0];
    // NODE_OPTIONS with a watch flag keeps every node process the command starts running (#1850). Set on its own or by export, it
    // holds for every later part of the text. So does a value the guard can't read (unreadFrom: every part after `from`).
    const setter = setterOf(rest);
    const watch = nodeWatch(setter ? [...assign, ...rest.slice(1)] : assign);
    if (watch && setter) exported = watch;
    const on = setter ? null : watch ?? exported ?? (i > from ? UNREAD : null);
    // Only an earlier part that names NODE_OPTIONS put this one under watch: the message says so first (#1864).
    const mention = on && !watch && !exported && namesOptions(parts[from]);
    const found = on ? { kind: "long", name: `NODE_OPTIONS=${on} ${base(rest[0])}`, ...(mention && { mention }) } : classify(rest, depth, { kit, relative, targets, plain, how, seen });
    if (masked && found.kind === "short") return { found: { kind: "unknown", name: base(masked.argv[0]) }, argv: masked.argv, assign: masked.assign, op, timeout };
    return { found, argv: rest, assign, op, timeout };
  });
}

const ASSIGN = /^[A-Za-z_]\w*\+?=/;

const SCRIPT_RUNNERS = new Set(["node", "bun", "deno", "tsx", "ts-node"]);

/**
 * Whether a running process, by its command line from ps, is a server or watcher: the guard's classifier, for the sweep of
 * finished worktrees, so a shell or an editor's helper is never taken for one (#844). ps shows no quotes, so words split on
 * blanks, and `node .../vite.js preview` counts as `vite preview`.
 */
export function isLongProcess(args) {
  const words = String(args ?? "").trim().split(/\s+/).filter(Boolean), tool = base(words[0] ?? "");
  const inShell = (text) => commands(text).some((s) => !s.timeout && s.found.kind === "long");
  if (["bash", "sh", "zsh", "dash", "ksh"].includes(tool)) {
    const c = words.findIndex((w) => /^-[a-z]*c$/.test(w));
    return c >= 0 && inShell(words.slice(c + 1).join(" "));
  }
  if (classify(words).kind === "long") return true;
  const script = SCRIPT_RUNNERS.has(tool) ? words.findIndex((w, i) => i > 0 && !isFlag(w)) : -1;
  return script > 0 && classify([base(words[script]).replace(/\.(?:[cm]?js|ts)$/, "").replace(/-cli$/, ""), ...words.slice(script + 1)]).kind === "long";
}

/**
 * Whether a Bash call must go through the registry: null to let it run, or { name, argv, assign, dir } for the command
 * that must. It blocks a server or watcher (unless a timeout of an hour or less limits it), anything not known to end
 * that has a trailing `&`, and, for run_in_background, anything not known to end. dir is the last `cd` before it. plain: false
 * keeps main's reading of the node --run scan, whatever the text (callCommands).
 */
export function longRunning(command, { background = false, kit = NOT_KIT, plain: bare = true } = {}) {
  const text = String(command ?? ""), plain = bare !== false && PLAIN.test(text), seen = { other: false };
  const found = [firstBlocked(commands(text, 0, kit, { plain, seen }), background)];
  // An env -S value that isn't plain is read each other ENV_READS way too: the worst answer counts, main's first among equals (1961-1).
  if (seen.other) found.push(...ENV_READS.slice(1).map((how) => firstBlocked(commands(text, 0, kit, { plain, how }), background)));
  return found.reduce(worse, null);
}
const worse = (a, b) => (b && (!a || RANK[b.kind] > RANK[a.kind]) ? b : a);

// The first of the commands the guard must send to the registry, as longRunning answers, or null.
function firstBlocked(all, background) {
  let dir = null;
  for (const s of all) {
    if (base(s.argv[0]) === "cd") { dir = s.argv.find((w, i) => i > 0 && !isFlag(w)) ?? null; continue; }
    const { kind, name, mention } = s.found;
    if (!s.timeout && (kind === "long" || (kind === "unknown" && (s.op === "&" || background)))) {
      return { kind, name: name ?? base(s.argv[0]), argv: s.argv, assign: s.assign, dir, ...(mention && { mention }) };
    }
  }
  return null;
}

// A word safe to paste into a shell as it is (BARE), else single-quoted.
const BARE = /^[\w@%+=:,./-]+$/;
export const quote = (w) => (BARE.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);

/**
 * The exact registry command for a command longRunning found, ready to paste. script is `node <path to procs.mjs>`. After a
 * `cd` the folder is no longer the repo's root, so a relative script path would not be found there (#844): the line then
 * uses anchored, the same script by its absolute path (script when none is given).
 */
export function registryCommand(found, script, anchored = script) {
  const start = `${found.dir ? anchored : script} start --why "<why you need it>" --until "<when it stops>" --for 120 -- `;
  const env = found.assign.length ? ["env", ...found.assign] : [];
  return `${found.dir ? `cd ${quote(found.dir)} && ` : ""}${start}${[...env, ...found.argv].map(quote).join(" ")}`;
}

// A command from callCommands as [{ text, plain }]. A list gets main's reading (a last word after `-c` is the text; plain only if each word
// is BARE), then its words as they are: with no shell each reaches the program whole, so `["bash", "-c", "pnpm dev", "x"]` runs `pnpm dev` (#2040).
function readings(c) {
  if (!Array.isArray(c)) return [{ text: c }];
  const plain = c.every((w) => BARE.test(w));
  return [{ text: c.length >= 3 && /^-[a-z]*c$/.test(c.at(-2)) ? c.at(-1) : c.join(" "), plain }, { text: c.map(quote).join(" "), plain }];
}

// A shell call whose command the guard can't read in full never passes (#2040, callCommands).
const UNREAD_CALL = "Blocked, and nothing ran: the guard can't read this call's command in full (a value that is an object, or a list word that isn't text). AGENTS.md rule 15 needs it read first. Send the command as text, or as a list of text words.";

// The line put before the block message when only an earlier part that names NODE_OPTIONS made the guard block (#1864). It
// holds none of the command's text: outside text in a quoted argument must never come back as a line to run.
const MENTION_LINE = "An earlier part of this call names NODE_OPTIONS, so the guard can't tell what node would run with. You can run that part in its own Bash call first.";

/**
 * The PreToolUse hook's answer for one tool call (the hook's JSON): the reason to block it, or null to let it run.
 * Only shell tools are looked at. script is `node <path to procs.mjs>`, anchored the same with an absolute path. kit says
 * which words name the kit's own procs.mjs (ownScript), none by default.
 */
export function guardMessage(call, script, anchored = script, registryProblem, kit = NOT_KIT) {
  if (call?.tool_name && !/^(?:bash|shell|local_shell|exec_command)$/i.test(call.tool_name)) return null;
  const input = call?.tool_input, all = callCommands(input), background = input?.run_in_background === true;
  if (!all) return UNREAD_CALL;
  const found = all.flatMap(readings).map((c) => longRunning(c.text, { background, kit, plain: c.plain })).reduce(worse, null);
  if (!found) return null;
  const why = found.kind === "long" ? `\`${found.name}\` is a long-running command`
    : `\`${found.name}\` is started in the background and isn't known to end by itself`;
  const blocked = `Blocked, and nothing ran: ${why}. AGENTS.md rule 15: start every dev server, preview, watcher and background process through the registry, so it is stopped when its task is done.`;
  const limit = "It ends by itself? Run it in the foreground, without & or run_in_background, or limit it: timeout 300 <command>";
  const problem = registryProblem?.(found.dir);
  const first = found.mention ? [MENTION_LINE, blocked] : [blocked];
  if (problem) return [...first, `The registry can't be used (${problem}).`, limit].join("\n");
  return [...first,
    "Run this instead (it starts it in the background, records it, and stops it after 2 hours at most). Fill in --why and --until:",
    `  ${registryCommand(found, script, anchored)}`,
    `Its first line names the id. When you are done with it, stop it: ${found.dir ? anchored : script} stop <id>`,
    limit].join("\n");
}
