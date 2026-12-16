#!/usr/bin/env node
// The stop switch (#1345): stop is enforced by code, not only by instructions.
//   node stop-switch.mjs check | set [reason...] | clear
// `check` exits 0 when the loop may run and 3 when it is stopped. overlap.mjs (before a claim) and gate.mjs (before a
// merge) call check() first. Stopped means `docs/stack.md` says `**Loop:** off`, says `**Level:** hands-on` with no
// Loop line, or the marker `<git common dir>/onrails-stop` exists. Worktrees share the common dir, so one marker stops
// them all, and it is inside .git, so it can never be committed. Fail closed: anything unreadable means stopped.
import { lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const STOPPED = 3;
const HERE = dirname(fileURLToPath(import.meta.url));
// The checkout this script lives in (.agents/skills/coordinate/scripts), so the caller's cwd can't point it elsewhere.
const OWN_ROOT = resolve(HERE, "..", "..", "..", "..");
const LOOP = /^[ \t]*(?:[-*][ \t]+)?\*\*Loop:\*\*[ \t]*`?([A-Za-z0-9_-]*)/gim;
const LEVEL = /^[ \t]*(?:[-*][ \t]+)?\*\*Level:\*\*[ \t]*`?([A-Za-z0-9_-]*)/gim;
const stopped = (kind, reason) => ({ stopped: true, kind, reason });

/** The marker's path in the repo's common git dir, or null when git can't say. */
export function markerPath(root = OWN_ROOT) {
  try {
    const dir = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return dir ? join(isAbsolute(dir) ? dir : resolve(root, dir), "onrails-stop") : null;
  } catch {
    return null;
  }
}

/** The stack file's text, or { problem } when it is missing, a link, not a file or unreadable. */
function readStack(root) {
  for (const path of [join(root, "docs"), join(root, "docs", "stack.md")]) {
    let info;
    try {
      info = lstatSync(path);
    } catch (error) {
      return { problem: `docs/stack.md can't be read (${error.code ?? error.message})` };
    }
    if (info.isSymbolicLink()) return { problem: "docs/stack.md or docs is a link, so it isn't trusted" };
  }
  try {
    return { text: readFileSync(join(root, "docs", "stack.md"), "utf8") };
  } catch (error) {
    return { problem: `docs/stack.md can't be read (${error.code ?? error.message})` };
  }
}

const values = (pattern, text) => [...text.matchAll(pattern)].map((m) => m[1].toLowerCase());

/** `{ stopped, kind, reason }`. kind is "marker", "loop" (the person's own switch: --person-asked may pass it) or "unreadable". */
export function check(root = OWN_ROOT) {
  const marker = markerPath(root);
  if (!marker) return stopped("unreadable", "the git folder can't be found, so the stop marker can't be checked");
  try {
    lstatSync(marker); // Any entry at all, even a dangling link or a folder, is a stop.
    return stopped("marker", `the stop marker exists (${marker}); run stop-switch.mjs clear when the person says go`);
  } catch (error) {
    if (error.code !== "ENOENT") return stopped("unreadable", `the stop marker can't be checked (${error.code ?? error.message})`);
  }
  const stack = readStack(root);
  if (stack.problem) return stopped("unreadable", stack.problem);
  const loops = values(LOOP, stack.text);
  const bad = loops.find((value) => value !== "on");
  if (bad !== undefined) {
    return stopped(bad === "off" ? "loop" : "unreadable", bad === "off" ? "docs/stack.md says Loop: off" : `docs/stack.md has a Loop value "${bad}" that isn't on or off`);
  }
  if (!loops.length && values(LEVEL, stack.text).includes("hands-on")) {
    return stopped("loop", "docs/stack.md says Level: hands-on and has no Loop line");
  }
  return { stopped: false, kind: "running", reason: "running" };
}

/** Write the marker with the time and a reason. An existing marker is kept. Returns false when it already existed. */
export function setMarker(reason = "stop", root = OWN_ROOT) {
  const marker = markerPath(root);
  if (!marker) throw new Error("the git folder can't be found");
  try {
    writeFileSync(marker, `stopped ${new Date().toISOString()} ${String(reason).replace(/[\r\n]+/g, " ")}\n`, { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

/** Remove the marker, whatever it is (a link goes, not its target). Nothing there is fine. */
export function clearMarker(root = OWN_ROOT) {
  const marker = markerPath(root);
  if (!marker) throw new Error("the git folder can't be found");
  rmSync(marker, { recursive: true, force: true });
}

function main([command, ...rest]) {
  try {
    if (command === "check") {
      const result = check();
      console.log(result.stopped ? `Loop stopped: ${result.reason}.` : "Loop running.");
      return result.stopped ? STOPPED : 0;
    }
    if (command === "set") {
      console.log(setMarker(rest.join(" ") || "stop") ? "Stop marker set." : "Stop marker was already set.");
      return 0;
    }
    if (command === "clear") {
      clearMarker();
      console.log("Stop marker cleared. Set `**Loop:** on` in docs/stack.md if it says off.");
      return 0;
    }
  } catch (error) {
    console.error(`stop-switch: ${error.message}`);
    return 2;
  }
  console.error("Usage: stop-switch.mjs check | set [reason...] | clear");
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
