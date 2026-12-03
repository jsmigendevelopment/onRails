// #1115: the figures skill. check-spec.mjs checks a figure spec (flow, table, stack, bar) and equivalent.mjs prints
// its Markdown text equivalent. Every spec here is a fixture in fixtures/figures/ or a change to one, written into a
// temp folder. The last tests check the skill is registered like every other skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertChangelogEntry } from "./changelog-entry.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { repeatedKeys } from "../../.agents/skills/figures/scripts/check-spec.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPTS = join(REPO, ".agents/skills/figures/scripts");
const SKILL = ".agents/skills/figures/SKILL.md";
const CHANGELOG_ENTRY = /`figures` skill.*#1115/;
const CHANGELOG_BULLET = "- Added the `figures` skill (#1115)";
const FIXTURES = fileURLToPath(new URL("./fixtures/figures/", import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
const read = (path) => readFileSync(join(REPO, path), "utf8").replace(/\r\n/g, "\n");

/** Writes a spec (an object, or raw text) to a temp file and runs a script on it. */
function run(script, spec) {
  const dir = tmp("onrails-figures-");
  put(dir, "fig.json", typeof spec === "string" ? spec : JSON.stringify(spec, null, 2));
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), "fig.json"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split("\n").filter(Boolean) };
}
const check = (spec) => run("check-spec.mjs", spec);

test("AC-1115-1: WHEN a flow, table, stack or bar spec matches its fields THEN check-spec.mjs exits 0", () => {
  for (const name of ["flow", "table", "stack", "bar"]) {
    const r = check(fixture(name));
    assert.equal(r.code, 0, `${name}: ${r.out}${r.err}`);
    assert.equal(r.out, "");
  }
});

test("AC-1115-1: WHEN type is anything else THEN it exits 1 naming the allowed types", () => {
  for (const type of ["pie", "tree", "Flow", 3, null]) {
    const r = check({ ...fixture("flow"), type });
    assert.equal(r.code, 1, String(type));
    assert.match(r.out, /is not allowed; use one of flow, table, stack, bar$/m);
  }
  const { type, ...untyped } = fixture("flow");
  assert.equal(type, "flow");
  assert.match(check(untyped).out, /figure: missing "type"; use one of flow, table, stack, bar/);
});

test("AC-1115-2: WHEN a flow has an edge to a missing node THEN it prints the try line's message and exits 1", () => {
  const spec = fixture("flow");
  spec.edges[1].to = "deploy";
  spec.edges[1].id = "e2";
  const r = check(spec);
  assert.equal(r.code, 1);
  assert.ok(r.lines.includes('fig.json: edge e2: unknown node "deploy"'), r.out);
});

test("AC-1115-2: WHEN a spec has an unknown field, a duplicate ID or an edge with no label THEN one line per problem names the ID", () => {
  const spec = fixture("flow");
  spec.colour = "blue";
  spec.nodes[1].shape = "box";
  spec.edges[1].id = "check";
  delete spec.edges[2].label;
  spec.edges[3].label = "  ";
  const r = check(spec);
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines, [
    'fig.json: figure: unknown field "colour"',
    'fig.json: node check: unknown field "shape"',
    'fig.json: edge e3: missing "label"',
    'fig.json: edge e4: "label" must be text',
    "fig.json: edge check: duplicate ID, also used by node check",
  ]);
});

test("AC-1115-2: WHEN a flow node can't be reached from start THEN it exits 1 naming the node", () => {
  const spec = fixture("flow");
  spec.nodes.push({ id: "archive", label: "Archive the branch" });
  spec.edges.push({ id: "e6", from: "archive", to: "write", label: "restores" });
  const r = check(spec);
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines, ['fig.json: node archive: no path from start "write"']);
  const startless = check({ ...fixture("flow"), start: "nowhere" });
  assert.deepEqual(startless.lines, ['fig.json: figure: start "nowhere" is not a node']);
});

test("AC-1115-2: WHEN a table row's cell count differs from the header THEN it exits 1 naming the row", () => {
  const spec = fixture("table");
  spec.rows[1].cells.pop();
  spec.rows[3].cells.push("extra");
  const r = check(spec);
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines, ["fig.json: row typecheck: 2 cells, the header has 3", "fig.json: row build: 4 cells, the header has 3"]);
});

