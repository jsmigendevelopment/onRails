// GitHub identity for the loop (#932). The installed script runs in the repo after it has been read.
//   node .agents/skills/ask/scripts/preflight-identity.mjs [--unattended]
// The preflight table and doctor share the response checks. Only fixed verdicts leave this module.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// --preserve-symlinks-main leaves import.meta.url at the link, which may have no sibling scripts.
const ownPath = realpathSync(fileURLToPath(import.meta.url));
const ownUrl = pathToFileURL(ownPath);
const [{ automationLevel }, { profileAllowsPersonalLogin }, { githubRepo }, { realSys }] = await Promise.all([
  import(new URL("./automation-level.mjs", ownUrl)),
  import(new URL("./identity-profile.mjs", ownUrl)),
  import(new URL("./preflight-ci.mjs", ownUrl)),
  import(new URL("./preflight-sys.mjs", ownUrl)),
]);

export const IDENTITY_GUIDE = ".agents/skills/secrets/references/agent-identity.md";
export const identityLabel = (verdict) => `GitHub agent identity · ${verdict}`;
const USER = ["api", "--include", "user"];
const INSTALLATION = ["api", "--include", "installation/repositories"];
const ORIGIN = ["remote", "get-url", "origin"];
const LOGIN = /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/i;
const SCOPE = /^x-oauth-scopes$/i;
const BROAD = /^(?:repo|workflow|delete_repo|admin:.+)$/i;
const LEVELS = new Set(["hands-on", "recommended", "custom", "full"]);
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decode(bytes) {
  try {
    return bytes ? UTF8.decode(bytes) : "";
  } catch {
    return ""; // Invalid output cannot establish an identity.
  }
}

function response(text) {
  const boundary = /\r?\n\r?\n/.exec(text ?? "");
  if (!boundary) return null;
  const [statusLine, ...headers] = text.slice(0, boundary.index).split(/\r?\n/);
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
    return { status: Number(status), scopes, body: JSON.parse(text.slice(boundary.index + boundary[0].length)) };
  } catch {
    return null; // A partial or non-JSON response proves no identity.
  }
}

// Null means /user returned the App-specific refusal. Verify it against an installation-only endpoint.
function userVerdict(ok, text, origin) {
  const result = response(text);
  if (!ok && result?.status === 403 && result.scopes === undefined && result.body?.message === "Resource not accessible by integration") return null;
  const login = result?.body?.login;
  if (!ok || result?.status !== 200 || typeof login !== "string" || !LOGIN.test(login)) return "unknown";
  if (result.scopes === undefined) return "narrow";
  if (result.scopes.split(",").some((scope) => BROAD.test(scope.trim()))) return "broad";
  const owner = githubRepo(origin)?.split("/")[0];
  return owner?.toLowerCase() === login.toLowerCase() ? "personal" : "unknown";
}

function installationVerdict(ok, text) {
  const result = response(text);
  const count = result?.body?.total_count;
  return ok && result?.status === 200 && result.scopes === undefined
    && Number.isSafeInteger(count) && count >= 0 && Array.isArray(result.body.repositories) ? "narrow" : "unknown";
}

/** The verdict shared by the standalone check, preflight and doctor. */
export function preflightIdentity(dir, sys = realSys()) {
  const user = sys.identity?.("gh", USER, dir);
  const remote = sys.identity?.("git", ORIGIN, dir);
  const verdict = userVerdict(user?.ok, decode(user?.stdout), remote?.ok ? decode(remote.stdout).trim() : "");
  if (verdict !== null) return verdict;
  const installation = sys.identity("gh", INSTALLATION, dir);
  return installationVerdict(installation?.ok, decode(installation?.stdout));
}

function projectText(dir, path, limit = Infinity) {
  const file = join(dir, path);
  try {
    const stat = statSync(file);
    return stat.isFile() && stat.size < limit ? decode(readFileSync(file)) : "";
  } catch {
    return ""; // Missing or unreadable configuration grants no override.
  }
}

function main(argv, dir = process.cwd()) {
  if (argv.length && (argv.length !== 1 || argv[0] !== "--unattended")) {
    process.stdout.write("Usage: preflight-identity.mjs [--unattended]\n");
    return 2;
  }
  const verdict = preflightIdentity(dir);
  const label = identityLabel(verdict);
  const see = `See ${IDENTITY_GUIDE}`;
  let line = verdict === "narrow" ? label : `${label}. ${see}`;
  let code = verdict === "narrow" ? 0 : 1;
  if (argv[0] === "--unattended") {
    const level = automationLevel(projectText(dir, "docs/stack.md"));
    if (!LEVELS.has(level)) {
      line = `${label}. Unattended start refused. Set the automation level in docs/stack.md. ${see}`;
      code = 1;
    } else if (verdict !== "narrow" && level !== "full") {
      line = `FYI · ${line}`;
      code = 0;
    } else if (verdict !== "narrow" && profileAllowsPersonalLogin(projectText(dir, "docs/profile.toml", 1 << 20))) {
      line = `${label}. The profile lifted the refusal ([identity] allow_personal_login = true). ${see}`;
      code = 0;
    } else if (verdict !== "narrow") {
      line = `${label}. Unattended start refused on Full. ${see}`;
    }
  }
  process.stdout.write(`${line}\n`);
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
