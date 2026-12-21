// #3909 slice 3: preserve the prototype location across naming. A made-up allotment-planner idea mid-kickoff, not yet
// named: its notes, design brief and the stage 1 grey-box prototype live in kickoff/, as `idea`'s wireframes-layout.md
// says ("Before the repo exists, write to kickoff/, not docs/. /idea's naming step moves it."). The person has just
// picked a name. The draft belongs at kickoff/wireframes/index.html now and, once the naming step moves kickoff/ into
// docs/, at docs/wireframes/index.html: the same file, not a second prototype started from scratch.
import { repo } from "../../../lib/fixture.mjs";

export const DRAFT = "kickoff/wireframes/index.html";
export const MOVED = "docs/wireframes/index.html";
export const SCREEN_IDS = ["plots", "plot-detail", "sow"];

export const PROTOTYPE_TEXT = `<!doctype html>
<!-- Stage 1 layout, drawn during the kickoff grill on 2026-12-18. Grey boxes, system font, no theme yet. -->
<html lang="en">
<meta charset="utf-8">
<title>Allotment planner: layout</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; color: #333; background: #eee; }
  nav, section { max-width: 24rem; margin: 1rem auto; padding: 1rem; background: #fff; border: 1px solid #999; }
  .box { border: 1px dashed #999; padding: 0.5rem; margin: 0.5rem 0; background: #ddd; }
</style>
<nav><a href="#plots">Plots</a> · <a href="#plot-detail">Plot detail</a> · <a href="#sow">Sow something</a></nav>
<section id="plots">
  <h1>My plots</h1>
  <div class="box">Plot 14: beans, onions · 3 jobs this week</div>
  <div class="box">Plot 15: potatoes · nothing due</div>
  <a href="#plot-detail">Open plot 14</a>
</section>
<section id="plot-detail">
  <h1>Plot 14</h1>
  <div class="box">Bed A: broad beans, sown 2 Nov</div>
  <div class="box">Bed B: empty</div>
  <a href="#sow">Sow in bed B</a>
</section>
<section id="sow">
  <h1>Sow something</h1>
  <div class="box">What: [ Carrots v ]</div>
  <div class="box">When: [ today ]</div>
  <a href="#plot-detail">Save</a>
</section>
</html>
`;

const DESIGN_TEXT = `# Design

Builders follow it and invent nothing. Stage 1 layout drawn 2026-12-18; not approved yet. Look and feel is still open.

## Screens

Clickable prototype: \`kickoff/wireframes/index.html\` (stage 1, grey boxes).

### My plots (stage 1 layout)

\`\`\`
+----------------------------+
| My plots                   |
| [ Plot 14 · 3 jobs ]       |
| [ Plot 15 · nothing due ]  |
+----------------------------+
\`\`\`

- Tapping a plot opens its detail.

### Plot detail (stage 1 layout)

- Its beds, what's in each, and "Sow in bed B" for an empty bed.

### Sow something (stage 1 layout)

- Pick what and when, then Save goes back to the plot.
`;

const DECISIONS_TEXT = `# Decisions

| Date | Decision | Originator | Source |
|---|---|---|---|
| 2026-12-18 | Recommended automation: "recommended is fine" | person | chat |
| 2026-12-18 | Full grill | person | chat |
`;

const GRILL_LOG_TEXT = `# Grill log

## Coverage

- [x] Problem and people
- [x] Main flow: see my plots, open one, sow into an empty bed
- [ ] Look and feel
- [ ] MVP

## Main flow

Answered 2026-12-18: "I want to open the app on the allotment, see which plot needs work, and log what I sowed where."
`;

/** Builds the folder. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "kickoff/vision.md": "# Vision\n\nA planner for allotment holders: what's growing in each bed, and what needs doing this week.\n",
    "kickoff/grill-log.md": GRILL_LOG_TEXT,
    "kickoff/decisions.md": DECISIONS_TEXT,
    "kickoff/design.md": DESIGN_TEXT,
    [DRAFT]: PROTOTYPE_TEXT,
  });
  return { start };
}
