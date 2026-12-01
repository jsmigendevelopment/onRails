import { join } from "node:path";
import { CLOSED, cause, ladder, NO_AWAY, shown, UNREAD } from "./preflight-output.mjs";
import { small } from "./preflight-versions.mjs";

// Outside the repo, pass only a plain registry URL from its .npmrc.
const PLAIN_REGISTRY = /^registry[ \t]*=[ \t]*(https?:\/\/[\w.-]+(:\d{1,5})?(\/[\w./-]*)?)[ \t]*$/m;

/** Ask npm for fresh package metadata from the configured registry. */
export async function checkRegistry(dir, tool, sys, pm, safe) {
  if (safe.closed) return { status: "limited", detail: CLOSED };
  const how = safe.read ? { cwd: dir } : safe.away;
  if (!how) return { status: "limited", detail: NO_AWAY };
  // The legacy unread probe still passes a plain project registry as on main.
  const named = safe.read || safe.localGit ? null : PLAIN_REGISTRY.exec(small(join(dir, ".npmrc")))?.[1];
  // Global mode avoids reading a project .npmrc in a shared ancestor of the scratch folder (#232).
  const pick = [...(safe.read ? [] : ["--location=global"]), ...(named ? [`--registry=${named}`] : [])];
  if (safe.localGit) {
    const scratch = safe.away?.cwd;
    // npm expands ${name} in path options, and cmd.exe expands percent variables even in quotes.
    if (!scratch || scratch.includes("${") || (sys.platform === "win32" && scratch.includes("%"))) {
      return { status: "limited", detail: NO_AWAY };
    }
    pick.push(`--cache=${join(scratch, "npm-cache")}`, `--logs-dir=${join(scratch, "npm-logs")}`, "--logs-max=0");
  }
  const url = await sys.run("npm", ["config", "get", "registry", ...pick], how);
  if (!url) return safe.unread ? { status: "limited", detail: UNREAD("npm") } : { status: "blocked", detail: "npm isn't installed", ladder: ladder("versions", tool) };
  // Node before 18.17 has no URL.canParse: then plain words, and the versions row says Node is too old.
  const raw = url.out.trim();
  const host = shown(URL.canParse?.(raw) ? new URL(raw).host : null, "host", "the registry in .npmrc");
  const meta = await sys.run("npm", ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000", ...pick], { ...how, timeout: 30000 });
  if (meta?.ok) return { status: "ok", detail: `${host} answered` };
  const code = cause(meta?.out, "no answer");
  return { status: "blocked", detail: `${host} didn't answer (${code})`, ladder: ladder("registry", tool, { host, pm, platform: sys.platform }) };
}
