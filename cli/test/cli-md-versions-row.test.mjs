// #1859: cli/CLI.md has a row for `npx onrails versions` (#1786) that matches the usage line `--help` prints.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const CLI_MD = readFileSync(fileURLToPath(new URL("../CLI.md", import.meta.url)), "utf8");
const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));

test("AC-1859-1: WHEN cli/CLI.md is read THEN the command table has a `versions` row matching --help", () => {
  const help = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8", env: safeEnv() });
  assert.equal(help.status, 0);
  const usage = help.stdout.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("npx onrails versions "));
  assert.equal(usage.length, 1, "--help has one usage line for versions");
  const rows = CLI_MD.split("\n").filter((line) => line.startsWith("| `npx onrails versions"));
  assert.equal(rows.length, 1, "one row for versions");
  assert.ok(rows[0].startsWith(`| \`${usage[0]}\` | `), `the row's command is --help's usage: ${usage[0]}`);
  for (const words of ["`.onrails.json`", "default branch", "`gh api`", "`ok`", "`behind`", "`unknown (<why>)`", "`--repos`", "`[family] repos`", "`~/.onrails/config.toml`", "Exit 1", "2 on"]) {
    assert.ok(rows[0].includes(words), `the row names ${words}`);
  }
});
