#!/usr/bin/env node
// #2618 (for #2481, #2482): the exact bytes each skill's listing line costs one target before the first user turn,
// name and punctuation included (`- name: description` and its LF). It reuses context-size.mjs's skillListing, so the
// per-skill bytes add up to that script's "skills" part. A skill's file body is left to skill-cost.mjs.
// Read-only: local files only, no network, no git, no writes. Output holds skill names and byte counts only.
//   node scripts/lean/listing-cost.mjs [--json] [--target claude-code|codex] [--root <repo>]
// Exit 0: report printed. Exit 2: bad arguments.
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BYTES_PER_TOKEN, TARGETS, skillListing } from "./context-size.mjs";

const USAGE = `usage: listing-cost.mjs [--json] [--target ${Object.keys(TARGETS).join("|")}] [--root <repo>]`;
export const LABEL = "Listing bytes per skill: the `- name: description` line and its LF. Not the skill's file body.";

/** One target's skills, largest listing first (then by name), with tokens and totals. */
export function listingCost(root, target) {
  const dir = TARGETS[target].skills;
  const listing = skillListing(join(root, dir));
  const rows = listing.skills
    .map((s) => ({ ...s, tokens: Math.ceil(s.bytes / BYTES_PER_TOKEN) }))
    .sort((a, b) => b.bytes - a.bytes || a.skill.localeCompare(b.skill));
  return { target, skills: dir, rows, totals: { skills: listing.count, bytes: listing.bytes, tokens: Math.ceil(listing.bytes / BYTES_PER_TOKEN) } };
}

/** Plain-text report: names and counts only. */
export function format(report) {
  const t = report.totals;
  return [
    LABEL,
    `Target ${report.target}, ${report.skills}. Tokens ≈ bytes / ${BYTES_PER_TOKEN}.`,
    "",
    "| Rank | Skill | Bytes | ≈ Tokens |",
    "|---|---|---|---|",
    ...report.rows.map((r, i) => `| ${i + 1} | ${r.skill} | ${r.bytes} | ${r.tokens} |`),
    "",
    `Total: ${t.skills} skills, ${t.bytes} bytes, ≈ ${t.tokens} tokens.`,
  ].join("\n") + "\n";
}

function parse(argv) {
  const opts = { json: false, target: "codex", root: fileURLToPath(new URL("../..", import.meta.url)) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--target" && TARGETS[argv[i + 1]]) opts.target = argv[++i];
    else if (argv[i] === "--root" && argv[i + 1]) opts.root = argv[++i];
    else return null;
  }
  return opts;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const report = listingCost(opts.root, opts.target);
  process.stdout.write(opts.json ? `${JSON.stringify({ label: LABEL, ...report }, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
