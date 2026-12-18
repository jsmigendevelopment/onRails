#!/usr/bin/env node
// The published tarball is the rehearsed file (#2417). npm runs this before every `npm publish` (prepublishOnly): it
// packs the CLI the way publish will, and stops the publish unless the tarball's sha512 integrity is the one in
// docs/rehearsals/<version>.json, a complete rehearsal record (rehearsal-record.mjs).
// Usage:  node scripts/release-digest.mjs           check, before publishing (exit 1 stops the publish)
//         node scripts/release-digest.mjs --print   pack and print the integrity, for the rehearsal record
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordPath, recordProblems } from "../../.agents/skills/coordinate/scripts/rehearsal-record.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The sha512 integrity of the tarball `npm pack` makes in `cli`. npm's tarballs carry fixed dates, so the same tree
 * packs to the same bytes. Throws when npm fails. */
export function pack(cli = CLI) {
  const out = mkdtempSync(join(tmpdir(), "onrails-pack-"));
  try {
    const r = spawnSync("npm", ["pack", "--json", "--pack-destination", out], { cwd: cli, encoding: "utf8", shell: process.platform === "win32" });
    if (r.status !== 0) throw new Error(`npm pack failed: ${r.stderr.trim().split("\n").at(-1)}`);
    return JSON.parse(r.stdout).at(-1).integrity;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** Every reason `version` can't publish with this tarball `integrity`, given the record's text (undefined: none). */
export function publishProblems({ version, raw, integrity }) {
  const path = recordPath(version);
  if (raw === undefined) return [`no rehearsal record at ${path}: rehearse the frozen candidate before publishing (RELEASING.md)`];
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return [`${path} isn't JSON`];
  }
  const problems = recordProblems(record, { version }).map((why) => `${path}: ${why}`);
  if (!problems.length && record.tarball_integrity !== integrity) {
    problems.push(`the tarball's digest ${integrity} differs from the rehearsed ${record.tarball_integrity}. Publishing stops: never retag, fix it and release the next version`);
  }
  return problems;
}

/** The check: 0 when the tarball is the rehearsed one, else 1. `root` is the repo; `packer` makes the tarball. */
export function check({ root = join(CLI, ".."), packer = pack } = {}) {
  const version = JSON.parse(readFileSync(join(root, "cli", "package.json"), "utf8")).version;
  let raw;
  try {
    raw = readFileSync(join(root, recordPath(version)), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const problems = publishProblems({ version, raw, integrity: raw === undefined ? undefined : packer(join(root, "cli")) });
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) return 1;
  console.log(`✓ the ${version} tarball is the rehearsed one`);
  return 0;
}

function main(args) {
  try {
    if (args[0] === "--print") {
      console.log(pack());
      return 0;
    }
    return check();
  } catch (error) {
    console.error(`✗ ${error.message}`);
    return 1;
  }
}

// Run only when node started this file, so tests can import check().
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
