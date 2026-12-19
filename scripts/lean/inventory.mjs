#!/usr/bin/env node
// #2571 (for #2481 and #2482): builds the inventory that classification-coverage.mjs checks, from a checkout's real
// files: every skill folder with a SKILL.md, every AGENTS.md `## ` section and every numbered standing rule. A skill in
// both mirrors (.agents/skills, the master, and .claude/skills, its copy) counts once. It decides nothing: #2481 keeps
// the classification. Read-only: no network, no git, no logs; output holds kinds, names and counts only, never file text.
// Usage:  node scripts/lean/inventory.mjs [--root <checkout>] [--out <file>]
//   node scripts/lean/inventory.mjs --out /tmp/inv.json
//   node scripts/lean/classification-coverage.mjs /tmp/inv.json <classification.json>
// Output: { "items": [ { "kind": "skill" | "section" | "rule", "name": "<name>" } ], "counts": { ... } }
// Exit 0: an inventory. Exit 2: bad arguments, or the checkout has no AGENTS.md.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, identity } from "./classification-coverage.mjs";
import { CORE, sections } from "./section-bytes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "Usage: node scripts/lean/inventory.mjs [--root <checkout>] [--out <file>]";
/** The two skill mirrors: the master copy, then the copy sync-skills.mjs keeps for Claude Code. */
export const MIRRORS = [".agents/skills", ".claude/skills"];
/** The AGENTS.md section whose numbered items are the standing rules. */
export const RULES_SECTION = "Standing rules";

/** Skill names under `root`'s mirrors: folders holding a SKILL.md, each name once, sorted. */
export function skillItems(root) {
  const names = new Set();
  for (const mirror of MIRRORS) {
    const dir = join(root, mirror);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (statSync(join(dir, name)).isDirectory() && existsSync(join(dir, name, "SKILL.md"))) names.add(name);
    }
  }
  return [...names].sort().map((name) => ({ kind: "skill", name }));
}

/** Each `## ` heading of `text` outside a code fence, in file order, each name once. */
export function sectionItems(text) {
  const names = sections(text).filter((r) => r.part === "section").map((r) => r.label.replace(/^## +/, ""));
  return [...new Set(names)].map((name) => ({ kind: "section", name }));
}

/** The numbers of the top-level numbered items in the standing rules section, in file order, each once. */
export function ruleItems(text) {
  const numbers = [];
  let inRules = false;
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = /^## +(.+?)\s*$/.exec(line);
    if (heading) inRules = heading[1] === RULES_SECTION;
    const item = inRules && /^(\d+)\. /.exec(line);
    if (item && !numbers.includes(item[1])) numbers.push(item[1]);
  }
  return numbers.map((name) => ({ kind: "rule", name }));
}

/** The inventory of the checkout at `root`. Throws InputError when it has no AGENTS.md. */
export function inventory(root) {
  const core = join(root, CORE);
  if (!existsSync(core)) throw new InputError(`no ${CORE} in the checkout`);
  const text = readFileSync(core, "utf8").replace(/\r\n/g, "\n");
  const items = [...skillItems(root), ...sectionItems(text), ...ruleItems(text)];
  items.forEach((item, i) => identity(item, `items[${i}]`)); // the shape classification-coverage.mjs accepts
  const count = (kind) => items.filter((i) => i.kind === kind).length;
  return { items, counts: { skill: count("skill"), section: count("section"), rule: count("rule"), total: items.length } };
}

function main(argv) {
  let root = REPO;
  let out = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) root = resolve(argv[++i]);
    else if (argv[i] === "--out" && argv[i + 1]) out = argv[++i];
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  try {
    const json = `${JSON.stringify(inventory(root), null, 2)}\n`;
    if (out) writeFileSync(out, json);
    else process.stdout.write(json);
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    process.stderr.write(`inventory: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
