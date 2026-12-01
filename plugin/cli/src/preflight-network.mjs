import { join } from "node:path";
import { CLOSED, cause, ladder, NO_AWAY, shown, UNREAD } from "./preflight-output.mjs";
import { small } from "./preflight-versions.mjs";

// Before the read, npm runs from the folder outside the repo, so no packageManager pin or .npmrc of the repo's is in
// scope. The registry the repo's .npmrc names is passed by hand, only when it is a plain URL.
const PLAIN_REGISTRY = /^registry[ \t]*=[ \t]*(https?:\/\/[\w.-]+(:\d{1,5})?(\/[\w./-]*)?)[ \t]*$/m;

/** Checks whether the selected package registry answers. */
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

// Before the read, git ls-remote runs from outside the repo against the remote's URL, so no setting in the repo's
// .git/config (an upload-pack, an ssh command, a protocol) is read. Only a URL in a plain https or ssh form is used,
// and an https one with no user or token in it, so no secret is put on a command line.
const PLAIN_REMOTE = /^(https?:\/\/[^\s@-][^\s@]*|ssh:\/\/([\w.-]+@)?[A-Za-z0-9][\w.-]*(:\d{1,5})?\/\S+|[\w.-]+@[A-Za-z0-9][\w.-]*:[^\s-]\S*)$/;

/** Checks whether the GitHub API and the checkout's remote answer. */
export async function checkGithub(dir, sys, safe) {
  if (safe.closed) return { status: "limited", detail: CLOSED };
  const remote = await sys.run("git", ["remote", "get-url", "origin"], { cwd: dir, ...safe.git });
  const url = remote?.ok ? remote.out.trim().split("\n")[0] : "";
  const away = safe.read ? { cwd: dir } : safe.away;
  if (!away) return { status: "limited", detail: NO_AWAY };
  // `gh api rate_limit` is free and proves the API answers. `gh auth status` can fail while the API works (a proxied token).
  const api = await sys.run("gh", ["api", "rate_limit"], away);
  const plain = safe.read || PLAIN_REMOTE.test(url);
  const push = url && plain ? await sys.run("git", ["ls-remote", "--heads", safe.read ? "origin" : url], { ...away, timeout: 20000 }) : null;
  if (api?.ok && (!url || push?.ok)) return { status: "ok", detail: url ? "the remote and the API answer" : "the API answers; no remote yet" };
  const why = !api ? (safe.unread ? UNREAD("gh") : "gh isn't installed") : !api.ok ? "gh isn't signed in, or the API is limited"
    : plain ? "the remote didn't answer" : "the remote's URL isn't a plain https or ssh one, so it's checked after the repo is read";
  const mode = url && push?.ok ? "pushes work, so the loop queues the API steps (local mode)" : "the loop runs in local mode, with issues as files";
  return { status: "limited", detail: `${why}: ${mode}. \`gh auth login\` is the person's step, when they want GitHub` };
}
