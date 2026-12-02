// GitHub identity for the loop (#932). The installed script runs in the repo after it has been read.
//   node .agents/skills/ask/scripts/preflight-identity.mjs [--unattended]
// The preflight table and doctor share the response checks. Only fixed verdicts leave this module.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// --preserve-symlinks-main leaves import.meta.url at the link, which may have no sibling scripts.
const ownPath = realpathSync(fileURLToPath(import.meta.url));
const ownUrl = pathToFileURL(ownPath);
const [{ effectiveAutomationLevel }, { OWNER_LOGIN, readIdentityProfile, repositorySlug }, { githubRepo }, { realSys }] = await Promise.all([
  import(new URL("./automation-level.mjs", ownUrl)),
  import(new URL("./identity-profile.mjs", ownUrl)),
  import(new URL("./preflight-ci.mjs", ownUrl)),
  import(new URL("./preflight-sys.mjs", ownUrl)),
]);

export const IDENTITY_GUIDE = ".agents/skills/secrets/references/agent-identity.md";
export const identityLabel = (verdict) => `GitHub agent identity · ${verdict}`;
const USER = ["api", "--include", "user"];
const OWNER_USER = ["api", "--include", "--hostname", "github.com", "user"];
const INSTALLATION = ["api", "--include", "installation/repositories"];
const ORIGIN = ["remote", "get-url", "origin"];
const ORIGIN_ALL = ["remote", "get-url", "--all", "origin"];
const PUSH_ALL = ["remote", "get-url", "--push", "--all", "origin"];
const HTTPS_ORIGIN = /^https:\/\/(?:[A-Z0-9._~!$&'()*+,;=:%-]+@)?github\.com(?::\d{1,5})?\/(.+)$/i;
const SSH_ORIGIN = /^ssh:\/\/(?:[A-Z0-9._-]+@)?github\.com(?::\d{1,5})?\/(.+)$/i;
const SCP_ORIGIN = /^(?:[A-Z0-9._-]+@)?github\.com:\/?(.+)$/i;
const LOGIN = /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/i;
const SCOPE = /^x-oauth-scopes$/i;
const BROAD = /^(?:repo|workflow|delete_repo|admin:.+)$/i;
const PROHIBITED_CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/;
const LEVELS = new Set(["hands-on", "recommended", "custom", "full"]);
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decode(bytes) {
  try {
    return bytes ? UTF8.decode(bytes) : "";
  } catch {
    return ""; // Invalid output cannot establish an identity.
  }
}

function originRepository(output) {
  // Remove only Git's line terminator. Multiple URLs must never establish the scope.
  const url = output.replace(/\r?\n$/, "");
  const path = (HTTPS_ORIGIN.exec(url) ?? SSH_ORIGIN.exec(url) ?? SCP_ORIGIN.exec(url))?.[1];
  return repositorySlug(path?.replace(/\/$/, "").replace(/\.git$/i, ""));
}

function readOrigin(dir, sys, args) {
  const remote = sys.identity?.("git", args, dir);
  return remote?.ok ? decode(remote.stdout) : "";
}

function response(text) {
  const boundary = /\r?\n\r?\n/.exec(text ?? "");
  if (!boundary) return null;
  const [statusLine, ...headers] = text.slice(0, boundary.index).split(/\r?\n/);
  // Line endings frame the response. A control left inside a field is malformed.
  if ([statusLine, ...headers].some((line) => PROHIBITED_CONTROL.test(line))) return null;
  const status = /^HTTP\/\d+(?:\.\d+)? (\d{3})(?: .*)?$/.exec(statusLine)?.[1];
  if (!status) return null;
  let scopes;
  for (const line of headers) {
    const field = /^([!#$%&'*+.\^_`|~\w-]+):[ \t]*(.*)$/.exec(line);
    if (!field) return null;
    if (SCOPE.test(field[1])) {
      if (scopes !== undefined) return null;
      scopes = field[2].trim();
      if (scopes && !/^[a-z0-9_-]+(?::[a-z0-9_-]+)?(?:[ \t]*,[ \t]*[a-z0-9_-]+(?::[a-z0-9_-]+)?)*$/i.test(scopes)) return null;
    }
  }
  try {
    const body = JSON.parse(text.slice(boundary.index + boundary[0].length), (key, value) => {
      if (PROHIBITED_CONTROL.test(key) || (typeof value === "string" && PROHIBITED_CONTROL.test(value))) {
        throw new SyntaxError("Control character in the response body");
      }
      return value;
    });
    return { status: Number(status), scopes, body };
  } catch {
    return null; // A partial or non-JSON response proves no identity.
  }
}

// Null means /user returned the App-specific refusal. Verify it against an installation-only endpoint.
function userIdentity(ok, text, repo) {
  const result = response(text);
  if (!ok && result?.status === 403 && result.scopes === undefined && result.body?.message === "Resource not accessible by integration") return null;
  const login = result?.body?.login;
  if (!ok || result?.status !== 200 || typeof login !== "string" || !LOGIN.test(login)) return { verdict: "unknown" };
  const owner = repo?.split("/")[0];
  const matchesOwner = owner?.toLowerCase() === login.toLowerCase();
  // The remote parser accepts repository path characters that are invalid in an owner login.
  const ownership = OWNER_LOGIN.test(owner ?? "") && OWNER_LOGIN.test(login) ? (matchesOwner ? "owner" : "other") : undefined;
  const broad = result.scopes?.split(",").some((scope) => BROAD.test(scope.trim()));
  const verdict = broad ? "broad" : matchesOwner ? "personal" : "unknown";
  return { verdict: result.scopes === undefined ? "narrow" : verdict, ownership };
}

function installationVerdict(ok, text) {
  const result = response(text);
  const count = result?.body?.total_count;
  return ok && result?.status === 200 && result.scopes === undefined
    && Number.isSafeInteger(count) && count >= 0 && Array.isArray(result.body.repositories) ? "narrow" : "unknown";
}

function checkIdentity(dir, sys, repository) {
  const user = sys.identity?.("gh", USER, dir);
  if (user?.pathMismatch) return { verdict: "unknown", pathMismatch: true };
  const origin = readOrigin(dir, sys, repository ? ORIGIN_ALL : ORIGIN);
  const scoped = repository && originRepository(origin) === repository;
  const repo = scoped ? repository : githubRepo(repository ? origin.split("\n", 1)[0] : origin);
  const identity = userIdentity(user?.ok, decode(user?.stdout), repo);
  if (identity === null) {
    const installation = sys.identity("gh", INSTALLATION, dir);
    return { verdict: installationVerdict(installation?.ok, decode(installation?.stdout)), pathMismatch: installation?.pathMismatch };
  }
  if (!repository || identity.verdict === "narrow") return identity;
  // Git can rewrite fetch and push URLs independently, and a push can have several destinations.
  if (!scoped || originRepository(readOrigin(dir, sys, PUSH_ALL)) !== repository) return { ...identity, repositoryMismatch: true };
  if (identity.ownership !== "owner") return identity;
  // A matching username on an Enterprise host does not establish the github.com owner's identity.
  const verified = sys.identity("gh", OWNER_USER, dir);
  if (verified?.pathMismatch) return { verdict: "unknown", pathMismatch: true };
  const confirmed = userIdentity(verified?.ok, decode(verified?.stdout), repo);
  if (!confirmed) return { verdict: "unknown" };
  if (confirmed.verdict === "narrow" && confirmed.ownership !== "owner") return { ...confirmed, verdict: "unknown" };
  return confirmed;
}

/** The verdict shared by the standalone check, preflight and doctor. */
export function preflightIdentity(dir, sys = realSys()) {
  return checkIdentity(dir, sys).verdict;
}

function projectText(dir, path, limit = Infinity) {
  const file = join(dir, path);
  try {
    const stat = statSync(file);
    return stat.isFile() && stat.size < limit ? UTF8.decode(readFileSync(file)) : null;
  } catch (error) {
    return error.code === "ENOENT" ? "" : null; // Unreadable configuration cannot establish a level or an override.
  }
}

/** Prints the identity verdict and returns the status of the standalone check. */
export function main(argv, { dir = process.cwd(), sys = realSys(), write = (line) => process.stdout.write(line) } = {}) {
  if (argv.length && (argv.length !== 1 || argv[0] !== "--unattended")) {
    write("Usage: preflight-identity.mjs [--unattended]\n");
    return 2;
  }
  const unattended = argv[0] === "--unattended";
  const profile = unattended ? readIdentityProfile(projectText(dir, "docs/profile.toml", 1 << 20)) : null;
  const level = unattended ? effectiveAutomationLevel(projectText(dir, "docs/stack.md"), profile === null ? null : profile.automation) : null;
  const allowOwner = level === "full" && profile?.allowPersonalLogin === true;
  const repository = allowOwner ? profile.repository : undefined;
  const { verdict, ownership, pathMismatch, repositoryMismatch } = checkIdentity(dir, sys, repository);
  const label = identityLabel(verdict);
  const see = `See ${IDENTITY_GUIDE}`;
  const reason = pathMismatch ? "The first gh on PATH differs from the trusted gh. " : "";
  let line = verdict === "narrow" ? label : `${label}. ${reason}${see}`;
  let code = verdict === "narrow" ? 0 : 1;
  if (unattended) {
    if (!LEVELS.has(level)) {
      line = `${label}. Unattended start refused. Set the automation level in docs/stack.md. ${reason}${see}`;
      code = 1;
    } else if (verdict !== "narrow" && level !== "full") {
      line = `FYI · ${line}`;
      code = 0;
    } else if (!pathMismatch && verdict !== "narrow" && repository && !repositoryMismatch && ownership === "owner") {
      line = `${label}. The profile lifted the refusal ([identity] allow_personal_login = true). Verified repository owner login. ${see}`;
      code = 0;
    } else if (verdict !== "narrow") {
      let detail = "";
      if (allowOwner && !repository) {
        detail = profile.repositoryInvalid ? "`repository` under [identity] must be a GitHub `owner/name`. " : 'Add `repository = "<owner>/<name>"` under [identity] to scope the lift. ';
      }
      // A mismatched origin is the whole reason: the login was never checked against the configured owner.
      if (repositoryMismatch) detail += "Origin must have one fetch URL and one push URL for the configured GitHub repository. ";
      else if (repository) {
        detail += ownership === "other" ? "The login belongs to a different GitHub account. " : "Could not verify the repository owner login. ";
        if (ownership === "other" && verdict === "unknown") detail += "No broad scopes were reported. ";
      }
      line = `${label}. Unattended start refused on Full. ${reason}${detail}${see}`;
    }
  }
  write(`${line}\n`);
  return code;
}

// Also recognize the script when the installed skill is symlinked.
function startedHere() {
  try {
    return process.argv[1] && realpathSync(process.argv[1]) === ownPath;
  } catch {
    return false;
  }
}

if (startedHere()) process.exitCode = main(process.argv.slice(2));
