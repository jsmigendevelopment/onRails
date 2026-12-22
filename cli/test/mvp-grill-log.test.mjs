// #4147 slice 4 (M1): resume at the first unresolved MVP choice.
//
// A kickoff on the Notes pitch ("Save Buy milk and find it again after reopening. Sharing can wait.") stops inside
// topic 5 (the MVP): the person has chosen how to capture a note but not yet how to find it again. The saved
// grill-log.md must name the open retrieval choice and the exact next question, and must not lead the resumed session
// to ask about capture again. The test fills the shipped template the way a session saves it after that round, using
// the template's own worked example, and reads the resume point back from the saved file alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REL = "idea/templates/grill-log.md";
// Every copy the kit ships: the master, the Claude Code mirror and the bundled kit's two.
const ROOTS = [".agents/skills", ".claude/skills", "plugin/cli/kit/files/core/.agents/skills", "plugin/cli/kit/files/core/.claude/skills"];
const FIELDS = ["Topic", "Settled (never ask again)", "Open choice", "Next question"];

const read = (root) => readFileSync(join(REPO, root, REL), "utf8");

/** The "## Resume here" section of a log, up to the next heading. */
function resumeSection(log) {
  const start = log.indexOf("## Resume here\n");
  assert.ok(start >= 0, "the log has a Resume here section");
  const end = log.indexOf("\n## ", start + 1);
  return log.slice(start, end < 0 ? undefined : end);
}

/** The field values of a "- Name: value" list. */
function fields(text) {
  const out = {};
  for (const name of FIELDS) {
    const line = text.split("\n").find((l) => l.startsWith(`- ${name}: `) || l === `- ${name}:`);
    assert.ok(line !== undefined, `field "${name}" is present`);
    out[name] = line.slice(`- ${name}:`.length).trim();
  }
  return out;
}

/** The template's worked example: the commented fields inside its Resume here section. */
function workedExample(template) {
  const section = resumeSection(template);
  const comment = section.slice(section.indexOf("<!--"), section.indexOf("-->"));
  assert.ok(comment.includes("Buy milk"), "the worked example uses the Notes pitch");
  return fields(comment);
}

/** The first unticked numbered topic in the "New project" coverage map, as grill.md's "Resume" reads it. */
function resumeTopic(log) {
  const map = log.slice(log.indexOf("## Coverage map"), log.indexOf("<!--", log.indexOf("## Coverage map")));
  return map.split("\n").find((l) => /^- \[ \] \d+\. /.test(l))?.replace(/^- \[ \] /, "");
}

/** The log a session saves after the capture round of topic 5: topics 1-4 ticked, the round logged, the resume point filled. */
function savedAfterCapture(template) {
  let log = template;
  for (const t of ["1. Who and why", "2. The main flow", "3. Features (the person's ideas first)", "4. The floor"]) {
    const ticked = log.replace(`- [ ] ${t}`, `- [x] ${t}`);
    assert.notEqual(ticked, log, `the coverage map lists ${t}`);
    log = ticked;
  }
  const ex = workedExample(template);
  const blank = FIELDS.map((f) => `- ${f}: `).join("\n");
  assert.ok(log.includes(blank), "the template offers blank resume fields");
  log = log.replace(blank, FIELDS.map((f) => `- ${f}: ${ex[f]}`).join("\n"));
  const round = [
    "### Round 5 · topic: the MVP",
    "",
    "**Q13.** How does a note get in: you type it, or something else?",
    "**Recommended:** type it; it is saved on this device straight away.",
    "**Answer:** I type \"Buy milk\" and it's saved.",
    "**Source:** person",
    "",
  ].join("\n");
  return log.replace("## Auto grill", `${round}\n## Auto grill`);
}

test("every shipped copy of the grill-log template is the same file", () => {
  const master = read(ROOTS[0]);
  for (const root of ROOTS.slice(1)) assert.equal(read(root), master, `${root}/${REL} matches the master`);
});

test("AC-4: WHEN the interview stops after the user chooses capture but before choosing how to retrieve a note THEN the saved example identifies the unresolved retrieval decision and the exact next question without repeating capture", () => {
  const saved = savedAfterCapture(read(ROOTS[0]));
  const point = fields(resumeSection(saved).split("<!--")[0]);

  // The coverage map and the resume point agree on where the interview stopped.
  assert.equal(resumeTopic(saved), "5. The MVP");
  assert.equal(point.Topic, "5. The MVP");

  // The open choice is retrieval, named against the pitch.
  assert.match(point["Open choice"], /^retrieval: /);
  assert.match(point["Open choice"], /finds "Buy milk" again after reopening/);
  assert.doesNotMatch(point["Open choice"], /capture/i);

  // Capture is recorded as settled, with the round it came from and its source.
  assert.match(point["Settled (never ask again)"], /^capture: .*\(Q13, person\)$/);
  assert.ok(saved.includes("**Q13.** How does a note get in"), "the settled answer points at a logged question");

  // The exact next question: one question, about finding the note, that re-asks nothing already logged.
  const next = point["Next question"];
  assert.ok(next.endsWith("?") && next.split("?").length === 2, "one question");
  assert.match(next, /find "Buy milk"/);
  assert.doesNotMatch(next, /\b(type|capture|save|saved|get in)\b/i, "it does not ask about capture again");
  const asked = [...saved.matchAll(/^\*\*Q\d+\.\*\* (.+)$/gm)].map((m) => m[1].trim());
  assert.ok(asked.length > 0 && !asked.includes(next), "the next question is not one already asked");
});

test("the blank template keeps the resume fields empty, so a new grill starts at topic 1", () => {
  const template = read(ROOTS[0]);
  const point = fields(resumeSection(template).split("<!--")[0]);
  for (const f of FIELDS) assert.equal(point[f], "", `${f} is blank in the template`);
  assert.equal(resumeTopic(template), "1. Who and why");
});