test("AC-1115-2: WHEN a bar value has no unit or isn't a finite number THEN it exits 1 naming the bar", () => {
  const spec = fixture("bar");
  delete spec.unit;
  const noUnit = check(spec);
  assert.equal(noUnit.code, 1);
  assert.deepEqual(noUnit.lines, ['fig.json: bar lint: no unit; set "unit" on the bar or the figure', 'fig.json: bar test: no unit; set "unit" on the bar or the figure', 'fig.json: bar typecheck: no unit; set "unit" on the bar or the figure']);
  // JSON reads 1e999 as Infinity; a string or null is no number at all.
  const text = JSON.stringify(fixture("bar")).replace('"value":4', '"value":1e999').replace('"value":21', '"value":"21"');
  const bad = check(text);
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.lines, ['fig.json: bar lint: "value" must be a finite number', 'fig.json: bar test: "value" must be a finite number']);
});

test("AC-1159-1: WHEN a bar spec has bars in seconds and KiB THEN check-spec.mjs exits 1 naming both units", () => {
  const spec = fixture("bar");
  spec.bars.push({ id: "size", label: "Bundle size", value: 182.5, unit: "KiB" });
  const r = check(spec);
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines, ["fig.json: figure: bars use more than one unit (seconds, KiB); a bar chart has one unit, so make one figure for each"]);
  const own = fixture("bar");
  delete own.unit;
  own.bars.forEach((bar, i) => Object.assign(bar, { unit: i === 0 ? "seconds" : "KiB" }));
  assert.match(check(own).out, /more than one unit \(seconds, KiB\)/);
});

test("AC-1159-2: WHEN every bar has the same unit THEN it passes", () => {
  assert.equal(check(fixture("bar")).code, 0);
  const own = fixture("bar");
  delete own.unit;
  own.bars.forEach((bar) => Object.assign(bar, { unit: "KiB" }));
  assert.equal(check(own).code, 0);
  const same = fixture("bar");
  same.bars[0].unit = "seconds"; // The figure's unit written again on a bar is still one unit.
  assert.equal(check(same).code, 0);
});

