// #1538: since #1438 an ask clears only on a `decision` or `resolved` board event that names its ID. A skill example
// without `id=` teaches an agent to leave the ask open for good.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
// An example runs to the closing backtick or the end of its line.
const EXAMPLE = /\bevent\s+(?:decision|resolved)\b([^`\n]*)/g;
const NAMES_ID = /(?:^|\s)id=\S|"id"\s*:/;

/** Every `event decision` and `event resolved` example in `files`, as { at: "file:line", text, named }. */
function examples(files) {
  return files.flatMap((file) => {
    const body = readFileSync(file, "utf8").replace(/\\\r?\n/g, " ");
    return [...body.matchAll(EXAMPLE)].map((m) => ({
      at: `${relative(REPO, file)}:${body.slice(0, m.index).split("\n").length}`,
      text: m[0],
      named: NAMES_ID.test(m[1]),
    }));
  });
}

const unnamed = (files) => examples(files).filter((e) => !e.named).map((e) => `${e.at}: ${e.text}`);
const skillFiles = () => readdirSync(join(REPO, ".agents/skills"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));

test("AC-1538-1: WHEN the skills show a decision or resolved board event THEN each names id=", () => {
  const files = skillFiles();
  assert.deepEqual(unnamed(files), []);
  const asked = examples(files).filter((e) => e.at.includes("SKILL.md") && e.text.startsWith("event decision"));
  assert.ok(asked.length > 0, "the search still finds the example in the skills");
});

test("AC-1538-1: WHEN an example has no id= THEN the search reports it", () => {
  const fixture = join(tmp(), "planted.md");
  writeFileSync(fixture, [
    '`board.mjs event decision issue=14 title="..."`',
    "`board.mjs event resolved pr=5` and id= outside the example",
    "`board.mjs event decision id=<ask-id> issue=14`",
    "board.mjs event resolved \\",
    "  id=<ask-id>",
  ].join("\n"));
  const found = unnamed([fixture]);
  assert.equal(found.length, 2, found.join("\n"));
  assert.match(found[0], /planted\.md:1: event decision issue=14/);
  assert.match(found[1], /planted\.md:2: event resolved pr=5/);
});

test("AC-1538-2: WHEN the skills are synced THEN the copies match", () => {
  const run = spawnSync(process.execPath, [join(REPO, "scripts/sync-skills.mjs"), "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
