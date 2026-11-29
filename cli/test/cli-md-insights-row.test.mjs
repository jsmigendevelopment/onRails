// #801: cli/CLI.md lists the `npx onrails insights` summary next to the `insights --week` row. Reads the doc only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CLI_MD = readFileSync(fileURLToPath(new URL("../CLI.md", import.meta.url)), "utf8");
const rows = CLI_MD.split("\n").filter((line) => line.startsWith("| `npx onrails insights"));

test("AC-801-1: WHEN cli/CLI.md is read THEN it has a row for `npx onrails insights` that names --all and --json", () => {
  const summary = rows.filter((row) => !row.includes("--week"));
  assert.equal(summary.length, 1, "one row for the summary, apart from the --week row");
  assert.equal(rows.length, 2, "the --week row stays");
  assert.match(summary[0], /^\| `npx onrails insights \[dir \\\| --all <folder>\] \[--since <yyyy-mm-dd>\] \[--json <file>\]` \|/);
  assert.match(summary[0], /`--all <folder>`/);
  assert.match(summary[0], /`--json <file>`/);
  assert.match(summary[0], /Exit 2/);
  assert.match(summary[0], /calls no API/);
  assert.match(summary[0], /`node_modules`/, "the row names what --all skips");
  const lines = CLI_MD.split("\n");
  assert.equal(lines[lines.indexOf(summary[0]) + 1], rows.find((row) => row.includes("--week")), "the summary row comes right before the --week row");
});
