// #1885: cli/CLI.md has a row for each usage `--help` prints, with the row's command cell equal to the usage line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const CLI_MD = readFileSync(fileURLToPath(new URL("../CLI.md", import.meta.url)), "utf8");
const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));

// The usages as the issue quotes them from --help. A usage line can share its line with the start of the description.
function assertRow(command, usage, words) {
  const help = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8", env: safeEnv() });
  assert.equal(help.status, 0);
  const lines = help.stdout.split("\n").map((line) => line.trim()).filter((line) => line.startsWith(`${command} `));
  assert.equal(lines.length, 1, `--help has one usage line for ${command}`);
  assert.ok(lines[0] === usage || lines[0].startsWith(`${usage} `), `--help prints the usage ${usage}`);
  // A table cell escapes the usage's own pipes.
  const cell = usage.replaceAll("|", "\\|");
  const rows = CLI_MD.split("\n").filter((line) => line.startsWith(`| \`${command}`));
  assert.equal(rows.length, 1, `one row for ${command}`);
  assert.ok(rows[0].startsWith(`| \`${cell}\` | `), `the row's command is --help's usage: ${usage}`);
  for (const word of words) assert.ok(rows[0].includes(word), `the row names ${word}`);
}

test("AC-1885-1: WHEN cli/CLI.md is read THEN the command table has a `runs` row matching --help", () => {
  assertRow("npx onrails runs", "npx onrails runs --pr <n> [--brief] | --issue <n> | --day <yyyy-mm-dd> [dir]",
    ["which model did which job", "job records", "oldest first", "`--brief`", "`/back`", "`unknown`", "Exit 2"]);
});

test("AC-1885-2: WHEN cli/CLI.md is read THEN it has a `config show --resolved` row matching --help", () => {
  assertRow("npx onrails config show", "npx onrails config show --resolved [dir]",
    ["`section.key = value  # layer`", "`project`", "`personal`", "`kit default`", "token, key or secret"]);
});

test("AC-1885-3: WHEN cli/CLI.md is read THEN it has a `research-library init` row matching --help", () => {
  assertRow("npx onrails research-library init", "npx onrails research-library init <dir>",
    ["`research-library.json`", "private", "`~/.onrails/profile.toml`", "never overwrites"]);
});

test("AC-1885-4: WHEN cli/CLI.md is read THEN the `profile show` row names `--file` as --help does", () => {
  assertRow("npx onrails profile show", "npx onrails profile show [--file]",
    ["`config show --resolved`", "`--file`", "`~/.onrails/profile.toml`", "`npx onrails profile init`"]);
});
