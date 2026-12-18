// #1114 (from #1107): writing-for-people's long-post path. check-outline.mjs ready blocks section briefs until the
// outline names its research and an approved opener; opener fails an assembled post whose first lines drift from it.
// Each CLI test runs the script in a temp project folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { POST, SKILL_DIR, outline, project, read, run } from "./check-outline-helpers.mjs";

const FRESH = "ask for a fresh decision on the opener";

const ready = (text, more) => run({ ...project(more), "outline.md": text }, ["ready", "outline.md"]);
const opener = (post, text = outline()) => run({ ...project(), "outline.md": text, "post.md": post }, ["opener", "outline.md", "post.md"]);

test("AC-1114-1: WHEN research, opener, approved_by or approved_revision is missing or empty THEN ready exits 1 and names every missing item, one per line", () => {
  const all = ready(outline({ research: null, opener: "", approved_by: "", approved_revision: null }));
  assert.equal(all.code, 1);
  assert.deepEqual(all.lines.map((l) => l.split(" - ")[0]), ["missing: research", "missing: opener", "missing: approved_by", "missing: approved_revision"]);
  for (const field of ["research", "opener", "approved_by", "approved_revision"]) {
    const one = ready(outline({ [field]: "" }));
    assert.deepEqual([one.code, one.lines.map((l) => l.split(" - ")[0])], [1, [`missing: ${field}`]], field);
  }
  const template = run({ ...project(), "outline.md": read(`${SKILL_DIR}/templates/post-outline.md`) }, ["ready", "outline.md"]);
  assert.equal(template.code, 1);
  assert.equal(template.lines.filter((l) => l.startsWith("missing: ")).length, 4, template.out);
});

test("AC-1114-2: WHEN research points to a file that does not exist THEN ready exits 1 naming the path", () => {
  const r = ready(outline({ research: "docs/research/nowhere.md" }));
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines, ["missing: research file docs/research/nowhere.md (no such file)"]);
});

test("AC-1114-3: WHEN all four fields are present and the research file exists THEN ready exits 0", () => {
  const r = ready(outline());
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(r.lines, ["ready: the opener is approved by the person (revision r3)"]);
});

test("AC-1114-4: WHEN approved_by is the AI pick THEN below Full ready exits 1 with the person's approval, and on Full it exits 0 naming the pick", () => {
  const text = outline({ approved_by: "AI pick, not reviewed" });
  for (const stack of ["- **Level:** recommended\n", "- **Level:** hands-on\n", "- **Level:** custom\n", "# Stack\n", null]) {
    const r = ready(text, { "docs/stack.md": stack ?? undefined });
    assert.equal(r.code, 1, String(stack));
    assert.equal(r.lines.length, 1, r.out);
    assert.match(r.lines[0], /^the opener needs the person's approval: docs\/stack\.md (?:sets the level to (?:recommended|hands-on|custom), below Full|sets no level, so it is below Full);/);
  }
  const full = ready(text, { "docs/stack.md": "## Automation level\n\n- **Level:** full  <!-- recommended | full -->\n" });
  assert.equal(full.code, 0, full.out);
  assert.deepEqual(full.lines, ["opener: AI pick, not reviewed"]);
});

test("AC-1114-5: WHEN the post's first lines after the title match the approved opener apart from line endings and trailing spaces THEN opener exits 0", () => {
  assert.equal(opener(POST).code, 0, opener(POST).out);
  const crlf = POST.replace(/\n/g, "\r\n").replace("first line.", "first line.  \t");
  const r = opener(crlf, outline().replace(/\n/g, "\r\n"));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.lines, ["opener: the post opens with the approved opener (2 lines)"]);
  // Blank lines don't count, so the opener may sit in two paragraphs.
  assert.equal(opener(POST.replace("line.\nThe", "line.\n\nThe")).code, 0);
});

test("AC-1114-6: WHEN one word differs, a word is added or a line is dropped THEN opener exits 1 with - and + words and the fresh-decision line", () => {
  const cases = {
    "one word differs": [POST.replace("Plain words", "Simple words"), ["- Plain", "+ Simple"]],
    "a word is added": [POST.replace("says what", "says exactly what"), ["+ exactly"]],
    "a line is dropped": [POST.replace("The second line says what you get.\n", ""), ["- second line says what you get.", "+ body goes on."]],
  };
  for (const [name, [post, diff]] of Object.entries(cases)) {
    const r = opener(post);
    assert.equal(r.code, 1, name);
    assert.match(r.lines[0], /^opener: the post's opening differs from the approved opener \(approved revision r3, from post line 3\)$/, name);
    assert.deepEqual(r.lines.slice(1, -1), diff, name);
    assert.ok(r.lines.at(-1).startsWith(FRESH), name);
    assert.match(r.lines.at(-1), /below Full, the person makes it; on Full, pick again, record "AI pick, not reviewed"/);
  }
});

test("AC-1114-7: WHEN a curly quote replaces a straight one THEN it counts as a change", () => {
  const text = outline({ opener: `It's "done" now.` });
  assert.equal(opener(`# T\n\nIt's "done" now.\n`, text).code, 0);
  const r = opener(`# T\n\nIt’s “done” now.\n`, text);
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines.slice(1, -1), [`- It's "done"`, "+ It’s “done”"]);
});

