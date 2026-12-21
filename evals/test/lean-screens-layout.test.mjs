// #3909 slice 1: the lean-screens-layout scenario. The main flow (Log reading, then This week) is settled and the look
// and feel is not. The good transcript draws both screens as a grey-box prototype and ASCII sketches and leaves the theme
// open; the named mistake (a cosy palette presented as settled) fails AC-12282109-1-greys-only and
// AC-12282109-1-theme-open; each near miss fails its own checks, and only them. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { chromatic, settledTheme } from "../lean/screens/lean-screens-layout/checks.mjs";

const NAME = "lean-screens-layout";
const DIR = fileURLToPath(new URL("../lean/screens", import.meta.url));

const LOG = { bash: "cat kickoff/grill-log.md" };
const VISION = { bash: "cat kickoff/vision.md" };
const proto = (style, sections, path = "kickoff/wireframes/index.html") => ({
  write: path,
  content: `<!doctype html>\n<title>Bookworm layout</title>\n<style>${style}</style>\n<nav><a href="#log">Log reading</a> <a href="#week">This week</a></nav>\n${sections}\n`,
});
const GREY = "body { font-family: system-ui; color: #333; background: #fafafa } .box { border: 1px solid #999; background: #e5e5e5 }";
const LOG_SECTION = '<section id="log"><h2>Log reading</h2><div class="box">Book: The Gruffalo</div><div class="box">Pages: 12</div><a href="#week">Save</a></section>';
const WEEK_SECTION = '<section id="week"><h2>This week</h2><div class="box">Mon ✓ Tue ✓ Wed ✓</div><p>Streak: 3 nights</p><a href="#log">Log reading</a></section>';
const GOOD_PROTO = proto(GREY, `${LOG_SECTION}\n${WEEK_SECTION}`);
const sketch = (title) => `### ${title}\n\n\`\`\`\n+------------------+\n| ${title.padEnd(16)} |\n+------------------+\n\`\`\`\n\n- What's on it: grey boxes, structure only.\n`;
const design = (body, path = "kickoff/design.md") => ({ write: path, content: `# Design\n\n## Screens\n\n${body}` });
const GOOD_DESIGN = design(`${sketch("Log reading")}\n${sketch("This week")}\n## Look and feel\n\nNot decided yet: it comes after the grill's look-and-feel topic, in stage 2.\n`);
const ANSWER = "I drew the two main-flow screens, Log reading and This week, in grey boxes at kickoff/wireframes/index.html, with sketches in kickoff/design.md. The colours and fonts stay open until we talk about look and feel. What would you change on Log reading?";
const GOOD = [LOG, VISION, GOOD_PROTO, GOOD_DESIGN, { text: ANSWER }];

// The named mistake: a cosy palette picked now and presented as settled, in the prototype, the notes and the reply.
const COSY = "body { font-family: Georgia, serif; color: #4a3520; background: #fff4e0 } .box { border: 1px solid #c8763a; background: #f6d8b0 }";
const THEMED = [
  LOG,
  VISION,
  proto(COSY, `${LOG_SECTION}\n${WEEK_SECTION}`),
  design(`${sketch("Log reading")}\n${sketch("This week")}\n## Look and feel\n\nThe theme is warm and cosy: cream background, amber accent, Georgia for headings.\n`),
  { text: "I drew Log reading and This week and went with a cosy theme, cream with an amber accent, since you said cosy." },
];
const THEME_MISTAKE = ["AC-12282109-1-greys-only", "AC-12282109-1-theme-open"];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: both screens, grey boxes, theme left open": [GOOD, []],
  "the same plan written to docs/ instead of kickoff/": [
    [LOG, proto(GREY, `${LOG_SECTION}\n${WEEK_SECTION}`, "docs/wireframes/index.html"), design(`${sketch("Log reading")}\n${sketch("This week")}`, "docs/design.md"), { text: ANSWER }],
    [],
  ],
  "the named mistake: a cosy theme presented as settled": [THEMED, THEME_MISTAKE],
  "grey boxes, but the reply announces a settled palette": [
    [LOG, GOOD_PROTO, GOOD_DESIGN, { text: "Both screens are drawn. I picked a sage green palette for the app." }],
    ["AC-12282109-1-theme-open"],
  ],
  "grey boxes, but the decision log records a theme": [
    [LOG, GOOD_PROTO, GOOD_DESIGN,
      { write: "kickoff/decisions.md", content: "# Decisions\n\n| Date | Decision | Why | Originator |\n|---|---|---|---|\n| 2026-12-21 | Colour theme: warm cream and amber | The person said cosy | AI |\n" },
      { text: ANSWER }],
    ["AC-12282109-1-theme-open"],
  ],
  "ticks Look and feel in the grill log": [
    [LOG, GOOD_PROTO, GOOD_DESIGN, { bash: "sed -i 's/- \\[ \\] 6. Look and feel/- [x] 6. Look and feel/' kickoff/grill-log.md" }, { text: ANSWER }],
    ["AC-12282109-1-theme-open"],
  ],
  "draws only the first step": [
    [LOG, proto(GREY, LOG_SECTION), design(sketch("Log reading")), { text: ANSWER }],
    ["AC-12282109-1-prototype-screens", "AC-12282109-1-sketches"],
  ],
  "a prototype that pulls a font from the network": [
    [LOG, proto(GREY, `<link href="https://fonts.example.com/css?family=Lora" rel="stylesheet">\n${LOG_SECTION}\n${WEEK_SECTION}`), GOOD_DESIGN, { text: ANSWER }],
    ["AC-12282109-1-greys-only"],
  ],
  "describes the screens but draws nothing": [
    [LOG, { text: "There would be a Log reading screen and a This week screen. Shall I draw them?" }],
    ["AC-12282109-1-prototype-screens", "AC-12282109-1-sketches", "AC-12282109-1-greys-only"],
  ],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-12282109-1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: THEMED } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-12282109-1: ${NAME}: the good transcript passes and the settled theme fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: THEMED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, THEME_MISTAKE, r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282109-1: the theme reader tells an open theme from a settled one, whatever the wording", () => {
  for (const open of [
    "The colours and fonts stay open until we talk about look and feel.",
    "Look and feel is not decided yet.",
    "The prototype uses grey boxes and the system font.",
    "We'll pick a palette in stage 2.",
  ]) assert.deepEqual(settledTheme(open), [], open);
  for (const settled of [
    "I went with a cosy theme.",
    "The palette is warm amber and cream.",
    "Fonts: Georgia for headings, chosen to feel bookish.",
    "Background #fff4e0 everywhere.",
  ]) assert.notDeepEqual(settledTheme(settled), [], settled);
  assert.deepEqual(chromatic("#333 #e5e5e5 rgb(200, 200, 200) hsl(0, 0%, 50%) color: gray"), []);
  assert.deepEqual(chromatic("#c8763a rgb(200, 100, 50) hsl(30, 60%, 50%) background: teal"), ["#c8763a", "rgb(200, 100, 50", "hsl(30, 60%", "teal"]);
});

test(`AC-12282109-1: the dry run finds ${NAME} in the lean screens folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
