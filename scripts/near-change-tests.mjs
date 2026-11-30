#!/usr/bin/env node
// From the kit root, list CLI and eval test paths, one per line, without running them.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { toNative, toPosix } from "../cli/src/files.mjs";
import { maskModuleText, specifiers } from "../cli/src/map-scan.mjs";

const USAGE = "Usage: node scripts/near-change-tests.mjs <changed paths...> | --base <ref>";
// The test globs in cli/package.json and the root package.json.
const TEST_DIRS = ["cli/test", "evals/test"];
const MODULE = /\.[cm]?[jt]s$/;
const CONSTANT = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*/g;
const DYNAMIC = /\bimport\s*\(\s*/g;
const VALUE = /\s*(?:"(\d+)"|(import\.meta\.url|new\s+URL|[A-Za-z_$][\w$]*))/y;
const END_CONSTANT = /[^\S\r\n]*(?:[;,\r\n}]|$)/y;
const END_IMPORT = /\s*,?\s*\)/y;
const exec = promisify(execFile);

async function changedPaths(root, args) {
  if (args[0] !== "--base") return args[0] === "--" ? args.slice(1) : args;
  if (args.length !== 2) throw new Error(USAGE);
  const git = async (...cmd) => (await exec("git", ["-c", "core.fsmonitor=false", ...cmd], { cwd: root })).stdout;
  const base = (await git("rev-parse", "--verify", "--end-of-options", `${args[1]}^{tree}`)).trim();
  // Include both names of a rename and new files that the builder has not staged yet.
  return [
    ...(await git("diff", "--name-only", "--no-ext-diff", "--no-renames", "-z", base, "--")).split("\0"),
    ...(await git("ls-files", "--others", "--exclude-standard", "-z")).split("\0"),
  ].filter(Boolean);
}

const repoPath = (file) => file && !isAbsolute(file) && !file.split("/").some((part) => ["..", ".git", "node_modules"].includes(part));

function isLocalFile(root, path) {
  const full = toNative(root, path);
  return existsSync(full) && realpathSync.native(full) === full && statSync(full).isFile();
}

// Resolve only the path and URL operations used to build imports, without loading the scanned module.
const pathCall = new Map([
  ["new URL", (path, base) => new URL(path, base)],
  ["fileURLToPath", (url) => fileURLToPath(url)],
  ["pathToFileURL", (path) => typeof path === "string" && isAbsolute(path) ? pathToFileURL(path) : undefined],
  ["dirname", (path) => dirname(path)],
  ["join", (...paths) => join(...paths)],
  ["resolve", (base, ...paths) => typeof base === "string" && isAbsolute(base) ? resolve(base, ...paths) : undefined],
]);

function readPath(code, start, strings, values, end) {
  let offset = start;
  const take = (pattern) => {
    pattern.lastIndex = offset;
    const match = pattern.exec(code);
    if (match) offset = pattern.lastIndex;
    return match;
  };
  function readValue(depth = 0) {
    const token = take(VALUE);
    if (!token || depth > 8) return undefined;
    const [, index, name] = token;
    let value = index === undefined ? values.get(name) : strings[Number(index)];
    if (name && take(/\s*\(/y)) {
      const call = pathCall.get(name.replace(/\s+/g, " "));
      if (!call) return undefined;
      const args = [];
      do {
        const arg = readValue(depth + 1);
        if (arg === undefined) return undefined;
        args.push(arg);
      } while (take(/\s*,/y));
      if (!take(/\s*\)/y)) return undefined;
      value = call(...args);
    }
    return take(/\s*\.href\b/y) ? value?.href : value;
  }
  try {
    const value = readValue();
    return take(end) ? value : undefined;
  } catch {
    // An invalid URL or path is not a repository dependency.
    return undefined;
  }
}

function dynamicPaths(text, from) {
  const { code, strings } = maskModuleText(text);
  const values = new Map([["import.meta.url", from.href]]);
  for (const match of code.matchAll(CONSTANT)) {
    const value = readPath(code, match.index + match[0].length, strings, values, END_CONSTANT);
    if (value !== undefined) values.set(match[1], value);
  }
  const paths = [];
  for (const match of code.matchAll(DYNAMIC)) {
    const value = readPath(code, match.index + match[0].length, strings, values, END_IMPORT);
    if (value !== undefined) paths.push(value);
  }
  return paths;
}

function importedPath(root, from, specifier, changed) {
  let path;
  try {
    if (specifier instanceof URL || specifier.startsWith("file:")) path = fileURLToPath(specifier);
    else if (isAbsolute(specifier)) path = specifier;
    else if (/^\.{1,2}\//.test(specifier)) path = fileURLToPath(new URL(specifier, from));
  } catch {
    return null;
  }
  if (!path) return null;
  const file = toPosix(relative(root, path));
  if (!repoPath(file)) return null;
  const candidates = [file, `${file}.js`, `${file}.json`, `${file}/index.js`];
  // Keep edges to deleted files so their tests still run.
  return candidates.find((path) => isLocalFile(root, path)) ?? candidates.find((path) => changed.has(path));
}

function importersOf(root, tests, changed) {
  const pending = new Set(tests);
  const importers = new Map();
  for (const file of pending) {
    const text = readFileSync(toNative(root, file), "utf8");
    const from = pathToFileURL(toNative(root, file));
    for (const specifier of [...specifiers(text), ...dynamicPaths(text, from)]) {
      const path = importedPath(root, from, specifier, changed);
      if (!path) continue;
      if (!importers.has(path)) importers.set(path, new Set());
      importers.get(path).add(file);
      if (MODULE.test(path) && isLocalFile(root, path)) pending.add(path);
    }
  }
  return importers;
}

async function main(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === "--")) throw new Error(USAGE);
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    writeSync(1, `${USAGE}\n`);
    return;
  }
  const root = realpathSync.native(process.cwd());
  const paths = await changedPaths(root, args);
  const changed = new Set(paths.map((path) => toPosix(relative(root, resolve(root, path)))).filter(repoPath));
  if (changed.size === 0) return;

  const tests = TEST_DIRS.filter((dir) => existsSync(join(root, dir))).flatMap((dir) =>
    readdirSync(join(root, dir), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".test.mjs"))
      .map((entry) => `${dir}/${entry.name}`)
  ).sort();
  const importers = importersOf(root, tests, changed);
  for (const file of changed) {
    for (const importer of importers.get(file) ?? []) changed.add(importer);
  }
  const selected = tests.filter((file) => changed.has(file));
  if (selected.length) writeSync(1, `${selected.join("\n")}\n`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  writeSync(2, `near-change-tests: ${error.message}\n`);
  process.exitCode = 1;
}
