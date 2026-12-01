// The Windows identity probe compares the first PATH match with the standard GitHub CLI installation.
import { lstatSync, realpathSync } from "node:fs";

function windowsPath(path) {
  const native = path.replace(/^\/([a-z])(?=\/|$)/i, "$1:").replaceAll("/", "\\");
  // A drive-relative, root-relative or device path cannot establish what a bare gh would start.
  if (!/^(?:[a-z]:\\|\\\\[^?.\\][^\\]*\\[^\\]+)/i.test(native)
    || /[:*?"<>|\u0000-\u001f]/.test(native.slice(2)) || native.split("\\").includes("..")) return null;
  return native.replace(/^[a-z]:/i, (drive) => drive.toUpperCase());
}

function entryAt(path, fs) {
  try {
    return fs.lstat(path);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

function firstGh(dirs, exts, fs) {
  for (const dir of dirs) {
    const folder = entryAt(dir, fs);
    if (!folder?.isDirectory() && !folder?.isSymbolicLink()) continue;
    const realDir = windowsPath(fs.realpath(dir));
    if (!realDir) return null;
    for (const ext of exts) {
      const file = `${realDir.replace(/\\+$/, "")}\\gh${ext}`;
      if (entryAt(file, fs)?.isDirectory() === false) return { file: windowsPath(fs.realpath(file)), ext };
    }
  }
  return null;
}

/** The installed gh to launch, or null when Windows PATH resolution cannot establish a match. */
export function windowsIdentityGh(cwd, env, fs = { lstat: lstatSync, realpath: realpathSync.native }) {
  const vars = {};
  for (const [key, value] of Object.entries(env)) {
    const name = key.toUpperCase();
    if (!["PATH", "PATHEXT", "SYSTEMDRIVE", "NODEFAULTCURRENTDIRECTORYINEXEPATH"].includes(name)) continue;
    if (Object.hasOwn(vars, name) && vars[name] !== value) return null;
    vars[name] = value;
  }
  const dirs = (vars.PATH ?? "").split(";").map((entry) => windowsPath(entry.replace(/^"([^"]+)"$/, "$1")));
  if (dirs.includes(null)) return null;
  if (!Object.hasOwn(vars, "NODEFAULTCURRENTDIRECTORYINEXEPATH")) {
    const current = windowsPath(cwd);
    if (!current) return null;
    dirs.unshift(current);
  }
  const exts = (vars.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  if (exts.some((ext) => !/^\.[a-z0-9]+$/i.test(ext))) return null;
  const drive = vars.SYSTEMDRIVE ?? "C:";
  if (!/^[a-z]:$/i.test(drive)) return null;
  const programFiles = `${drive}\\Program Files`;
  const install = `${programFiles}\\GitHub CLI`;
  const installed = `${install}\\gh.exe`;
  try {
    // The install is established independently of PATH. A redirected installation cannot establish trust.
    if (![programFiles, install].every((dir) => fs.lstat(dir).isDirectory()) || !fs.lstat(installed).isFile()) return null;
    const trusted = windowsPath(fs.realpath(installed));
    // Git Bash can also pick a file named gh with no suffix at all.
    const first = firstGh(dirs, ["", ...exts], fs);
    return trusted && first?.file === trusted && ["", ".exe"].includes(first.ext.toLowerCase()) ? trusted : null;
  } catch {
    return null; // Missing or unreadable trust anchor, or a PATH candidate Windows could not resolve.
  }
}
