#!/usr/bin/env node
// The CLI, the plugin and the kit carry one version. This keeps them together.
// Usage:  node scripts/versions.mjs --check               fail if the versions differ
//         node scripts/versions.mjs --check --tag v0.5.0  also fail unless the tag is v<version>
//         node scripts/versions.mjs 0.5.0                 bump everything to 0.5.0, fold changelog.d/, then bundle
import { readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FRAGMENT_DIR, foldFragments, readFragments } from "../../.agents/skills/coordinate/scripts/changelog-fragments.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(CLI, "..");
// Files whose "version" field must match cli/package.json.
const JSON_FILES = ["cli/package.json", "plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/plugin.json"];
const FOOTER = /<sub>onRails · v(\d+\.\d+) · (\d{4}-\d{2})<\/sub>/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const COMPARE = "https://github.com/jsmigendevelopment/onRails/compare";

const read = (path, root = REPO) => readFileSync(join(root, path), "utf8");
const write = (path, text, root = REPO) => writeFileSync(join(root, path), text);
const versionOf = (path, root = REPO) => JSON.parse(read(path, root)).version;

function check(tag, root = REPO) {
  const want = versionOf("cli/package.json", root);
  const problems = [];
  for (const path of JSON_FILES.slice(1)) {
    const got = versionOf(path, root);
    if (got !== want) problems.push(`${path} is ${got}, cli/package.json is ${want}`);
  }
  const footer = read("AGENTS.md", root).match(FOOTER);
  const minor = want.split(".").slice(0, 2).join(".");
  if (!footer || footer[1] !== minor) problems.push(`AGENTS.md footer says v${footer?.[1] ?? "?"}, expected v${minor}`);
  if (tag !== undefined && tag !== `v${want}`) problems.push(`tag ${tag || "(empty)"} doesn't match v${want} in cli/package.json`);
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) return 1;
  console.log(`✓ versions match: ${want}${tag ? ` (tag ${tag})` : ""}`);
  return 0;
}

// Folds changelog.d/ and the lines under [Unreleased] into a new heading (#1431), and fixes the compare links.
function bumpChangelog(text, fragments, from, to, date) {
  return foldFragments(text, fragments, { to, date })
    .replace(/^\[Unreleased\]: .*$/m, `[Unreleased]: ${COMPARE}/v${to}...HEAD\n[${to}]: ${COMPARE}/v${from}...v${to}`);
}

/** Bumps every version in `root` to `to`. Every fragment is checked before any file is written, so a refused bump
 * changes nothing. `bundle: false` skips rebuilding plugin/cli/, for tests. */
export function bump(to, { root = REPO, bundle = true, today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!SEMVER.test(to)) throw new Error(`"${to}" isn't a version like 0.5.0`);
  const from = versionOf("cli/package.json", root);
  if (to === from) throw new Error(`already at ${to}`);
  const { fragments, problems } = readFragments(root);
  if (problems.length) throw new Error(`The bump refuses these fragments and changed nothing:\n  ${problems.join("\n  ")}`);
  const changelog = bumpChangelog(read("CHANGELOG.md", root), fragments, from, to, today);
  for (const path of JSON_FILES) write(path, read(path, root).replace(`"version": "${from}"`, `"version": "${to}"`), root);
  write("AGENTS.md", read("AGENTS.md", root).replace(FOOTER, `<sub>onRails · v${to.split(".").slice(0, 2).join(".")} · ${today.slice(0, 7)}</sub>`), root);
  write("CHANGELOG.md", changelog, root);
  for (const { name } of fragments) unlinkSync(join(root, FRAGMENT_DIR, name));
  // plugin/cli/ is checked in and carries the version, so rebuild it now.
  if (bundle && spawnSync(process.execPath, [join(CLI, "scripts", "bundle.mjs")], { stdio: "inherit" }).status !== 0) return 1;
  console.log(`bumped ${from} -> ${to}: ${JSON_FILES.join(", ")}, AGENTS.md footer, CHANGELOG.md (${fragments.length} fragments folded), plugin/cli/`);
  const tests = join(root, "cli", "test");
  const pinned = readdirSync(tests, { withFileTypes: true }).filter((e) => e.isFile() && readFileSync(join(tests, e.name), "utf8").includes(`"${from}"`)).map((e) => e.name);
  if (pinned.length) console.log(`These tests name ${from}. Update the ones that mean the package version: ${pinned.join(", ")}`);
  return check(undefined, root);
}

function main(args) {
  try {
    if (args[0] === "--check") {
      const at = args.indexOf("--tag");
      return check(at === -1 ? undefined : args[at + 1] ?? "");
    }
    if (args.length !== 1) throw new Error("usage: versions.mjs --check [--tag v1.2.3] | versions.mjs <version>");
    return bump(args[0]);
  } catch (error) {
    console.error(`✗ ${error.message}`);
    return 1;
  }
}

// Run only when node started this file, so tests can import bump().
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
