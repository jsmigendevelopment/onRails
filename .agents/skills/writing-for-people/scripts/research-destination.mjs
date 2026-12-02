// Where new research goes: the project's [research] location, and for "private" a verified private library. Split
// out of research-library.mjs (#1306). The master is scripts/research-destination.mjs in the kit; sync-skills copies it
// next to every research-library.mjs, with prose-toml.mjs, the kit's TOML reader, beside it.
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { commandFor } from "./command-for.mjs";
import { parseToml, TomlError } from "./prose-toml.mjs";
import { readLibrarySetting } from "./research-profile.mjs";

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

// A tool by its full path on PATH, never one in the current folder or the repo (#274). Throws when it can't start or fails.
function startTool(cmd, args, cwd) {
  const how = commandFor(cmd, args, { cwd });
  if (how.why) throw new Error(how.why);
  return execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env, windowsVerbatimArguments: how.verbatim });
}

/** Asks GitHub whether repo is private. run(cmd, args) returns stdout; the default runs gh. */
export function checkPrivate(repo, { run = startTool } = {}) {
  if (typeof repo !== "string" || !REPO.test(repo)) return { ok: false, reason: `"${repo}" is not owner/repo` };
  let answer;
  try { answer = run("gh", ["api", `repos/${repo}`, "--jq", ".private"]).trim(); }
  catch (err) { return { ok: false, reason: `couldn't confirm ${repo} is private (${String(err.message).split("\n")[0]}). Nothing was captured.` }; }
  if (answer === "true") return { ok: true, reason: `${repo} is private` };
  if (answer === "false") return { ok: false, reason: `${repo} is public. A research library must be private: research can name private projects. Nothing was captured.` };
  return { ok: false, reason: `GitHub gave "${answer}" for ${repo}.private, not true. Nothing was captured.` };
}

const notRegular = "Make docs/profile.toml a regular file before starting research.";

// The file's bytes, or { setup }. A FIFO or device could block a plain read forever (#1306): only a regular file is
// read, checked before opening (lstat) and on the opened handle (fstat), and the open never waits for a writer.
function profileBytes(path) {
  try {
    const link = lstatSync(path);
    if (!link.isFile() && !link.isSymbolicLink()) return { setup: notRegular };
  } catch (err) {
    if (err.code === "ENOENT") return { absent: true };
    return { setup: `Make docs/profile.toml readable before starting research (${err.code}).` };
  }
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    if (!fstatSync(fd).isFile()) return { setup: notRegular };
    return { bytes: readFileSync(fd) };
  } catch (err) {
    if (err.code === "ENOENT") return { absent: true };
    return { setup: `Make docs/profile.toml readable before starting research (${err.code}).` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// [research] location from <project>/docs/profile.toml as { location } (undefined when truly unset), or { setup }.
function projectLocation(projectDir) {
  const read = profileBytes(join(projectDir, "docs", "profile.toml"));
  if (!read.bytes) return read.absent ? { location: undefined } : read;
  let text, profile;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
  } catch {
    return { setup: "Save docs/profile.toml as UTF-8 before starting research: it has a byte that isn't." };
  }
  try {
    profile = parseToml(text);
  } catch (err) {
    // parseToml refuses a key defined twice: TOML v1.0.0, section "Keys", "Defining a key multiple times is invalid."
    // Any other failure (a bad escape's code point too) is malformed as well. Only the line goes out, never the text.
    const where = err instanceof TomlError ? ` ${err.message.split(":")[0]}` : "";
    return { setup: `Fix docs/profile.toml before starting research:${where} it is not valid TOML.` };
  }
  const research = profile.research;
  if (research === undefined) return { location: undefined };
  if (research === null || typeof research !== "object" || Array.isArray(research)) return { setup: "Make [research] a table in docs/profile.toml." };
  return { location: research.location };
}

/** Selects the project mode and verifies a private library before returning its settings. */
export function researchDestination(projectDir, { hostname } = {}) {
  const setting = projectLocation(projectDir);
  if (setting.setup) return setting;
  const location = setting.location ?? "repo";
  if (location === "repo") return { location };
  if (location !== "private") return { setup: 'Set [research] location to "repo" or "private" in docs/profile.toml.' };

  const { library, library_path } = readLibrarySetting();
  const instruction = "Set [research] library to an accessible private repository in your personal profile.";
  if (!library) return { setup: instruction };
  const privacy = checkPrivate(library, {
    run: (cmd, args) => startTool(cmd, hostname ? [...args, "--hostname", hostname] : args, projectDir),
  });
  if (!privacy.ok) return { setup: instruction, diagnostic: privacy.reason };
  return { location, library, library_path };
}
