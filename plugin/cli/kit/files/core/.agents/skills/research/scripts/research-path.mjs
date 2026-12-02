// Usage: node research-path.mjs <project-dir> [<verified-library-checkout>]
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor } from "./command-for.mjs";
import { researchDestination } from "./research-library.mjs";

const checkoutSetup = "Set [research] library_path to the library checkout outside the project, or pass the prepared checkout.";
const REMOTE = /^(?:(?:https:\/\/(?:[^\s/@]+@)?|ssh:\/\/(?:[\w.-]+@)?)([\w.-]+)(?::\d+)?\/|git@([\w.-]+):)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;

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
  const matches = (urls) => urls.split(/\r?\n/).every((url) => {
    const match = REMOTE.exec(url);
    return match && (match[1] ?? match[2]).toLowerCase() === hostname && match[3].toLowerCase() === library.toLowerCase();
  });
  return matches(git("remote", "get-url", "--all", "origin")) &&
    matches(git("remote", "get-url", "--push", "--all", "origin"));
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
