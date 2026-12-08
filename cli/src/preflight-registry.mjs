// Preflight's npm registry probe, shared by build preflight and /back.
import { existsSync, lstatSync, mkdtempSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { outsideOrUnread } from "./preflight-layout.mjs";
import { CLOSED, cause, ladder, NO_AWAY, selfFix, shown, UNREAD } from "./preflight-output.mjs";
import { notOwnFolder } from "./preflight-owner.mjs";
import { small } from "./preflight-versions.mjs";

// What makes a project need an install (#983): with none, a failing registry row doesn't stop the build. No package.json
// still needs one, as the app's scaffold installs its packages. A package.json that doesn't parse counts as needing one.
const DEPS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"];
const INSTALL_FILES = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "yarn.lock", "bun.lock", "bun.lockb"];
/** Why this project needs an install, in words for the ladder, or null when it needs none. */
export function installNeed(dir, pkg) {
  if (!existsSync(join(dir, "package.json"))) return "there's no package.json yet, and the app's scaffold installs its packages";
  if (!pkg || typeof pkg !== "object") return "package.json doesn't parse, so it counts as needing an install";
  const count = DEPS.reduce((n, key) => n + (pkg[key] && typeof pkg[key] === "object" ? Object.keys(pkg[key]).length : 0), 0);
  if (count) return `package.json declares ${count} ${count === 1 ? "dependency" : "dependencies"}`;
  if (pkg.workspaces) return "package.json lists workspaces";
  const file = INSTALL_FILES.find((name) => existsSync(join(dir, name)));
  return file ? `${file} is here` : null;
}

// Before the read, npm runs from the folder outside the repo, so no packageManager pin or .npmrc of the repo's is in
// scope. The registry the repo's .npmrc names is passed by hand, only when it is a plain URL.
const PLAIN_REGISTRY = /^registry[ \t]*=[ \t]*(https?:\/\/[\w.-]+(:\d{1,5})?(\/[\w./-]*)?)[ \t]*$/m;

/** Checks the registry with npm from the repo once it is marked read, or from scratch before the mark. need: why the project needs an install, or null. */
export async function checkRegistry(dir, tool, sys, pm, safe, need = null) {
  if (safe.closed) return { status: "limited", detail: CLOSED };
  const named = safe.read ? null : PLAIN_REGISTRY.exec(small(join(dir, ".npmrc")))?.[1];
  const how = safe.read ? { cwd: dir } : safe.away;
  if (!how) return { status: "limited", detail: NO_AWAY };
  // Global mode reads no project .npmrc: one another user put in a shared folder above, such as /tmp, would name its
  // registry and settings (#232). Unlike --prefix=., it leaves npm's own global npmrc where npm puts it, and passes no path.
  const pick = [...(safe.read ? [] : ["--location=global"]), ...(named ? [`--registry=${named}`] : [])];
  const npm = safe.local ? await localNpm(sys, how, pick, safe) : { run: (args, opts) => sys.run("npm", args, opts) };
  if (npm.row) return npm.row;
  const url = await npm.run(["config", "get", "registry", ...pick], how);
  if (url === MOVED) return unrecorded(SCRATCH_MOVED);
  if (!url) return safe.local ? unrecorded(GONE) : noNpm(sys, safe, need);
  // Node before 18.17 has no URL.canParse: then plain words, and the versions row says Node is too old.
  const raw = url.out.trim();
  const host = shown(URL.canParse?.(raw) ? new URL(raw).host : null, "host", "the registry in .npmrc");
  // The metadata of one package, fresh from the registry the project's .npmrc names. npm honours the session's proxy.
  const meta = await npm.run(["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000", ...pick], { ...how, timeout: 30000 });
  if (meta === MOVED) return unrecorded(SCRATCH_MOVED);
  if (!meta && safe.local) return unrecorded(GONE);
  if (meta?.ok) return { status: "ok", detail: `${host} answered` };
  const code = cause(meta?.out, "no answer");
  return { status: "blocked", detail: `${host} didn't answer (${code})`, ladder: ladder("registry", tool, { host, pm, platform: sys.platform }) };
}

// Local mode (/back, #1196): npm's cache and logs folder can resolve inside a checkout, from the repo's npm settings or
// an npm_config_* variable, and every npm command writes a log there. So npm's own launcher says where they are first, and
// only a folder inside the repo moves to a scratch folder. Never a wrapper around the launcher: that broke corepack and
// npm.cmd's prefix helper (#1172). The move goes in the environment, as cmd.exe takes only plain words in arguments.
const WRITES = [["cache", "npm_config_cache"], ["logs-dir", "npm_config_logs_dir"]];
const MOVED = Symbol("scratch folder moved");
const GONE = "npm went missing partway through the check, so the registry wasn't checked: run preflight again";
const NO_SCRATCH = "npm's cache or logs folder is inside the repo, and no scratch folder outside it that only this user can write could be made";
const SCRATCH_MOVED = "npm's scratch folder changed during the check, so the registry wasn't checked: run preflight again";
// A row that leaves no passing local record, whatever the other rows say.
const unrecorded = (detail) => ({ status: "limited", detail, recordable: false });

