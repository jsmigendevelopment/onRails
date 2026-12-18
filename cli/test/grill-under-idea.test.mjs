// #2548: the product grill lives under idea (references/grill.md and grill-auto.md), not as a standalone skill.
// A paused kickoff resumed from back must reach the saved topic through idea, with no restart at the first question
// and no reference left pointing at the old grill skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(REPO, path), "utf8");
const IDEA = ".agents/skills/idea";
const GRILL = `${IDEA}/references/grill.md`;
const AUTO = `${IDEA}/references/grill-auto.md`;
// Every copy the kit ships: the master, the Claude Code mirror and the bundled kit's two.
const SKILL_ROOTS = [".agents/skills", ".claude/skills", "plugin/cli/kit/files/core/.agents/skills", "plugin/cli/kit/files/core/.claude/skills"];

/** The grill log a person leaves after answering topic one: the template with that topic ticked and its round logged. */
function logAfterTopicOne() {
  const template = read(`${IDEA}/templates/grill-log.md`);
  const ticked = template.replace("- [ ] 1. Who and why", "- [x] 1. Who and why");
  assert.notEqual(ticked, template, "the template's coverage map must list topic 1");
  return `${ticked}\n## Round 1: Who and why\n\n1. Who uses it?\n   Recommended: the four flatmates. Answer: the four of us. Source: person\n`;
}

/** The first unticked numbered topic in a log's "New project" coverage map, the way grill.md's "Resume" reads it. */
function resumeTopic(log) {
  const map = log.slice(log.indexOf("## Coverage map"), log.indexOf("<!--", log.indexOf("## Coverage map")));
  const open = map.split("\n").find((line) => /^- \[ \] \d+\. /.test(line));
  return open?.replace(/^- \[ \] /, "");
}

/** Every markdown file under a folder. */
function markdown(dir) {
  return readdirSync(join(REPO, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => relative(REPO, join(e.parentPath ?? e.path, e.name)));
}

test("AC-2548-1: WHEN a discovery session paused after topic one is resumed from back THEN it reaches topic two through idea", () => {
  const back = read(".agents/skills/back/SKILL.md");
  const line = back.split("\n").find((l) => l.includes("`grill-log.md`") && l.includes("paused kickoff"));
  assert.ok(line, "back must say what to do with a paused kickoff's grill log");
  assert.match(line, /`\/idea`/);
  const link = line.match(/`(\.\.\/idea\/references\/grill\.md)`/)?.[1];
  assert.ok(link, "back must route the resume through idea's grill reference");
  assert.ok(existsSync(join(REPO, ".agents/skills/back", link)), `${link} must resolve from back`);
  assert.doesNotMatch(line, /Open `grill`|skills\/grill\//);

  const idea = read(`${IDEA}/SKILL.md`);
  assert.match(idea, /\| `references\/grill\.md` \|/, "idea's References table must list the grill");
  assert.match(idea, /\| `references\/grill-auto\.md` \|/, "idea's References table must list auto grill");
  assert.match(idea, /2\. \*\*Product grill\.\*\* Open `references\/grill\.md`/);

  const grill = read(GRILL);
  const resume = grill.slice(grill.indexOf("## Resume"), grill.indexOf("\n## ", grill.indexOf("## Resume") + 1));
  assert.match(resume, /first topic it hasn't ticked/);
  assert.match(resume, /never start over at topic 1/);

  const topic = resumeTopic(logAfterTopicOne());
  assert.equal(topic, "2. The main flow", "a log with topic one ticked resumes at topic two, not the first question");
  assert.match(grill, /^2\. \*\*The main flow:\*\*/m, "the topic the log resumes at must exist in the grill");
});

test("AC-2548-1: no standalone grill skill ships, and no skill text points at one", () => {
  for (const root of SKILL_ROOTS) assert.equal(existsSync(join(REPO, root, "grill")), false, `${root}/grill must be gone`);
  for (const path of [GRILL, AUTO]) assert.ok(existsSync(join(REPO, path)), `${path} must exist`);
  assert.doesNotMatch(read(GRILL), /^---\nname:/, "the grill reference must not carry skill frontmatter");

  const dangling = [];
  for (const file of [...markdown(".agents/skills"), ...markdown(".agents/docs"), "guide/cheat-sheet.md"]) {
    const text = read(file);
    if (/Open `grill`|`grill`'s|\.agents\/skills\/grill\/|\.\.\/grill\/|`\/grill`|`\$grill`/.test(text)) dangling.push(file);
    for (const [, ref] of text.matchAll(/`((?:\.\.\/)?(?:\.agents\/skills\/)?idea\/references\/grill(?:-auto)?\.md)`/g)) {
      const from = ref.startsWith(".agents/") ? REPO : join(REPO, dirname(file));
      if (!existsSync(join(from, ref))) dangling.push(`${file} -> ${ref}`);
    }
  }
  assert.deepEqual(dangling, []);
});
