import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { outsideOrUnread, repoLayout, tempFolders } from "./preflight-layout.mjs";
import { CLOSED, cause, ladder, NO_AWAY, shown, UNREAD } from "./preflight-output.mjs";
import { small } from "./preflight-versions.mjs";

// Outside the repo, pass only a plain registry URL from its .npmrc.
const PLAIN_REGISTRY = /^registry[ \t]*=[ \t]*(https?:\/\/[\w.-]+(:\d{1,5})?(\/[\w./-]*)?)[ \t]*$/m;

const UNVERIFIED = { status: "limited", detail: "npm's cache and log write paths could not be kept outside the checkout", recordable: false };

// npm can create paths that don't exist yet. Check the nearest existing ancestor in that case.
function outsideWritePath(path, layout) {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  try {
    return outsideOrUnread(realpathSync.native(path), layout);
  } catch (error) {
    if (error.code !== "ENOENT" || dirname(path) === path) return null;
    // A dangling symlink is an unverified destination, even if its parent is outside.
    if (lstatSync(path, { throwIfNoEntry: false })) return null;
    return outsideWritePath(dirname(path), layout);
  }
}

function writeFlags(result, dir, sys, safe) {
  const layout = safe.layout === undefined ? repoLayout(dir) : safe.layout;
  if (!result.ok || !layout) return null;
  let paths;
  try {
    const { cache, logs } = JSON.parse(result.out);
    paths = { cache, "logs-dir": logs ?? join(cache, "_logs") };
    paths = Object.entries(paths).map(([flag, path]) => [flag, outsideWritePath(path, layout)]);
  } catch {
    // Broken npm config or an unreadable path can't establish that the writes stay outside.
    return null;
  }
  if (paths.some(([, outside]) => outside === null)) return null;
  const pin = paths.filter(([, outside]) => !outside);
  if (!pin.length) return { args: [] };

  // npm expands ${name} in paths, and cmd.exe expands percent variables even in quotes.
  const accepts = (path) => path && !path.includes("${") && (sys.platform !== "win32" || !/["%\r\n]/.test(path));
  const fallback = accepts(safe.away?.cwd) ? null : tempFolders(dir, sys.platform, layout, safe.bases, accepts);
  const scratch = fallback ? fallback.away?.cwd : safe.away.cwd;
  if (!scratch) {
    fallback?.remove();
    return null;
  }
  return { args: pin.map(([flag]) => `--${flag}=${join(scratch, flag === "cache" ? "npm-cache" : "npm-logs")}`), remove: fallback?.remove };
}

/** Ask npm for fresh package metadata from the configured registry. */
export async function checkRegistry(dir, tool, sys, pm, safe) {
  if (safe.closed) return { status: "limited", detail: CLOSED };
  const how = safe.read ? { cwd: dir } : safe.away;
  if (!how) return { status: "limited", detail: NO_AWAY };
  const named = safe.read ? null : PLAIN_REGISTRY.exec(small(join(dir, ".npmrc")))?.[1];
  // Global mode avoids reading a project .npmrc in a shared ancestor of the scratch folder (#232).
  const pick = [...(safe.read ? [] : ["--location=global"]), ...(named ? [`--registry=${named}`] : [])];
  const missing = () => !safe.read && safe.unread ? { status: "limited", detail: UNREAD("npm") }
    : { status: "blocked", detail: "npm isn't installed", ladder: ladder("versions", tool) };
  const config = ["config", "get", "registry", ...pick];
  const view = ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000", ...pick];
  let writes = { args: [] };
  if (safe.localGit) {
    const resolved = await sys.npmWritePaths(config, how);
    if (resolved === null) return { ...missing(), recordable: false };
    writes = writeFlags(resolved, dir, sys, safe);
    if (!writes) return UNVERIFIED;
  }
  try {
    const url = await sys.run("npm", [...config, ...writes.args], how);
    if (!url) return missing();
    // Node before 18.17 has no URL.canParse: then plain words, and the versions row says Node is too old.
    const raw = url.out.trim();
    const host = shown(URL.canParse?.(raw) ? new URL(raw).host : null, "host", "the registry in .npmrc");
    const meta = await sys.run("npm", [...view, ...writes.args], { ...how, timeout: 30000 });
    if (meta?.ok) return { status: "ok", detail: `${host} answered` };
    const code = cause(meta?.out, "no answer");
    return { status: "blocked", detail: `${host} didn't answer (${code})`, ladder: ladder("registry", tool, { host, pm, platform: sys.platform }) };
  } finally {
    writes.remove?.();
  }
}
