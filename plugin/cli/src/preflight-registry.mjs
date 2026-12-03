// Preflight's npm registry probe, shared by build preflight and /back.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { CLOSED, cause, ladder, NO_AWAY, selfFix, shown, UNREAD } from "./preflight-output.mjs";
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
  const url = await sys.run("npm", ["config", "get", "registry", ...pick], how);
  if (!url) return noNpm(sys, safe, need);
  // Node before 18.17 has no URL.canParse: then plain words, and the versions row says Node is too old.
  const raw = url.out.trim();
  const host = shown(URL.canParse?.(raw) ? new URL(raw).host : null, "host", "the registry in .npmrc");
  // The metadata of one package, fresh from the registry the project's .npmrc names. npm honours the session's proxy.
  const meta = await sys.run("npm", ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000", ...pick], { ...how, timeout: 30000 });
  if (meta?.ok) return { status: "ok", detail: `${host} answered` };
  const code = cause(meta?.out, "no answer");
  return { status: "blocked", detail: `${host} didn't answer (${code})`, ladder: ladder("registry", tool, { host, pm, platform: sys.platform }) };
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