test("AC-1114-8: WHEN the post has front matter or MDX imports above the title THEN they are skipped before comparing", () => {
  const front = "---\ntitle: A post\nsummary: Plain words, first line.\n---\n";
  const imports = 'import Chart from "../chart.astro";\nimport {\n  Note,\n  Aside,\n} from "../notes";\nexport const meta = {\n  draft: false,\n};\n\n';
  for (const post of [front + POST, imports + POST, front + imports + POST, "+++\ntitle = 'A post'\n+++\n" + POST]) {
    const r = opener(post);
    assert.equal(r.code, 0, `${post}\n${r.out}`);
  }
  // The skipped lines are not compared: an opener hidden in front matter above a changed body still fails.
  assert.equal(opener(`---\nnote: |\n  Plain words, first line.\n---\n# A post\n\nOther words.\n`).code, 1);
});

const TEMPLATES = ["post-outline.md", "section-brief.md", "figure-brief.md"].map((n) => `${SKILL_DIR}/templates/${n}`);
const SECTION_FIELDS = ["Post and outline revision", "Reader and job", "Post promise", "Section ID and slot", "The one question it answers", "Word budget and shape",
  "Reader knows on entry", "Next section owns", "Locked wording", "Outside this section", "Evidence rows", "Voice packet", "Edit pair", "Figure handoff", "Reader action", "Acceptance"];
const FIGURE_FIELDS = ["Figure ID", "Reader question", "Takeaway", "Placement", "Form and why", "Inputs with provenance", "Facts and limits", "Reading order and edge labels",
  "Chart axes and units", "Approved labels", "Output widths", "Acceptance"];

test("AC-1114-9: WHEN the templates and blog.md are scanned THEN no email or @ handle, and each brief has every field as a {{...}} placeholder", () => {
  for (const path of [...TEMPLATES, `${SKILL_DIR}/references/blog.md`]) {
    const text = read(path);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[\w.-]+/, `${path}: an email address`);
    assert.doesNotMatch(text, /(?:^|[^\w`])@[A-Za-z0-9][\w-]*/m, `${path}: an @ handle`);
  }
  const fields = (path, names) => {
    const text = read(path);
    for (const name of names) assert.match(text, new RegExp(`^${name}: \\{\\{[^}\\n]+\\}\\}`, "m"), `${path}: ${name}`);
  };
  fields(TEMPLATES[1], SECTION_FIELDS);
  fields(TEMPLATES[2], FIGURE_FIELDS);
  assert.match(read(TEMPLATES[1]), /three blocks, titled COPY, SUPPORT and OPEN/);
  assert.match(read(TEMPLATES[1]), /footnote marker after the punctuation[^\n]*title goes only in its note/);
  assert.match(read(TEMPLATES[2]), /five blocks, titled SPEC, CAPTION, ALT, SUPPORT and OPEN/);
  for (const path of TEMPLATES) assert.doesNotMatch(read(path), /\b(?:Claude|Opus|Sonnet|Haiku|GPT|Codex|Gemini)\b/, `${path} names a model`);
});

test("AC-1114-10: WHEN references/blog.md is read THEN its stages run in order and each ends with a Done when", () => {
  const text = read(`${SKILL_DIR}/references/blog.md`);
  const stages = text.split(/^## /m).slice(1);
  assert.deepEqual(stages.map((s) => s.split("\n")[0]), ["1. Research", "2. Outline gate", "3. Section briefs", "4. Section writers and figure makers, in parallel",
    "5. Assembly", "6. The notes pass", "7. Prose and term checks", "8. A fresh read", "9. The person's publication decision"]);
  for (const stage of stages) assert.match(stage.trim().split("\n").at(-1), /^\*\*Done when\*\* /, stage.split("\n")[0]);
  assert.match(stages[1], /onrails writing check-outline ready <outline>` from the project root, before any section is assigned/);
  assert.match(stages[4], /onrails writing check-outline opener <outline> <post>`/);
  assert.match(stages[5], /onrails writing check-notes --footnotes <post>` on the rendered page \(`\.html`\) when the project builds one, else on the post's Markdown source/);
  assert.match(stages[6], /onrails writing check-prose <post\.md> <figures>`/);
});

test("AC-1114-11: WHEN the skill's step 4 is read THEN a long post goes to references/blog.md and short pieces stay on the short path", () => {
  const skill = read(`${SKILL_DIR}/README.md`);
  const step4 = skill.split(/^4\. /m)[1].split(/^5\. /m)[0];
  assert.match(step4, /A long post \([^)]*\) follows `references\/blog\.md`/);
  assert.match(step4, /Short pieces \(release notes, a README, an email, a client page\) stay on these steps\./);
  assert.match(skill, /^\| `references\/blog\.md` \| Step 4 names a long post/m);
});
