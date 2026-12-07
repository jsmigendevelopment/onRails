// #1636: other agents' MCP and settings files, a folder-open task file and a `.claude`, `.codex` or `.github` entry
// that replaces the folder (a link) all start or redirect commands, so the exfil check counts them under `ci`.
// Its own file: exfil.test.mjs is past the 500-line stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { guarded } from "../../.agents/skills/coordinate/scripts/exfil-guarded.mjs";
import { unixOnly } from "./helpers.mjs";
import { checkout, git, patchedFile, rules } from "./pr-rules-fakes.mjs";

const FILES = [".mcp.json", ".gemini/settings.json", ".cursor/mcp.json", ".vscode/tasks.json"];
const LINKS = [".claude", ".codex", ".github"];

/** Runs main's gate on pull request 9 for issue 5 with `body`, over a real merge base. */
function gate(files, body = "Does a thing.") {
  const dir = checkout();
  const base = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "commit", "-qm", "head", "--allow-empty");
  const head = git(dir, "rev-parse", "HEAD").trim();
  return rules({
    files, dir, sha: head, base, body: "Closes #5", args: ["9", "--repo", "acme/app", "--head", head],
    api: { "repos/acme/app/issues/5": { number: 5, body, user: { login: "builder" } } },
  });
}

const out = (r) => r.stdout + r.stderr;
const ciLines = (r) => [...r.stderr.matchAll(/^(\S+?): ci: (.+)$/gm)].map((m) => `${m[1]} ${m[2]}`);
/** What guarded() finds, as "where family thing". */
const caught = (files) => guarded(files.map(([filename, additions, deletions, previous, status, patch]) => ({
  filename, additions, deletions, status: previous ? "renamed" : status, ...(previous ? { previous_filename: previous } : {}), ...(patch === undefined ? {} : { patch }),
}))).map((f) => `${f.file} ${f.family} ${f.thing}`);

const changes = (path) => [
  patchedFile(path, ["+{", '+  "command": "node"', "+}"], { status: "added" }),
  patchedFile(path, [" {", '-  "command": "a"', '+  "command": "b"', " }"]),
  patchedFile(path, ["-{", "-}"], { status: "removed" }),
  patchedFile(path, [" {", " }"], { previous: "docs/example.json" }),
  [path, 0, 0, "docs/example.json", "renamed"],
  ["docs/example.json", 0, 0, path, "renamed"],
];

test("AC-1636-1: WHEN a PR adds, changes, renames or deletes .mcp.json, .gemini/settings.json, .cursor/mcp.json or .vscode/tasks.json THEN the check fails under ci, naming the path", unixOnly, () => {
  for (const path of FILES) {
    const r = gate([changes(path)[1]]);
    assert.equal(r.status, 1, out(r));
    assert.deepEqual(ciLines(r), [`${path} ${path}`], path);
    for (const file of changes(path)) assert.ok(caught([file]).includes(`${path} ci ${path}`), `${path} ${file[4]} from ${file[3] || "-"}`);
  }
  // A task that runs when the folder opens is the case the issue names.
  assert.deepEqual(caught([patchedFile(".vscode/tasks.json", ["+{", '+  "tasks": [{ "runOptions": { "runOn": "folderOpen" } }]', "+}"], { status: "added" })]), [".vscode/tasks.json ci .vscode/tasks.json"]);
  // Names beside them that start nothing stay out.
  const near = [".mcp.json.md", "docs/mcp.json", ".vscode/settings.json", ".cursor/rules.md", ".gemini/notes.md", "src/tasks.json"];
  assert.deepEqual(caught(near.map((path) => patchedFile(path, [" x", "+y"]))), []);
});

test("AC-1636-2: WHEN a PR adds a file entry named exactly .claude, .codex or .github THEN the check fails under ci", unixOnly, () => {
  for (const path of LINKS) {
    // GitHub shows a link as a one-line patch of its target.
    const link = patchedFile(path, ["+elsewhere"], { status: "added" });
    const r = gate([link]);
    assert.equal(r.status, 1, out(r));
    assert.deepEqual(ciLines(r), [`${path} ${path}`], path);
    assert.deepEqual(caught([[path, 0, 0, "", "added"]]), [`${path} ci ${path}`], `${path} with no patch`);
  }
  // Only the exact name: a longer one, or a file inside another folder of that name, isn't the link.
  assert.deepEqual(caught([".claudex", ".codex.md", ".github-notes", "docs/claude"].map((path) => patchedFile(path, ["+x"], { status: "added" }))), []);
});

test("AC-1636-3: WHEN the issue has Allows: ci <that path> THEN that finding passes, printed as an allowed finding", unixOnly, () => {
  for (const path of [...FILES, ".claude"]) {
    const change = [path === ".claude" ? patchedFile(path, ["+elsewhere"], { status: "added" }) : changes(path)[1]];
    const r = gate(change, `Goal.\n\nAllows: ci ${path}\n`);
    assert.equal(r.status, 0, out(r));
    assert.match(r.stdout, new RegExp(`^allowed ${path.replaceAll(".", "\\.")} ci by issue #5$`, "m"));
  }
  // Another family, another path or a quoted line clears nothing.
  const mcp = [changes(".mcp.json")[1]];
  for (const body of ["Allows: encoded .mcp.json", "Allows: secret .mcp.json", "Allows: ci .cursor/mcp.json", "> Allows: ci .mcp.json"]) {
    assert.equal(gate(mcp, body).status, 1, body);
  }
});