test("AC-1159-3: WHEN any sample spec or fixture in the kit is a bar chart THEN it has one unit", () => {
  const listed = spawnSync("git", ["ls-files", "*.json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  const bars = listed.stdout.split("\n").filter((f) => f && /"bars"\s*:/.test(read(f)));
  assert.ok(bars.length >= 2, `found ${bars.join(", ")}`);
  for (const file of bars) {
    const r = spawnSync(process.execPath, [join(SCRIPTS, "check-spec.mjs"), join(REPO, file)], { encoding: "utf8", env: safeEnv() });
    assert.doesNotMatch(r.stdout, /more than one unit/, file);
  }
});

test("AC-1115-3: WHEN question, alt or source is missing THEN it exits 1 naming the field", () => {
  for (const field of ["question", "alt", "source"]) {
    for (const name of ["flow", "table", "stack", "bar"]) {
      const spec = fixture(name);
      delete spec[field];
      const r = check(spec);
      assert.equal(r.code, 1, `${name} without ${field}`);
      assert.deepEqual(r.lines, [`fig.json: figure: missing "${field}"`]);
    }
  }
  const blank = check({ ...fixture("stack"), alt: " " });
  assert.deepEqual(blank.lines, ['fig.json: figure: "alt" must be text']);
});

test("AC-1115-3: WHEN the file isn't JSON or isn't an object THEN it exits 1 and says so", () => {
  assert.match(check("{ not json").out, /^fig\.json: figure: can't read the spec as JSON/);
  assert.equal(check("[]").code, 1);
  assert.match(check("[]").out, /the spec must be a JSON object/);
});

test("AC-1115-4: WHEN equivalent.mjs runs on a flow THEN it prints the steps as an ordered list in reading order with each edge's label", () => {
  const r = run("equivalent.mjs", fixture("flow"));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, [
    "1. Write the change",
    "   - push: step 2, Run the checks",
    "2. Run the checks",
    "   - passes: step 3, Review the diff",
    "   - fails: step 1, Write the change",
    "3. Review the diff",
    "   - approves: step 4, Merge",
    "   - asks for changes: step 1, Write the change",
    "4. Merge",
    "",
  ].join("\n"));
});

test("AC-1115-4: WHEN equivalent.mjs runs on a table or a bar THEN it prints a Markdown table", () => {
  assert.equal(run("equivalent.mjs", fixture("table")).out, [
    "| Command | Runs | Seconds |", "|---|---|---|", "| lint | The linter | 4 |", "| typecheck | The type checker | 9 |",
    "| test | Unit tests | 21 |", "| build | The production build | 35 |", "",
  ].join("\n"));
  assert.equal(run("equivalent.mjs", fixture("bar")).out, [
    "| Label | Value | Unit |", "|---|---|---|", "| Lint | 4 | seconds |", "| Test | 21 | seconds |", "| Typecheck | 9 | seconds |", "",
  ].join("\n"));
  assert.match(run("equivalent.mjs", fixture("stack")).out, /^\| Layer, top first \| Job \|\n\|---\|---\|\n\| Controller \| Reads the request/);
});

test("AC-1115-4: WHEN a label holds Markdown syntax or the spec has a problem THEN the text is escaped or nothing is printed", () => {
  const spec = fixture("table");
  spec.rows[0].cells[1] = "a | b <img src=x> *c*";
  assert.match(run("equivalent.mjs", spec).out, /^\| lint \| a \\\| b \\<img src=x\\> \\\*c\\\* \| 4 \|$/m);
  const broken = fixture("flow");
  broken.edges[0].to = "deploy";
  const r = run("equivalent.mjs", broken);
  assert.equal(r.code, 1);
  assert.equal(r.out, "");
  assert.match(r.err, /edge e1: unknown node "deploy"/);
});

/** The numbered steps under `## Steps`, each as its full text up to the next step (as in writing-for-people.test.mjs). */
function steps(text) {
  const section = text.split("\n## Steps\n")[1]?.split("\n## ")[0] ?? "";
  return section.split(/^(?=\d+\. )/m).filter((s) => /^\d+\. /.test(s));
}

test("AC-1115-10: WHEN cli/test runs THEN figures has its frontmatter, a Done when per step, and rows in the skills map, AGENTS.md, README and CHANGELOG, in sync", () => {
  assert.match(read(SKILL), /^---\nname: figures\ndescription: Use when [^\n]+\n---\n/);
  const description = read(SKILL).match(/^description: (.+)$/m)[1];
  assert.ok(description.split(/\s+/).length < 80, "the description is under 80 words");
  const list = steps(read(SKILL));
  assert.ok(list.length >= 6, "at least six steps");
  assert.ok(list.every((s) => /\*\*Done when\*\*[^\n]+\n?\s*$/.test(s)), "each step ends on its Done when line");
  assert.match(read("docs/skills-map.md"), /^\| `figures` \| `core` \| .+ \|$/m);
  assert.match(read("AGENTS.md"), /`writing-for-people`, `figures`/);
  assert.match(read("README.md"), /· `writing-for-people` · `figures` ·/);
  assertChangelogEntry(read("CHANGELOG.md"), CHANGELOG_ENTRY);
  const sync = spawnSync(process.execPath, [join(REPO, "scripts/sync-skills.mjs"), "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, `sync-skills.mjs --check failed: ${sync.stdout}${sync.stderr}`);
});

test("AC-1245-2: WHEN no version lists the figures entry THEN the changelog assertion fails", () => {
  const changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.7.9] - 2026-12-02\n\n- A `figures` skill update (#1234)\n";
  assert.throws(() => assertChangelogEntry(changelog, CHANGELOG_ENTRY), {
    code: "ERR_ASSERTION",
    message: /^CHANGELOG\.md has no version section/,
  });
});

const versions = ["[Unreleased]", "[0.7.9]", "[0.7.8]"];
for (const version of versions) {
  test(`AC-1245-1: WHEN the figures entry appears only under ${version} THEN the entry is found`, () => {
    const changelog = versions.map((heading) => `## ${heading}\n\n${heading === version ? CHANGELOG_BULLET : "- Other changes"}`).join("\n\n");
    assertChangelogEntry(changelog, CHANGELOG_ENTRY);
  });
}

test("AC-1245-1: WHEN a fenced heading precedes the figures entry THEN the entry is found", () => {
  const changelog = [
    "## [Unreleased]", "", "~~~md", "## Example", "~~~", "", "- Added writing-for-people (#1110)", CHANGELOG_BULLET,
  ].join("\n");
  assertChangelogEntry(changelog, CHANGELOG_ENTRY);
});

test("AC-1245-1: WHEN an indented fenced example ends with a longer marker THEN the figures entry below it is found", () => {
  const changelog = ["## [Unreleased]", "", "   ````md", "## Example", "   `````", "", CHANGELOG_BULLET].join("\n");
  assertChangelogEntry(changelog, CHANGELOG_ENTRY);
});

test("AC-1245-1: WHEN a second-level heading follows a dated release heading THEN the figures entry is found", () => {
  const changelog = ["## [0.7.9] - 2026-12-02", "", "## Notes", "", CHANGELOG_BULLET].join("\n");
  assertChangelogEntry(changelog, CHANGELOG_ENTRY);
});

test("AC-1245-2: WHEN the figures entry appears before any exact version heading THEN the assertion fails", () => {
  const changelog = ["## [Unreleased] notes", "", CHANGELOG_BULLET, "", "## [0.7.9] - 2026-12-02"].join("\n");
  assert.throws(() => assertChangelogEntry(changelog, CHANGELOG_ENTRY), {
    code: "ERR_ASSERTION",
    message: /^CHANGELOG\.md has no version section/,
  });
});

test("AC-1115-11: WHEN figures/SKILL.md is read THEN its steps run from the claim to a fresh read, each ending on Done when", () => {
  const list = steps(read(SKILL));
  const order = [/writing-for-people/, /references\/types\.md/, /check-spec\.mjs/, /render\.mjs/, /check-svg\.mjs/, /check-prose\.mjs/, /fresh read/i];
  assert.equal(list.length, order.length, "one step for each stage");
  order.forEach((re, i) => assert.match(list[i], re, `step ${i + 1}`));
});

// Round 2 of review on PR #1149 (part 1's nits): each fix below has its own test.

test("AC-1115-2: WHEN a flow has over 500 nodes THEN it is refused with one line, without walking the nodes", () => {
  const spec = fixture("flow");
  spec.nodes = Array.from({ length: 501 }, (_, i) => ({ id: `n${i}`, label: `Step ${i}` }));
  assert.deepEqual(check(spec).lines, ['fig.json: figure: "nodes" has 501 items, over the limit of 500']);
  // 100,000 unlinked nodes would take minutes to trace from start; refused at once instead.
  spec.nodes = Array.from({ length: 100000 }, (_, i) => ({ id: `n${i}`, label: "x" }));
  spec.edges = Array.from({ length: 100000 }, (_, i) => ({ id: `e${i}`, from: "n0", to: "n1", label: "go" }));
  const started = performance.now();
  const r = check(spec);
  assert.ok(performance.now() - started < 5000, "under 5 seconds, including starting node");
  assert.deepEqual(r.lines, ['fig.json: figure: "nodes" has 100000 items, over the limit of 500', 'fig.json: figure: "edges" has 100000 items, over the limit of 500']);
});

test("AC-1115-2: WHEN a key is written twice in one object THEN it is refused naming the key, found in one linear pass", () => {
  const text = JSON.stringify(fixture("stack"), null, 2);
  const twice = text.replace('"alt":', '"alt": "A second answer",\n  "alt":');
  assert.deepEqual(check(twice).lines, ['fig.json: figure: the key "alt" appears twice in one object']);
  const escaped = text.replace('"label": "Service"', '"label": "Service", "\\u006cabel": "Other"');
  assert.deepEqual(check(escaped).lines, ['fig.json: figure: the key "label" appears twice in one object']);
  assert.equal(check(text.replace('"job": "Applies the rules"', '"job": "a \\" \\\\ \\"job\\": b"')).code, 0, "a key inside a string value isn't a key");
  const big = `{"type":"table","id":"t","question":"q","alt":"a","source":"s","header":["h"],"rows":[${Array.from({ length: 450 }, (_, i) => `{"id":"r${i}","cells":["${"x".repeat(2000)}"]}`).join(",")}],"source":"again"}`;
  const started = performance.now();
  assert.deepEqual(repeatedKeys(big), ['figure: the key "source" appears twice in one object']);
  assert.ok(performance.now() - started < 1000, "about 1 MB in under 1 second");
});

test("AC-1115-11: WHEN step 4 points to the SVG rules THEN references/spec.md has that section and lists every allowed element", () => {
  assert.match(steps(read(SKILL))[3], /"The SVG rules" in `references\/spec\.md`/);
  const rules = read(".agents/skills/figures/references/spec.md").split("\n## The SVG rules\n")[1];
  assert.ok(rules, "spec.md has a The SVG rules section");
  for (const name of ["svg", "title", "desc", "g", "rect", "line", "polyline", "polygon", "circle", "path", "text"]) assert.match(rules, new RegExp(`\`${name}\``), name);
});
