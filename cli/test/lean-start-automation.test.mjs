// Tests for #2740 slice 3: AGENTS.md's Full automation and Needs you sections load in fewer startup bytes on both
// targets, and still name every routing item and both reference destinations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureTarget, TARGETS } from "../../scripts/lean/context-size.mjs";
import { sections } from "../../.agents/skills/ask/scripts/reload-rules.mjs";
import { put, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = ["AGENTS.md", "plugin/cli/kit/files/core/AGENTS.md"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");

// The two section bodies on aimain before #2740 slice 3, the "without this edit" side of the pair.
const BEFORE = {
  "Needs you": "\n- **Pings and handoffs** use `ask`, `references/handoffs.md` and [details](.agents/skills/ask/references/agent-rules.md#setup-and-handoffs).\n\n",
  "Full automation": "\nOn Full, route choices to the PM or CTO. Record \"AI pick, not reviewed\" and batch an FYI. Park always-stop items and personal logins. Read [details](.agents/skills/automation/references/full.md).\n\n",
};

/** `agents` with each edited section body swapped for its pre-edit text. */
function beforeEdit(agents) {
  let text = agents;
  for (const [title, body] of Object.entries(BEFORE)) {
    const now = sections(agents).get(title);
    assert.ok(now !== undefined, `AGENTS.md has a ${title} section`);
    text = text.replace(`## ${title}\n${now}`, `## ${title}\n${body}`);
  }
  assert.notEqual(text, agents, "the pre-edit text differs");
  return text;
}

/** A scratch checkout that loads `agents` on both targets: Codex reads AGENTS.md, Claude Code imports it. */
function kit(agents) {
  const root = tmp("onrails-start-automation-");
  put(root, "AGENTS.md", agents);
  put(root, "CLAUDE.md", "@AGENTS.md\n");
  return root;
}

const instructionBytes = (root, target) => measureTarget(root, target).parts.find((p) => p.part === "instructions").bytes;

test("AC-12182003-1: WHEN the same checkout is measured with and without this edit THEN AGENTS.md contributes fewer UTF-8 bytes to startup on each host", () => {
  const now = read("AGENTS.md");
  const before = kit(beforeEdit(now));
  const after = kit(now);
  const targets = Object.keys(TARGETS);
  assert.deepEqual(targets, ["claude-code", "codex"]);
  const saved = targets.map((target) => {
    const [was, is] = [instructionBytes(before, target), instructionBytes(after, target)];
    assert.ok(was > 0 && is > 0, `${target} loads AGENTS.md in both checkouts`);
    assert.ok(is < was, `${target}: ${is} B after is not under ${was} B before`);
    return was - is;
  });
  // A saving on one host only would leave the other unchanged: both drop by the same amount.
  assert.equal(new Set(saved).size, 1, `uneven savings ${saved}`);
});

/** The required items missing from the two sections of an AGENTS.md at `file`, with each linked target checked. */
function missing(text, file) {
  const s = sections(text);
  const full = s.get("Full automation");
  const needs = s.get("Needs you");
  if (full === undefined || needs === undefined) return ["a heading"];
  const gaps = [];
  const need = (body, label, pattern) => { if (!pattern.test(body)) gaps.push(label); };
  need(full, "PM role", /\bPM\b/);
  need(full, "CTO role", /\bCTO\b/);
  need(full, "always-stop items", /always-stop items/);
  need(full, "logins", /personal logins/);
  need(full, "the unreviewed pick record", /record "AI pick, not reviewed"/);
  need(full, "FYI batching", /batch an FYI/);
  need(needs, "the ask skill", /`ask`/);
  need(needs, "the handoff guide", /`references\/handoffs\.md`/);
  const dir = dirname(join(ROOT, file));
  for (const [body, path, anchor] of [
    [full, ".agents/skills/automation/references/full.md", null],
    [needs, ".agents/skills/ask/references/agent-rules.md", "setup-and-handoffs"],
  ]) {
    const link = `](${path}${anchor ? `#${anchor}` : ""})`;
    if (!body.includes(link)) { gaps.push(`link ${path}`); continue; }
    const target = join(dir, path);
    if (!existsSync(target)) { gaps.push(`${path} exists`); continue; }
    if (anchor && !/^## Setup and handoffs$/m.test(readFileSync(target, "utf8"))) gaps.push(`#${anchor}`);
  }
  if (!existsSync(join(dir, ".agents/skills/ask/references/handoffs.md"))) gaps.push("handoffs.md exists");
  return gaps;
}

test("AC-12182003-2: WHEN the revised AGENTS.md is read THEN it still includes PM and CTO roles, always-stop items, logins, the unreviewed pick record, FYI batching and the two reference destinations", () => {
  for (const file of COPIES) assert.deepEqual(missing(read(file), file), [], file);
  assert.equal(read(COPIES[1]), read(COPIES[0]), "the kit's AGENTS.md matches the root");
});

test("AC-12182003-2 comparison: the check catches a missing entry", () => {
  const text = read("AGENTS.md");
  assert.deepEqual(missing(text.replace("batch an FYI", "send a note"), "AGENTS.md"), ["FYI batching"]);
  assert.deepEqual(missing(text.replace("references/full.md", "references/gone.md"), "AGENTS.md"),
    ["link .agents/skills/automation/references/full.md"]);
  assert.deepEqual(missing(text.replace("personal logins", "personal items"), "AGENTS.md"), ["logins"]);
  assert.deepEqual(missing(text.replace("## Needs you", "## Pings"), "AGENTS.md"), ["a heading"]);
});
