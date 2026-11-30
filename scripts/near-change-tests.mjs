#!/usr/bin/env node
// From the kit root, list CLI test paths, one per line, without running them.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { toNative, toPosix } from "../cli/src/files.mjs";
import { specifiers } from "../cli/src/map-scan.mjs";

const USAGE = "Usage: node scripts/near-change-tests.mjs <changed paths...> | --base <ref>";
const TEST_DIR = "cli/test";
const MODULE = /\.[cm]?[jt]s$/;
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

function importedPath(root, importer, specifier, changed) {
  if (!/^\.{1,2}\//.test(specifier)) return null;
  const from = pathToFileURL(toNative(root, importer));
  const file = toPosix(relative(root, fileURLToPath(new URL(specifier, from))));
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
    for (const specifier of specifiers(text)) {
      const path = importedPath(root, file, specifier, changed);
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

  const tests = readdirSync(join(root, TEST_DIR), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.mjs"))
    .map((entry) => `${TEST_DIR}/${entry.name}`)
    .sort();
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
