#!/usr/bin/env node
// Which gates mode a project is in (#2261): `audit` or `gate`. Run it from your checkout of main:
//   node gates-mode.mjs --repo owner/name
// It reads `mode` under [gates] in docs/profile.toml as the default branch has it committed: the contents API with no
// ref, as own-branch.mjs reads [identity], never this folder's copy or a pull request's head, so a pull request can't
// pick its own mode. No file on main (a 404) or no [gates] table is `audit`, the default until the owner marks the
// app in daily use by writing mode = "gate". Fail-closed: any doubt is `gate`, the mode with more checks.
// Prints the mode alone on stdout. A doubt adds its reason as one line on stderr. Exit 0: a mode, `gate` on doubt
// included. 2: a usage error, which prints `gate` too and reads nothing.
// Nothing acts on the mode yet: #2263 and #2267 read it through this script.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gh } from "./agent-files.mjs";

// Plain characters only, so the repo can't add a path or a query (a ref) to the API call.
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HEADER = /^\[\s*gates\s*\]$/;
const VALUES = new Map([['"audit"', "audit"], ['"gate"', "gate"]]);
const reason = (error) => String(error.stderr || error.message).trim();

/** `gate`, with why: never the profile's own text, which a pull request once wrote. */
const doubt = (why) => ({ mode: "gate", why: `docs/profile.toml on the default branch ${why}, so the gates mode is gate. Write it once, as mode = "audit" or "gate" under [gates].` });

/** The mode in a profile's text, as { mode, why }: why is null when the text says it plainly. A line scan, no TOML
 * parser, so whatever could make a parser and this scan disagree is `gate`: a multi-line string (it can hold a
 * table header), "gates" anywhere but one plain [gates] header (a dotted key, an inline table, [[gates]], another
 * case), an escape in a key, a second [gates], any key but mode under it (a multi-line array can hold a fake
 * header), and mode written twice, missing, or set to anything but "audit" or "gate". */
export function readMode(text) {
  if (text.includes('"""') || text.includes("'''")) return doubt("has a multi-line string, which can hide a table");
  let tables = 0;
  let inGates = false;
  let mode = null;
  for (const line of text.split("\n")) {
    const hash = line.indexOf("#");
    const code = (hash < 0 ? line : line.slice(0, hash)).trim();
    if (HEADER.test(code)) {
      if ((tables += 1) > 1) return doubt("has [gates] twice");
      inGates = true;
      continue;
    }
    if (/gates/i.test(code)) return doubt("names gates outside a plain [gates] header");
    const eq = code.indexOf("=");
    const header = code.startsWith("[");
    // A quoted key can spell gates with an escape (\u0067ates), which the line above can't see.
    if ((header ? code : code.slice(0, Math.max(eq, 0))).includes("\\")) return doubt("has an escape in a key or a table name");
    if (header) inGates = false;
    if (!inGates || code === "") continue;
    if (eq < 0 || code.slice(0, eq).trim() !== "mode") return doubt("has a line under [gates] that isn't mode = ...");
    if (mode !== null) return doubt("sets mode twice under [gates]");
    mode = VALUES.get(code.slice(eq + 1).trim()) ?? null;
    if (mode === null) return doubt('sets mode under [gates] to something other than "audit" or "gate"');
  }
  if (tables === 0) return { mode: "audit", why: null };
  return mode === null ? doubt("has [gates] with no mode") : { mode, why: null };
}

/** The mode as `repo`'s default branch has it, read through `read` (gh api). A 404 for the profile is `audit` only
 * once the repo itself answered, so a wrong or unreadable repo is never the default. */
export function gatesMode(repo, read = gh) {
  let text;
  try {
    read(`repos/${repo}`);
  } catch (error) {
    return { mode: "gate", why: `Couldn't read ${repo} from the API, so the gates mode is gate: ${reason(error)}` };
  }
  try {
    // With no ref, the contents API reads the default branch: never the pull request's base, which its opener picks.
    text = read("-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/docs/profile.toml`);
  } catch (error) {
    if (String(error.stderr ?? "").trim().endsWith("(HTTP 404)")) return { mode: "audit", why: null };
    return { mode: "gate", why: `Couldn't read docs/profile.toml on ${repo}'s default branch, so the gates mode is gate: ${reason(error)}` };
  }
  if (typeof text !== "string") return { mode: "gate", why: "GitHub gave no text for docs/profile.toml, so the gates mode is gate" };
  return readMode(text);
}

export function main(argv, read = gh) {
  if (argv.length !== 2 || argv[0] !== "--repo" || !REPO.test(argv[1])) {
    console.log("gate");
    console.error("Usage: gates-mode.mjs --repo <owner>/<name>");
    return 2;
  }
  const { mode, why } = gatesMode(argv[1], read);
  console.log(mode);
  if (why) console.error(why.replace(/\s+/g, " "));
  return 0;
}

/** True when node started this file, also through a symlinked file or folder (as in own-branch.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
