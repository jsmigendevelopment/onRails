// #1173: `latest.mjs line` reads its arguments once, so a root folder named like an option never hides --report-unavailable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { put, tmp } from "./helpers.mjs";
import { run } from "./latest-fakes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/latest.mjs");
const OUTAGE = "could not reach npm for the latest version";

// A parent folder holding a project folder with the given (option-like) name; the script runs from the parent.
function setup(rootName) {
  const parent = tmp("onrails-line-opts-");
  const root = join(parent, rootName);
  mkdirSync(root);
  put(root, ".onrails.json", JSON.stringify({ kitVersion: "0.7.1" }));
  return { parent, home: tmp("onrails-line-home-") };
}

const ORDERS = {
  "switch first": (r) => ["--report-unavailable", "--root", r],
  "switch last": (r) => ["--root", r, "--report-unavailable"],
  "--prs value-less before --root": (r) => ["--prs", "--root", r, "--report-unavailable"],
  "--prs and --issues with values around the root": (r) => ["--prs", "p.json", "--root", r, "--issues", "i.json", "--report-unavailable"],
};

for (const rootName of ["--issues", "--prs", "--report-unavailable"]) {
  for (const [order, make] of Object.entries(ORDERS)) {
    test(`AC-1173-1: WHEN the root folder is named ${rootName} and the arguments run as "${order}" THEN the outage line prints once`, async () => {
      const { parent, home } = setup(rootName);
      const result = await run(SCRIPT, ["line", ...make(rootName)], { dir: parent, home, env: { CLAUDE_PROJECT_DIR: undefined } });
      assert.equal(result.status, 0);
      const lines = result.stdout.split("\n").filter((l) => l.includes(OUTAGE));
      assert.equal(lines.length, 1, `stdout: ${result.stdout}`);
    });
  }
}

test("AC-1173-1: WHEN the root folder is named --report-unavailable THEN plan reads its lists and root as it did", async () => {
  const { parent, home } = setup("--report-unavailable");
  writeFileSync(join(parent, "p.json"), "[]");
  writeFileSync(join(parent, "i.json"), "[]");
  const result = await run(SCRIPT, ["plan", "--prs", "p.json", "--root", "--report-unavailable", "--issues", "i.json"], { dir: parent, home, env: { CLAUDE_PROJECT_DIR: undefined } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(typeof JSON.parse(result.stdout).action, "string");
});
