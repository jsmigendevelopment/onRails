import { join } from "node:path";
import { CLOSED, cause, ladder, NO_AWAY, shown, UNREAD } from "./preflight-output.mjs";
import { small } from "./preflight-versions.mjs";

// Outside the repo, pass only a plain registry URL from its .npmrc.
const PLAIN_REGISTRY = /^registry[ \t]*=[ \t]*(https?:\/\/[\w.-]+(:\d{1,5})?(\/[\w./-]*)?)[ \t]*$/m;
const NPM_PATH = /^npm_config_(?:cache|logs[-_]dir|logs[-_]max|userconfig|globalconfig|prefix)$/i;

function localNpmEnv(env, scratch) {
  // npm accepts dash and underscore spellings. Override only these settings to keep inherited registry URLs and auth.
  const overrides = Object.fromEntries(Object.keys(env).filter((key) => NPM_PATH.test(key)).map((key) => [key, undefined]));
  return {
    ...overrides,
    NPM_CONFIG_CACHE: join(scratch, "npm-cache"),
    NPM_CONFIG_LOGS_DIR: join(scratch, "npm-logs"),
    NPM_CONFIG_LOGS_MAX: "0",
    NPM_CONFIG_USERCONFIG: join(scratch, "user.npmrc"),
    NPM_CONFIG_GLOBALCONFIG: join(scratch, "global.npmrc"),
    NPM_CONFIG_PREFIX: scratch,
  };
}

/** Ask npm for fresh package metadata from the configured registry. */
export async function checkRegistry(dir, tool, sys, pm, safe) {
  if (safe.closed) return { status: "limited", detail: CLOSED };
  const named = safe.read ? null : PLAIN_REGISTRY.exec(small(join(dir, ".npmrc")))?.[1];
  let how = safe.read ? { cwd: dir } : safe.away;
  if (!how) return { status: "limited", detail: NO_AWAY };
  // Local preflight keeps npm's writes in the scratch folder.
  if (safe.localGit) how = { ...how, env: { ...how.env, ...localNpmEnv(sys.env, how.cwd) } };
  // Global mode avoids reading a project .npmrc in a shared ancestor of the scratch folder (#232).
  const pick = [...(safe.read ? [] : ["--location=global"]), ...(named ? [`--registry=${named}`] : [])];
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