/** How the registry commands start in local mode: { run } like sys.run, or { row } when they can't start. */
async function localNpm(sys, how, pick, safe) {
  // --logs-max=0: this read writes no log, wherever logs-dir points. It changes no path npm reads.
  const got = await sys.run("npm", ["config", "get", ...WRITES.map(([key]) => key), "--logs-max=0", ...pick], how);
  if (!got) return { row: unrecorded(`${noNpm(sys, safe, null).detail}, so the registry wasn't checked`) };
  const lines = got.ok ? got.out.split("\n").map((line) => line.trim()) : [];
  // A value npm didn't print, or one that can't be shown to be outside every checkout, counts as inside.
  const inside = WRITES.filter(([key]) => {
    const value = lines.find((line) => line.startsWith(`${key}=`))?.slice(key.length + 1);
    const real = value && isAbsolute(value) ? nearestReal(value) : null;
    return !real || !safe.layout || outsideOrUnread(real, safe.layout) !== true;
  });
  if (!inside.length) return { run: (args, opts) => sys.run("npm", args, opts) };
  const scratch = safe.away?.cwd && scratchFolder(safe.away.cwd, safe.layout, sys.platform);
  if (!scratch) return { row: unrecorded(NO_SCRATCH) };
  // Every spelling npm reads of the same setting goes, so the one set here is the one npm uses.
  const given = { ...sys.env, ...how.env };
  const same = (name, key) => name.toLowerCase().startsWith("npm_config_") && name.slice(11).replaceAll("_", "-").toLowerCase() === key;
  const env = Object.fromEntries(Object.keys(given).filter((name) => inside.some(([key]) => same(name, key))).map((name) => [name, undefined]));
  for (const [key, name] of inside) env[name] = join(scratch.dir, key);
  return { run: (args, opts) => (scratch.ready() ? sys.run("npm", args, { ...opts, env: { ...opts.env, ...env } }) : MOVED) };
}

/**
 * The real path of the nearest folder that is there, at or above a folder npm names: npm makes the rest under it, and
 * a path under a folder outside every checkout is outside too. Null when it can't be read.
 */
function nearestReal(path) {
  for (let at = path; ; at = dirname(at)) {
    try {
      return realpathSync.native(at);
    } catch (error) {
      if ((error.code !== "ENOENT" && error.code !== "ENOTDIR") || dirname(at) === at) return null;
    }
  }
}

/** A new folder in base, checked before each use: the same entry, this user's alone, and outside every checkout. */
function scratchFolder(base, layout, platform) {
  let dir, made;
  try {
    dir = mkdtempSync(join(base, "npm-"));
    made = lstatSync(dir, { bigint: true });
  } catch {
    // No folder can be made in base: the row stays limited. Base and anything in it go when the probes end.
    return null;
  }
  const ready = () => {
    try {
      const now = lstatSync(dir, { bigint: true });
      return now.dev === made.dev && now.ino === made.ino && !notOwnFolder(dir, { platform }) && outsideOrUnread(realpathSync.native(dir), layout) === true;
    } catch {
      return false;
    }
  };
  return layout && ready() ? { dir, ready } : null;
}

// No npm on the PATH the probe used (#983). Node ships npm in its own folder, so that folder is looked in too, and a PATH
// folder left off before the read may hold it: either way it is found, not run, and never called missing.
function noNpm(sys, safe, need) {
  if (safe.unread) return { status: "limited", detail: UNREAD("npm") };
  if (!safe.read && sys.has("npm")) return { status: "limited", detail: "npm is on PATH, in a folder left off before the read (named below): checked after the repo is read" };
  const near = dirname(sys.execPath ?? process.execPath);
  if (sys.has("npm", { PATH: near })) {
    const at = shown(near, "path", null);
    const put = !at ? "put the folder of the Node that runs preflight on PATH"
      : sys.platform === "win32" ? `\`$env:Path = "${at};" + $env:Path\` (PowerShell)` : `\`export PATH="${at}:$PATH"\``;
    return { status: "fix", detail: `npm is next to this Node${at ? `, in ${at}` : ""}, but that folder isn't on PATH`,
      ladder: selfFix(`${put}, so npm is found, then run preflight again.`) };
  }
  const why = need ? `This project needs it: ${need}.` : "Nothing here needs it yet (package.json declares no dependencies); an install will.";
  return { status: "blocked", detail: "npm isn't installed", ladder: [
    { rung: 1, text: "In the sandbox: An npm already on this machine: a version manager's (`nvm use`, `fnm use` or `volta`), if one is installed. This Node has no npm next to it." },
    { rung: 4, text: `The person, last: Install npm: it comes with Node from https://nodejs.org, or \`corepack enable npm\` adds it. ${why} Preflight checks the registry with npm too.` },
  ] };
}
