// #4148 slice 1 (M1): trace each proposed feature to its effect on the demo.
//
// Task: during /idea, a planner fills `kickoff/features.md` from `idea`'s templates/features.md. Each must-have names
// the demo step it serves and what breaks there without it; a feature that breaks no step is parked, keeping its
// Originator. The worked example uses a disposable Notes pitch. This test reads the shipped template (all four tracked
// copies), parses the filled example the way a planner reads it, and checks every must is traced to a real demo step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REL = "skills/idea/templates/features.md";
const COPIES = [".agents", ".claude", "plugin/cli/kit/files/core/.agents", "plugin/cli/kit/files/core/.claude"].map((d) => `${d}/${REL}`);
const HEADINGS = ["# Features", "## The demo", "## Trace to the demo", "## Worked example", "## Floor checklist"];
const PITCH = "Save Buy milk and find it again after reopening. Sharing can wait.";

const read = (rel) => readFileSync(join(REPO, rel), "utf8");

/** The text under one `## ` heading, up to the next. */
function section(text, heading) {
  return text.split(`\n${heading}\n`)[1]?.split(/\n## /)[0] ?? "";
}

/** Rows of every Markdown table in a block whose header starts with `| <first> |`, as arrays of trimmed cells. */
function rows(block, first) {
  const out = [];
  let on = false;
  for (const line of block.split("\n")) {
    if (!line.startsWith("|")) { on = false; continue; }
    const cells = line.slice(1, -1).split("|").map((c) => c.trim());
    if (cells[0] === first && !on) { on = true; continue; }
    if (on && !/^-+$/.test(cells[0])) out.push(cells);
  }
  return out;
}

/** What a planner reads from a filled features block: demo steps, the feature list and the trace. */
function parse(block) {
  return {
    demo: [...block.matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] })),
    features: rows(block, "Feature").filter((c) => c.length === 5)
      .map(([name, what, priority, originator, status]) => ({ name, what, priority, originator, status })),
    trace: rows(block, "Feature").filter((c) => c.length === 3).map(([name, step, breaks]) => ({ name, step, breaks })),
  };
}

/** Every must breaks a named demo step without it; every parked feature keeps its origin. Returns the errors. */
function checkTrace({ demo, features, trace }) {
  const errors = [];
  const steps = new Set(demo.map((d) => d.n));
  if (!demo.length) errors.push("no demo steps");
  for (const f of features) {
    const t = trace.find((r) => r.name === f.name);
    if (!f.originator) errors.push(`${f.name}: no originator`);
    if (f.priority === "must") {
      if (!t) { errors.push(`${f.name}: must with no trace`); continue; }
      if (!steps.has(Number(t.step))) { errors.push(`${f.name}: traced to step "${t.step}", not a demo step`); continue; }
      const said = t.breaks.match(/^Step (\d+): (.+)$/);
      if (!said || said[1] !== t.step) errors.push(`${f.name}: doesn't say what breaks at step ${t.step}`);
    } else if (!["later", "not now"].includes(f.priority)) {
      errors.push(`${f.name}: priority "${f.priority}" is not must, later or not now`);
    } else if (t && t.step !== "none") {
      errors.push(`${f.name}: parked but traced to step ${t.step}`);
    }
  }
  return errors;
}

const example = (text) => section(text, "## Worked example");

