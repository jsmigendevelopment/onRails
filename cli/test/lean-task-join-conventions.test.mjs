import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3068 slice 2: at `join` step 4 the project's code disagrees with a kit convention. The path is join/SKILL.md step 4,
// then join/references/conventions.md. A shorter reference must keep the four comparison fields, the State example
// (Redux in the repo; the kit's local state, then the URL, then Zustand; keep theirs and use ours for new modules), the
// decision destinations, and the split between a library already in the code (a clash row) and an area with no code yet
// (the kit default to confirm, not a question).
const SOURCE = ".agents/skills/join/references/conventions.md";
const COPY = ".claude/skills/join/references/conventions.md";
const url = (p) => new URL(`../../${p}`, import.meta.url);
const read = (p) => readFileSync(url(p), "utf8");
// The whole file on 42d8d9313 (and on aimain 481c28ea).
const BEFORE_BYTES = 1415;

const text = read(SOURCE);
const join = read(".agents/skills/join/SKILL.md");
const step = (doc, n) => {
  const i = doc.search(new RegExp(`^${n}\\. `, "m"));
  assert.ok(i >= 0, `no step ${n}`);
  const j = doc.slice(i + 1).search(/^(\d+\. |## )/m);
  return doc.slice(i, j < 0 ? doc.length : i + 1 + j);
};
const line = (start) => {
  const l = text.split("\n").find((x) => x.trimStart().startsWith(start));
  assert.ok(l, `${SOURCE} keeps the line starting: ${start}`);
  return l;
};
const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

test("AC-1913172-1: WHEN project code disagrees with a kit convention THEN the lookup keeps the four fields and the State recommendation", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The caller selects this reference at step 4 only, and it runs in the background.
  assert.match(step(join, 4), /^4\. \*\*Compare conventions\.\*\* Open `references\/conventions\.md` now and follow it/);
  assert.match(text, /^Step 4 of `join`, after step 3 \(the repo runs\)\. Run it in a background sub-agent/m);
  // Code is compared, not the README, against the kit guides, which exist.
  assert.match(text, /Compare the repo's code, not its README \(rule 3\), with the kit's `guide\/app-conventions\.md` and `guide\/code-style\.md`/);
  for (const f of ["app-conventions.md", "code-style.md"]) assert.ok(existsSync(url(`.agents/skills/build/references/${f}`)), `build has ${f}`);
  assert.match(text, /state libraries/, "state is one of the compared areas");
  // The four comparison fields, then the worked State row.
  assert.deepEqual(cells(line("| Area |")), ["Area", "Theirs", "Ours", "Recommendation"]);
  assert.deepEqual(cells(line("| State |")), [
    "State",
    "Redux for everything",
    "local, then the URL, then Zustand",
    "keep theirs for now; new modules use ours",
  ]);
  // The choice per row, the Full rule and the existing destinations.
  assert.match(text, /The person picks per row: \*\*keep theirs, adopt ours, or merge\.\*\* Three rows a round, each with your recommendation\./);
  assert.match(text, /On Full, take your recommendation for every row and record it as "AI pick, not reviewed"\./);
  assert.match(text, /Write each answer to `docs\/decisions\.md` and to "Conventions this repo keeps" in `docs\/architecture\.md`\./);
  assert.match(text, /\*\*Never silently switch a repo to the kit's conventions\.\*\* "Adopt ours" means an issue for the move, not a quiet rewrite\./);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the reference is under ${BEFORE_BYTES} B`);
  assert.equal(Buffer.byteLength(read(COPY), "utf8"), Buffer.byteLength(text, "utf8"), "both hosts measure the same");
});

test("AC-1913172-1: WHEN charts are already in the code THEN it is a clash row; WHEN the repo has no charts yet THEN the kit default is confirmed", () => {
  const area = line("- An area with no code yet");
  assert.match(area, /\(forms, data grids, charts, Markdown, code highlighting, long lists, keyboard shortcuts\)/);
  // No charts yet: confirm the default from idea's stack table, not a question, and no clash row.
  assert.match(area, /the kit's TanStack default \(the table in `idea`'s `references\/stack\.md`\) is the pick to confirm, not a question\./);
  assert.match(read(".agents/skills/idea/references/stack.md"), /^\| Charts \| TanStack Charts/m, "idea's stack table has the Charts default");
  // A chart library already used in the code: a clash row like State.
  assert.match(area, /A library the code already uses there is a clash row\.$/);
  assert.ok(area.indexOf("pick to confirm") < area.indexOf("is a clash row"), "the no-code case comes first, the clash after");
});
