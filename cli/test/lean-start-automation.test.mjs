// Tests for the AGENTS.md Needs you and Full automation sections (#2740, slice 3): both targets load AGENTS.md before
// the first turn, so the two routing paragraphs get shorter and keep their headings, rules and destinations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { measureTarget, TARGETS } from "../../scripts/lean/context-size.mjs";
import { put, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const AGENTS = readFileSync(`${ROOT}AGENTS.md`, "utf8");

// Both sections' text on aimain d595d40, the "without this edit" side of the pair.
const BEFORE = {
  "Needs you": "- **Pings and handoffs** use `ask`, `references/handoffs.md` and [details](.agents/skills/ask/references/agent-rules.md#setup-and-handoffs).",
  "Full automation": 'On Full, route choices to the PM or CTO. Record "AI pick, not reviewed" and batch an FYI. Park always-stop items and personal logins. Read [details](.agents/skills/automation/references/full.md).',
};

/** AGENTS.md's `## <name>` section body, trimmed, up to the next heading. */
const section = (text, name) => (text.split(`\n## ${name}\n`)[1]?.split("\n## ")[0] ?? "").trim();

/** A scratch kit both targets read: CLAUDE.md imports AGENTS.md, as the kit ships it. */
function kit(agents) {
  const root = tmp("onrails-start-automation-");
  put(root, "AGENTS.md", agents);
  put(root, "CLAUDE.md", "@AGENTS.md\n");
  return root;
}

const instructionBytes = (root, target) => measureTarget(root, target).parts.find((p) => p.part === "instructions").bytes;

test("AC-12182003-1: WHEN the same checkout is measured with and without this edit THEN AGENTS.md contributes fewer UTF-8 bytes to startup on each host", () => {
  let old = AGENTS;
  for (const [name, text] of Object.entries(BEFORE)) {
    const now = section(AGENTS, name);
    assert.ok(now && now !== text, `the ${name} section was edited`);
    old = old.replace(now, text);
  }
  const before = kit(old);
  const after = kit(AGENTS);
  const targets = Object.keys(TARGETS);
  assert.deepEqual(targets, ["claude-code", "codex"]);
  for (const target of targets) {
    const [was, is] = [instructionBytes(before, target), instructionBytes(after, target)];
    assert.ok(is > 0 && was > 0, `${target} reads AGENTS.md in both kits`);
    assert.ok(is < was, `${target}: ${is} B after is not under ${was} B before`);
  }
  // A saving on one host only would leave the other unchanged: both drop by the same amount.
  const saved = targets.map((t) => instructionBytes(before, t) - instructionBytes(after, t));
  assert.equal(new Set(saved).size, 1, `uneven savings ${saved}`);
});

test("AC-12182003-2: WHEN the revised AGENTS.md is read THEN it still includes PM and CTO roles, always-stop items, logins, the unreviewed pick record, FYI batching and the two reference destinations", () => {
  for (const text of [AGENTS, readFileSync(`${ROOT}plugin/cli/kit/files/core/AGENTS.md`, "utf8")]) {
    assert.match(text, /^## Needs you$/m);
    assert.match(text, /^## Full automation$/m);
    const full = section(text, "Full automation");
    assert.match(full, /route choices to the PM or CTO/, "PM and CTO roles");
    assert.match(full, /"AI pick, not reviewed"/, "the unreviewed pick record");
    assert.match(full, /batch an FYI/, "FYI batching");
    assert.match(full, /Park always-stop items and personal logins/, "always-stop items and logins");
    const needs = section(text, "Needs you");
    assert.match(needs, /Pings and handoffs/);
    assert.match(needs, /`ask`'s `references\/handoffs\.md`/, "the handoff format");
    const links = [...`${needs}\n${full}`.matchAll(/\]\(([^)#]+)(#[^)]+)?\)/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(links.map(([path]) => path), [".agents/skills/ask/references/agent-rules.md", ".agents/skills/automation/references/full.md"]);
    for (const [path, anchor] of links) {
      assert.ok(existsSync(`${ROOT}${path}`), `${path} exists`);
      if (anchor) assert.match(readFileSync(`${ROOT}${path}`, "utf8"), /^## Setup and handoffs$/m, `${path} has ${anchor}`);
    }
  }
  assert.ok(existsSync(`${ROOT}.agents/skills/ask/references/handoffs.md`), "the handoff format exists");
});