test("AC-1: all four copies are identical and keep the feature list, the demo, the trace and the floor checklist", () => {
  const [first, ...rest] = COPIES.map(read);
  for (const [n, text] of rest.entries()) assert.equal(text, first, `${COPIES[n + 1]} matches ${COPIES[0]}`);
  assert.deepEqual([...first.matchAll(/^#+ .+$/gm)].map((m) => m[0]), HEADINGS, "stable headings, in order");
  assert.ok(first.includes("| Feature | What it does, in plain words | Priority | Originator | Status |"), "feature list header kept");
  assert.ok(first.includes("| What happens offline or on a bad connection |  |  |"), "floor checklist kept");
  assert.ok(section(first, "## Trace to the demo").includes("| Feature | Demo step | Breaks without it |"), "trace table");
});

test("AC-1: capture, reopening and sharing: each must breaks a named demo step, sharing is parked with its origin", () => {
  const block = example(read(COPIES[0]));
  assert.ok(block.includes(`Pitch: "${PITCH}"`), "the worked example states its pitch");
  const got = parse(block);
  assert.deepEqual(got.demo.map((d) => d.n), [1, 2, 3], "three numbered demo steps");
  assert.deepEqual(got.features.map((f) => f.name), ["Capture", "Reopen", "Sharing"], "capture, reopening and sharing are listed");
  assert.deepEqual(checkTrace(got), [], "every must is traced and every parked feature keeps its origin");

  const musts = got.features.filter((f) => f.priority === "must").map((f) => f.name);
  assert.deepEqual(musts, ["Capture", "Reopen"], "capture and reopening are the required items");
  for (const name of musts) {
    const t = got.trace.find((r) => r.name === name);
    const step = got.demo.find((d) => d.n === Number(t.step));
    assert.ok(step, `${name} names a real demo step`);
    assert.match(t.breaks, new RegExp(`^Step ${step.n}: .{10,}`), `${name} explains what breaks at step ${step.n}`);
  }
  assert.match(got.trace.find((r) => r.name === "Reopen").breaks, /Buy milk/, "reopening is the step that reads the note back");

  const sharing = got.features.find((f) => f.name === "Sharing");
  assert.equal(sharing.priority, "later", "sharing is parked, not a must");
  assert.ok(sharing.originator.startsWith("person"), "sharing keeps who raised it");
  assert.ok(PITCH.includes(sharing.originator.match(/"(.+)"/)?.[1] ?? "\u0000"), "sharing keeps the owner's words it came from");
  assert.equal(got.trace.find((r) => r.name === "Sharing").step, "none", "sharing breaks no demo step");
});

test("AC-1: the blank template, filled the way the example shows, passes the same trace check", () => {
  const text = read(COPIES[0]);
  const ex = parse(example(text));
  const head = text.split("\n## Worked example\n")[0];
  const filled = head
    .replace("|  |  | must / later / not now | person / AI / default | idea / planned / built |",
      ex.features.map((f) => `| ${f.name} | ${f.what} | ${f.priority} | ${f.originator} | ${f.status} |`).join("\n"))
    .replace(/^1\. $/m, ex.demo.map((d) => `${d.n}. ${d.text}`).join("\n"))
    .replace("|  | 1 | Step 1:  |", ex.trace.map((t) => `| ${t.name} | ${t.step} | ${t.breaks} |`).join("\n"));
  assert.notEqual(filled, head, "the blank rows were found and filled");
  assert.deepEqual(checkTrace(parse(filled)), [], "a filled template traces every must");
  assert.ok(checkTrace(parse(head)).includes("no demo steps"), "the blank template is not yet a traced plan");
});

test("AC-1 catches: a must-have added without tracing its impact, or sharing parked without its origin", () => {
  const block = example(read(COPIES[0]));
  const cuts = [
    ["a new must with no trace row", block.replace("| Sharing | Send", "| Search | Find a note by a word | must | AI | idea |\n| Sharing | Send"), /Search: must with no trace/],
    ["a must traced to a step the demo lacks", block.replace("| Reopen | 3 |", "| Reopen | 4 |"), /Reopen: traced to step "4"/],
    ["a must that doesn't say what breaks", block.replace("| Capture | 1 | Step 1: nothing is saved, so steps 2 and 3 have no note to find |", "| Capture | 1 | needed |"), /Capture: doesn't say/],
    ["sharing made a must with no step", block.replace("| later | person: \"Sharing can wait.\" |", "| must | person: \"Sharing can wait.\" |"), /Sharing: traced to step "none"/],
    ["sharing parked with its origin dropped", block.replace("| later | person: \"Sharing can wait.\" |", "| later |  |"), /Sharing: no originator/],
  ];
  for (const [name, cut, error] of cuts) {
    assert.notEqual(cut, block, `${name}: the edit applied`);
    assert.ok(checkTrace(parse(cut)).some((e) => error.test(e)), `${name} is caught`);
  }
});
