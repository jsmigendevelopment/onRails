// Usage: node research-path.mjs <project-dir> [<verified-library-checkout>]
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor } from "./command-for.mjs";
import { researchDestination } from "./research-library.mjs";

const checkoutSetup = "Set [research] library_path to the library checkout outside the project, or pass the prepared checkout.";
const SCP_REMOTE = /^git@([\w.-]+):([^@]+)$/;
const URL_REMOTE = /^(?:https|ssh):\/\/(?:git@)?[\w.-]+(?::\d+)?\/(.+)$/i;
const REPO_PATH = /^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;
const PUSH_KEY = /^(?:remote\.pushdefault|branch\..+\.pushremote)$/;

function remoteMatches(remote, hostname, library) {
  // Even an empty query or fragment can change how a transport interprets the remote.
  if (/[?#\s]/.test(remote)) return false;
  const scp = SCP_REMOTE.exec(remote);
  if (scp) {
    return scp[1].toLowerCase() === hostname && REPO_PATH.exec(scp[2])?.[1].toLowerCase() === library;
  }

  const raw = URL_REMOTE.exec(remote);
  if (!raw || REPO_PATH.exec(raw[1])?.[1].toLowerCase() !== library) return false;
  const url = new URL(remote);
  // URL parsing can normalize a path. Verify the path Git was actually given as well.
  if (url.hostname.toLowerCase() !== hostname || url.pathname !== `/${raw[1]}`) return false;
  const ssh = url.protocol === "ssh:";
  return url.username === (ssh ? "git" : "") && (!url.port || url.port === (ssh ? "22" : "443"));
}

function outsideProject(project, folder) {
  const rel = relative(realpathSync.native(project), folder);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function checkoutMatches(folder, hostname, library) {
  // Inspect the named checkout even when the caller is running from a Git hook in another repo.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^GIT_(?:DIR|COMMON_DIR|WORK_TREE|IMPLICIT_WORK_TREE|INDEX_FILE|TRACE.*)$/i.test(key)));
  const git = (...args) => {
    const how = commandFor("git", ["-C", folder, ...args], { cwd: folder, env });
    if (how.why) throw new Error(how.why);
    return execFileSync(how.file, how.args, { cwd: folder, env: how.env, windowsVerbatimArguments: how.verbatim,
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000 }).replace(/\r?\n$/, "");
  };
  const top = git("rev-parse", "--show-toplevel");
  if (!top || relative(folder, realpathSync.native(top)) !== "") return false;
  // Git can push to multiple URLs. Every effective origin URL must name the verified repository.
  const expectedLibrary = library.toLowerCase();
  const matches = (urls) => urls.split(/\r?\n/).every((url) => remoteMatches(url, hostname, expectedLibrary));
  return matches(git("remote", "get-url", "--all", "origin")) &&
    matches(git("remote", "get-url", "--push", "--all", "origin")) && pushesOnlyToOrigin(git);
}

// A push default or a branch's push remote sends a bare `git push` past the origin checks above. Read the effective
// config, as `git push` does, and accept only the exact remote name `origin`, which is case-sensitive.
function pushesOnlyToOrigin(git) {
  let found;
  try {
    // A plain-word pattern, so a Windows git.cmd shim can still run it. The exact keys are picked out below.
    found = git("config", "-z", "--get-regexp", "push");
  } catch (error) {
    // Exit 1 means no such key is set. Any other failure stays a refusal.
    if (error.status === 1) return true;
    throw error;
  }
  // Each -z record is the key (section and name lower-cased by Git), a newline and the value. A key without a value
  // has no newline, so its value is null and it is refused.
  return found.split("\0").filter(Boolean).map((record) => {
    const cut = record.indexOf("\n");
    return cut < 0 ? [record, null] : [record.slice(0, cut), record.slice(cut + 1)];
  }).filter(([key]) => PUSH_KEY.test(key)).every(([, value]) => value === "origin");
}

/** Returns the only folder for new research, or a setup message safe to share. */
export function researchFolder(project, checkout) {
  const hostname = (process.env.GH_HOST || "github.com").toLowerCase();
  let dest;
  try {
    dest = researchDestination(project, { hostname });
  } catch {
    return { setup: "Make the project and personal research settings readable." };
  }
  if (dest.setup) return { setup: dest.setup };

  if (dest.location === "repo") {
    const parent = existsSync(join(project, ".git")) ? "docs" : "kickoff";
    return { location: dest.location, folder: join(project, parent, "research") };
  }

  const path = checkout || dest.library_path;
  if (!path || /[\r\n]/.test(path)) return { setup: checkoutSetup };
  try {
    const folder = realpathSync.native(resolve(project, path));
    if (statSync(folder).isDirectory() && outsideProject(project, folder) && checkoutMatches(folder, hostname, dest.library)) {
      return { location: dest.location, folder };
    }
  } catch {
    return { setup: checkoutSetup };
  }
  return { setup: checkoutSetup };
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [project, checkout] = process.argv.slice(2);
  const result = researchFolder(resolve(project ?? "."), checkout);
  if (result.setup) {
    process.stderr.write(`Setup step for you · ${result.setup}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`${result.folder}\n`);
  }
}
