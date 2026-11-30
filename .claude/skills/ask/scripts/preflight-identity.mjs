// GitHub identity for the loop (#932). The installed script runs in the repo after it has been read.
//   node .agents/skills/ask/scripts/preflight-identity.mjs [--unattended]
// The preflight table and doctor share the response checks. Only fixed verdicts leave this module.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { githubRepo } from "./preflight-ci.mjs";
import { realSys } from "./preflight-sys.mjs";

export const IDENTITY_GUIDE = ".agents/skills/secrets/references/agent-identity.md";
export const identityLabel = (verdict) => `GitHub agent identity · ${verdict}`;
const identityEnv = { GH_DEBUG: "", GH_FORCE_TTY: "", GH_PROMPT_DISABLED: "1", NO_COLOR: "1" };
const USER = ["api", "--include", "user"];
const INSTALLATION = ["api", "--include", "installation/repositories"];
const ORIGIN = ["remote", "get-url", "origin"];
const LOGIN = /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/i;
const SCOPE = /^x-oauth-scopes$/i;
const BROAD = /^(?:repo|workflow|delete_repo|admin:.+)$/i;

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

// Preflight's runner can stop the process tree when the API stalls. Keep stderr out of the HTTP response.
export async function preflightIdentity(dir, sys = realSys()) {
  const how = { cwd: dir, env: identityEnv, timeout: 5000, stdoutOnly: true };
  const [user, remote] = await Promise.all([sys.run("gh", USER, how), sys.run("git", ORIGIN, how)]);
  const verdict = userVerdict(user?.ok, user?.out, remote?.ok ? remote.out : "");
  if (verdict !== null) return verdict;
  const installation = await sys.run("gh", INSTALLATION, how);
  return installationVerdict(installation?.ok, installation?.out);
}

// Doctor already has a synchronous launcher that excludes programs shipped by the project.
export function doctorIdentity(dir, sys) {
  const how = { cwd: dir, env: identityEnv };
  const user = sys.probe("gh", USER, how);
  const remote = sys.probe("git", ORIGIN, how);
  const verdict = userVerdict(user?.ok, user?.stdout, remote?.ok ? remote.out : "");
  if (verdict !== null) return verdict;
  const installation = sys.probe("gh", INSTALLATION, how);
  return installationVerdict(installation?.ok, installation?.stdout);
}

function projectText(dir, path) {
  const file = join(dir, path);
  try {
    const stat = statSync(file);
    return stat.isFile() && stat.size < 1 << 20 ? readFileSync(file, "utf8") : "";
  } catch {
    return ""; // Missing or unreadable configuration grants no override.
  }
}

function profileAllows(dir) {
  const profile = projectText(dir, "docs/profile.toml");
  // Only a plain setting in the explicit table can lift the gate. Never mistake a multiline string for a table.
  if (profile.includes('"""') || profile.includes("'''")) return false;
  const sections = profile.split(/^[ \t]*(?=\[)/m)
    .filter((section) => /^\[[ \t]*identity[ \t]*\][ \t]*(?:#[^\r\n]*)?\r?\n/.test(section));
  if (sections.length !== 1) return false;
  const settings = sections[0].split(/\r?\n/).filter((line) => /^[ \t]*allow_personal_login[ \t]*=/.test(line));
  return settings.length === 1 && /^[ \t]*allow_personal_login[ \t]*=[ \t]*true[ \t]*(?:#.*)?$/.test(settings[0]);
}

async function main(argv, dir = process.cwd()) {
  if (argv.length && (argv.length !== 1 || argv[0] !== "--unattended")) {
    process.stdout.write("Usage: preflight-identity.mjs [--unattended]\n");
    return 2;
  }
  const verdict = await preflightIdentity(dir);
  const label = identityLabel(verdict);
  const see = `See ${IDENTITY_GUIDE}`;
  let line = verdict === "narrow" ? label : `${label}. ${see}`;
  let code = verdict === "narrow" ? 0 : 1;
  if (argv[0] === "--unattended" && verdict !== "narrow") {
    const level = /\*\*Level:\*\*\s*`?([a-z-]+)/i.exec(projectText(dir, "docs/stack.md"))?.[1].toLowerCase();
    if (level !== "full") {
      line = `FYI · ${line}`;
      code = 0;
    } else if (profileAllows(dir)) {
      line = `${label}. The profile lifted the refusal ([identity] allow_personal_login = true). ${see}`;
      code = 0;
    } else {
      line = `${label}. Unattended start refused on Full. ${see}`;
    }
  }
  process.stdout.write(`${line}\n`);
  return code;
}

// Also recognize the script when the installed skill is symlinked.
function startedHere() {
  try {
    return process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (startedHere()) process.exitCode = await main(process.argv.slice(2));
