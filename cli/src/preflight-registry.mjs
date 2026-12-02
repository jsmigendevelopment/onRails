// Preflight's npm registry probe, shared by build preflight and /back.
import { join } from "node:path";
import { CLOSED, cause, ladder, NO_AWAY, shown, UNREAD } from "./preflight-output.mjs";
import { small } from "./preflight-versions.mjs";

// Before the read, npm runs from the folder outside the repo, so no packageManager pin or .npmrc of the repo's is in
// scope. The registry the repo's .npmrc names is passed by hand, only when it is a plain URL.
const PLAIN_REGISTRY = /^registry[ \t]*=[ \t]*(https?:\/\/[\w.-]+(:\d{1,5})?(\/[\w./-]*)?)[ \t]*$/m;

/** Checks the registry with npm from the repo once it is marked read, or from scratch before the mark. */
export async function checkRegistry(dir, tool, sys, pm, safe) {
  if (safe.closed) return { status: "limited", detail: CLOSED };
  const named = safe.read ? null : PLAIN_REGISTRY.exec(small(join(dir, ".npmrc")))?.[1];
  const how = safe.read ? { cwd: dir } : safe.away;
  if (!how) return { status: "limited", detail: NO_AWAY };
  // Global mode reads no project .npmrc: one another user put in a shared folder above, such as /tmp, would name its
  // registry and settings (#232). Unlike --prefix=., it leaves npm's own global npmrc where npm puts it, and passes no path.
  const pick = [...(safe.read ? [] : ["--location=global"]), ...(named ? [`--registry=${named}`] : [])];
  const url = await sys.run("npm", ["config", "get", "registry", ...pick], how);
  if (!url) return safe.unread ? { status: "limited", detail: UNREAD("npm") } : { status: "blocked", detail: "npm isn't installed", ladder: ladder("versions", tool) };
  // Node before 18.17 has no URL.canParse: then plain words, and the versions row says Node is too old.
  const raw = url.out.trim();
  const host = shown(URL.canParse?.(raw) ? new URL(raw).host : null, "host", "the registry in .npmrc");
  // The metadata of one package, fresh from the registry the project's .npmrc names. npm honours the session's proxy.
  const meta = await sys.run("npm", ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000", ...pick], { ...how, timeout: 30000 });
  if (meta?.ok) return { status: "ok", detail: `${host} answered` };
  const code = cause(meta?.out, "no answer");
  return { status: "blocked", detail: `${host} didn't answer (${code})`, ladder: ladder("registry", tool, { host, pm, platform: sys.platform }) };
}
