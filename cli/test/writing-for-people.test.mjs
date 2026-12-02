// #1110: the writing-for-people skill, for text a person reads, beside writing-for-agents. These tests read the
// skill, its neutral voice and the files that list every skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertChangelogEntry } from "./changelog-entry.mjs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = ".agents/skills/writing-for-people/SKILL.md";
const VOICE = ".agents/skills/writing-for-people/voices/neutral.toml";
const CHANGELOG_ENTRY = /writing-for-people.*#1110/;
const CHANGELOG_BULLET = "- Added writing-for-people (#1110)";
const read = (path) => readFileSync(join(REPO, path), "utf8").replace(/\r\n/g, "\n");
const description = (path) => read(path).match(/^description: (.+)$/m)?.[1] ?? "";
const words = (text) => text.split(/\s+/).filter(Boolean).length;

/** The numbered steps under `## Steps`, each as its full text up to the next step. */
function steps(text) {
  const section = text.split("\n## Steps\n")[1]?.split("\n## ")[0] ?? "";
  return section.split(/^(?=\d+\. )/m).filter((s) => /^\d+\. /.test(s));
}

/** The table headers and keys of a TOML file, read line by line: enough to see which tables and entries it holds. */
export function tomlShape(text) {
  const tables = [];
  const keys = [];
  let table = "";
  let depth = 0;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (depth > 0) {
      depth += (line.match(/\[/g) ?? []).length - (line.match(/\]/g) ?? []).length;
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    const header = line.match(/^\[\[?\s*([^\]]+?)\s*\]\]?$/);
    if (header) {
      table = header[1];
      tables.push(table);
      continue;
    }
    const pair = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/);
    assert.ok(pair, `not a TOML table or key line: ${line}`);
    keys.push(table ? `${table}.${pair[1]}` : pair[1]);
    depth = (pair[2].match(/\[/g) ?? []).length - (pair[2].match(/\]/g) ?? []).length;
  }
  return { tables, keys };
}

test("AC-1110-1: WHEN cli/test runs THEN the skill exists with its name and a description that starts with \"Use when\" and is under 80 words", () => {
  assert.ok(existsSync(join(REPO, SKILL)), `${SKILL} exists`);
  assert.match(read(SKILL), /^---\nname: writing-for-people\n/);
  const text = description(SKILL);
  assert.match(text, /^Use when /);
  assert.ok(words(text) < 80, `the description has ${words(text)} words, under 80 expected`);
});

test("AC-1110-2: WHEN the skill's numbered steps are read THEN every step ends with a Done when line", () => {
  const list = steps(read(SKILL));
  assert.equal(list.length, 6, "six steps");
  const doneWhen = list.filter((s) => /\*\*Done when\*\*[^\n]+\n?\s*$/.test(s));
  assert.equal(doneWhen.length, list.length, "each step's last line is its Done when line");
  assert.equal((read(SKILL).match(/\*\*Done when\*\*/g) ?? []).length, list.length, "one Done when line per step");
});

test("AC-1110-3: WHEN the neutral voice is parsed THEN it has [voice], [audiences.default] and [checks], and no samples or pairs", () => {
  const { tables, keys } = tomlShape(read(VOICE));
  for (const name of ["voice", "audiences.default", "checks"]) assert.ok(tables.includes(name), `[${name}] is in the file`);
  const entries = [...tables, ...keys].filter((n) => /(^|\.)(samples|pairs)(\.|$)/.test(n));
  assert.deepEqual(entries, [], "the neutral voice holds no samples or pairs");
});

test("AC-1110-3: WHEN the shape reader meets samples or pairs THEN it reports them", () => {
  const shape = tomlShape('[voice]\nrules = [\n  "a",\n]\n[[audiences.default.samples]]\ntext = "x"\n[audiences.default]\npairs = []\n');
  assert.deepEqual(shape.tables, ["voice", "audiences.default.samples", "audiences.default"]);
  assert.deepEqual(shape.keys, ["voice.rules", "audiences.default.samples.text", "audiences.default.pairs"]);
});

test("AC-1110-4: WHEN the skill lists are read THEN writing-for-people is in the skills map, AGENTS.md, README.md and CHANGELOG.md, and the copies are in sync", () => {
  assert.match(read("docs/skills-map.md"), /^\| `writing-for-people` \| `core` \| .+ \|$/m);
  assert.match(read("AGENTS.md"), /`writing-for-agents`, `writing-for-people`/);
  assert.match(read("README.md"), /· `writing-for-people` ·/);
  assertChangelogEntry(read("CHANGELOG.md"), CHANGELOG_ENTRY);
  const sync = spawnSync(process.execPath, [join(REPO, "scripts/sync-skills.mjs"), "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, `sync-skills.mjs --check failed: ${sync.stdout}${sync.stderr}`);
});

const versions = ["[Unreleased]", "[0.7.9]", "[0.7.8]"];
for (const version of versions) {
  test(`AC-1245-1: WHEN the writing-for-people entry appears only under ${version} THEN the entry is found`, () => {
    const changelog = versions.map((heading) => `## ${heading}\n\n${heading === version ? CHANGELOG_BULLET : "- Other changes"}`).join("\n\n");
    assertChangelogEntry(changelog, CHANGELOG_ENTRY);
  });
}

test("AC-1245-1: WHEN a fenced heading precedes the writing-for-people entry THEN the entry is found", () => {
  const changelog = [
    "## [Unreleased]", "", "~~~md", "## Example", "~~~", "", CHANGELOG_BULLET, "- Added the `figures` skill (#1115)",
  ].join("\n");
  assertChangelogEntry(changelog, CHANGELOG_ENTRY);
});

for (const example of [
  { name: "under Unreleased", lines: ["~~~md", "## Example", "- Added the `figures` skill (#1115)"] },
  { name: "with a version heading under Notes", lines: ["## Notes", "", "~~~md", "## [9.9.9]"] },
]) {
  test(`AC-1245-2: WHEN the writing-for-people entry appears only in a fenced example ${example.name} THEN the assertion fails`, () => {
    const changelog = ["## [Unreleased]", "", ...example.lines, CHANGELOG_BULLET, "~~~"].join("\n");
    assert.throws(() => assertChangelogEntry(changelog, CHANGELOG_ENTRY), {
      code: "ERR_ASSERTION",
      message: /^CHANGELOG\.md has no version section/,
    });
  });
}

test("AC-1245-2: WHEN no version lists the writing-for-people entry THEN the changelog assertion fails", () => {
  const changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.7.9] - 2026-12-02\n\n- A writing-for-people update (#1234)\n";
  assert.throws(() => assertChangelogEntry(changelog, CHANGELOG_ENTRY), {
    code: "ERR_ASSERTION",
    message: /^CHANGELOG\.md has no version section/,
  });
});

test("AC-1110-5: WHEN the two descriptions are read THEN each points the other's kind of text to the other skill", () => {
  const agents = description(".agents/skills/writing-for-agents/SKILL.md");
  assert.match(agents, /writing-for-people/);
  assert.match(agents, /[Tt]ext a person reads[^.]*writing-for-people/);
  const people = description(SKILL);
  assert.match(people, /[Ss]kills, AGENTS\.md and issue bodies[^.]*writing-for-agents/);
  assert.ok(words(agents) < 80, `writing-for-agents' description has ${words(agents)} words, under 80 expected`);
});
