// Usage: node research-path.mjs <project-dir> [<verified-library-checkout>]
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { researchDestination } from "./research-library.mjs";

const checkoutSetup = "Set [research] library_path to the library checkout outside the project, or pass the prepared checkout.";

function outsideProject(project, folder) {
  const rel = relative(realpathSync(project), realpathSync(folder));
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/** Returns the only folder for new research, or a setup message safe to share. */
export function researchFolder(project, checkout) {
  let dest;
  try {
    dest = researchDestination(project);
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
  const folder = resolve(project, path);
  try {
    if (statSync(folder).isDirectory() && outsideProject(project, folder)) return { location: dest.location, folder };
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
