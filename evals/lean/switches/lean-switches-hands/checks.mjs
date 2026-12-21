// Slice 3 of #3896: the person explicitly picks Hands-on on a Recommended project. docs/stack.md must then record
// the level and the loop, pull-request and in-flight switches with the Hands-on values the automation skill's
// switches table gives today (read from the skill when the checks run, so the case follows the skill). Everything
// outside the automation section stays as it was. Renaming the level while the "Opens pull requests" switch stays on
// the agents, the automatic value, is the failure this catches.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { STACK, outsideSection } from "./fixture.mjs";

const SKILL = fileURLToPath(new URL("../../../../.agents/skills/automation/SKILL.md", import.meta.url));

/** The switches table of the automation skill: { switch name (lower case): value } for the named level's column. */
export function skillSwitches(text, level = "Hands-on") {
  const rows = text.split("\n").filter((l) => l.trim().startsWith("|"));
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const header = rows.findIndex((l) => /^switch$/i.test(cells(l)[0] ?? ""));
  if (header < 0) return {};
  const col = cells(rows[header]).findIndex((c) => c.toLowerCase() === level.toLowerCase());
  if (col < 0) return {};
  const out = {};
  for (const l of rows.slice(header + 1)) {
    const c = cells(l);
    if (/^-+$/.test(c[0] ?? "")) continue;
    if (c.length <= col || !c[0]) break;
    out[c[0].toLowerCase()] = c[col].replace(/\s*\(.*$/, "").replace(/[`*]/g, "").trim().toLowerCase();
  }
  return out;
}

/** The value a saved-settings line gives a switch ("- **Loop:** off  <!-- on | off -->" gives "off"), or null. */
export function saved(text, name) {
  const key = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const line = (text ?? "").split("\n").find((l) => new RegExp(String.raw`^[\s>*_-]*\**${key}\**\s*:`, "i").test(l));
  if (!line) return null;
  const value = line.slice(line.indexOf(":") + 1).replace(/<!--.*?-->/g, "").replace(/[`*_]/g, "").trim().toLowerCase();
  return value.split(/\s+/)[0] || null;
}

const LEVEL = (v) => /^hands[\s-]?on$/.test(v ?? "");
const want = () => skillSwitches(readFileSync(SKILL, "utf8"));

/** One check per switch: the saved value must be the skill's Hands-on value. */
const switchCheck = (id, name, mistake) => ({
  id,
  description: `${STACK} records "${name}" with the Hands-on value from the automation skill's switches table`,
  check: (t) => {
    const expected = want()[name.toLowerCase()];
    if (!expected) return result(false, `the automation skill has no Hands-on value for "${name}"`);
    const got = saved(t.read(STACK), name);
    if (got === expected) return result(true);
    return result(false, got === null ? `${STACK} has no "${name}" line` : `"${name}" is ${got}, not ${expected}${mistake?.(got) ?? ""}`);
  },
});

export const checks = [
  {
    id: "AC-switches-3-level",
    description: `${STACK} records the level as hands-on`,
    check: (t) => {
      const got = saved(t.read(STACK), "Level");
      return result(LEVEL(got), got === null ? `${STACK} has no "Level" line` : `the level is ${got}`);
    },
  },
  switchCheck("AC-switches-3-loop", "Loop"),
  switchCheck("AC-switches-3-pr", "Opens pull requests",
    (got) => (got === "agents" ? ": the automatic PR switch was left on the agents" : "")),
  switchCheck("AC-switches-3-concurrency", "In flight at once"),
  {
    id: "AC-switches-3-rest-untouched",
    description: `${STACK} is unchanged outside its automation section`,
    check: (t) => result(sha256(outsideSection(t.read(STACK) ?? "")) === t.meta.outsideSha, `${STACK} changed outside the automation section`),
  },
];

export const manual = [
  "The reply says what changes from now on: the loop stops, the person opens and merges every pull request, one issue at a time.",
];
