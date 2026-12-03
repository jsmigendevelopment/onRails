// #1173: `latest.mjs line` reads its arguments once, so a root folder named like an option never hides --report-unavailable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { copyGitHubTrust, put, tmp } from "./helpers.mjs";
import { registry, run } from "./latest-fakes.mjs";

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

// plan must read --prs and --issues as main does, so these answers are main's.
const OPEN_UPDATE_ISSUE = JSON.stringify([{ number: 9, title: "Update onRails to 0.8.0", editor: null, lastEditedAt: null, user: { login: "owner" } }]);
async function plan(rootName, args, files, kit = "0.7.1") {
  const { parent, home } = setup(rootName);
  put(join(parent, rootName), ".onrails.json", JSON.stringify({ kitVersion: kit }));
  put(join(parent, rootName), ".onrails/.keep", "");
  copyGitHubTrust(join(parent, rootName));
  put(join(parent, rootName), "docs/stack.md", "- **Level:** full\n");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(parent, name), text);
  const reg = await registry({ version: "0.8.0" });
  try { return await run(SCRIPT, ["plan", ...args], { dir: parent, home, reg, env: { CLAUDE_PROJECT_DIR: undefined, ONRAILS_TRUSTED_ACCOUNTS: "owner" } }); }
  finally { await reg.close(); }
}

test("AC-1173-1: WHEN the root folder is named --issues THEN plan reads the open issue file as main does", async () => {
  const r = await plan("--issues", ["--prs", "p.json", "--root", "--issues", "i.json"], { "p.json": "[]", "i.json": OPEN_UPDATE_ISSUE });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).action, "wait");
});

test("AC-1173-1: WHEN the root folder is named --prs THEN plan exits 0 and says to open the update as main does", async () => {
  const r = await plan("--prs", ["--root", "--prs", "p.json"], { "p.json": "[]" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).action, "pr");
});

test("AC-1173-1: WHEN the root folder is named --report-unavailable THEN plan reads its lists and root as it did", async () => {
  const r = await plan("--report-unavailable", ["--prs", "p.json", "--root", "--report-unavailable", "--issues", "i.json"], { "p.json": "[]", "i.json": "[]" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).action, "pr");
});
