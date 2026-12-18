#!/usr/bin/env node
// Measures what onRails puts in an agent's context before the first user turn (#2478), so the lean-core work (M1 in
// docs/lean-core.md) has a number, not a feeling. Per target: the instruction file (with its @imports), every skill's
// name and description, and the always-on SessionStart hook's output.
// The hook is measured by its stable part only, the docs/state.md excerpt it prints, so two runs on one commit match.
// Its branch, last-commit and update lines change with the clock and the network, and are left out.
// Tokens are approximate: bytes / 4, rounded up. Read-only: no network, no git, no writes.
// Usage:  node scripts/lean/context-size.mjs [--json] [--root <repo>]
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { description } from "../skill-descriptions.mjs";

/** The rough bytes per token used for the token estimate. */
export const BYTES_PER_TOKEN = 4;

/** What each agent target loads: its instruction file, its skills folder and the hook config that runs at start. */
export const TARGETS = {
  "claude-code": { instructions: "CLAUDE.md", skills: ".claude/skills", hooks: ".claude/settings.json" },
  codex: { instructions: "AGENTS.md", skills: ".agents/skills", hooks: ".codex/hooks.json" },
};

// The lines .claude/hooks/session-start.mjs prints around the state excerpt, and how many state lines it keeps.
const HOOK_SCRIPT = "session-start.mjs";
const HOOK_HEADER = "## Project state (from the session-start hook)";
const HOOK_FOOTER = "For the full report (what merged, what's waiting, who else is working), use the `back` skill.";
const STATE_LINES = 30;

const bytesOf = (text) => Buffer.byteLength(text, "utf8");
const tokensOf = (bytes) => Math.ceil(bytes / BYTES_PER_TOKEN);
const readOr = (file, fallback) => (existsSync(file) ? readFileSync(file, "utf8") : fallback);

/** An instruction file's text with each whole-line `@path` import replaced by that file, as Claude Code reads it. */
export function expand(root, file, seen = new Set()) {
  const path = join(root, file);
  if (seen.has(path) || !existsSync(path)) return { text: "", files: [] };
  seen.add(path);
  const files = [file];
  const text = readFileSync(path, "utf8").split("\n").map((line) => {
    const imported = /^@(\S+)\s*$/.exec(line);
    if (!imported) return line;
    const inner = expand(root, imported[1], seen);
    files.push(...inner.files);
    return inner.text;
  }).join("\n");
  return { text, files };
}

/** One skill's listing line, `- name: description`, the way an agent sees it before the first turn. */
function skillLine(file, fallbackName) {
  const text = readFileSync(file, "utf8");
  const name = /^name:[ \t]*(.+)$/m.exec(text)?.[1].trim() ?? fallbackName;
  const desc = description(text) ?? /^description:[ \t]*(.*)$/m.exec(text)?.[1].trim() ?? "";
  return { name, line: `- ${name}: ${desc}\n` };
}

/** Every skill under `dir`: the count, the bytes of their name-and-description lines, and each skill's line bytes (#2618). */
export function skillListing(dir) {
  if (!existsSync(dir)) return { count: 0, bytes: 0, skills: [] };
  const skills = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort()
    .map((folder) => {
      const { name, line } = skillLine(join(dir, folder, "SKILL.md"), folder);
      return { skill: name, bytes: bytesOf(line) };
    });
  return { count: skills.length, bytes: skills.reduce((sum, s) => sum + s.bytes, 0), skills };
}

/** The stable part of the SessionStart hook's output, or "" when the target's hook config doesn't run it. */
export function hookText(root, hooksFile) {
  if (!readOr(join(root, hooksFile), "").includes(HOOK_SCRIPT)) return "";
  const state = readOr(join(root, "docs/state.md"), null);
  if (state === null) return `${HOOK_HEADER}\n`;
  const excerpt = state.split("\n").slice(0, STATE_LINES).join("\n").trim();
  return [HOOK_HEADER, "", "### docs/state.md", excerpt, "", HOOK_FOOTER].join("\n") + "\n";
}

const part = (name, source, bytes) => ({ part: name, source, bytes, tokens: tokensOf(bytes) });

/** One target's parts and totals. */
export function measureTarget(root, target) {
  const spec = TARGETS[target];
  const instructions = expand(root, spec.instructions);
  const skills = skillListing(join(root, spec.skills));
  const parts = [
    part("instructions", instructions.files.join(" + ") || `${spec.instructions} (missing)`, bytesOf(instructions.text)),
    part("skills", `${skills.count} names and descriptions in ${spec.skills}`, skills.bytes),
    part("hook", `SessionStart ${HOOK_SCRIPT}, docs/state.md excerpt (${spec.hooks})`, bytesOf(hookText(root, spec.hooks))),
  ];
  const bytes = parts.reduce((sum, p) => sum + p.bytes, 0);
  return { target, parts, bytes, tokens: tokensOf(bytes) };
}

/** Every target, measured in `root`. */
export function measureAll(root) {
  return { bytesPerToken: BYTES_PER_TOKEN, targets: Object.keys(TARGETS).map((target) => measureTarget(root, target)) };
}

/** The plain-text report. */
export function format(report) {
  const row = (bytes, tokens, label) => `${String(bytes).padStart(8)}  ${`~${tokens}`.padStart(7)}  ${label}`;
  const lines = [`Loaded before the first user turn (bytes, ~tokens at ${report.bytesPerToken} bytes per token)`];
  for (const t of report.targets) {
    lines.push("", t.target);
    for (const p of t.parts) lines.push(row(p.bytes, p.tokens, `${p.part}: ${p.source}`));
    lines.push(row(t.bytes, t.tokens, "total"));
  }
  return lines.join("\n") + "\n";
}

function main(argv) {
  const at = argv.indexOf("--root");
  if (at !== -1 && !argv[at + 1]) {
    process.stderr.write("Usage: node scripts/lean/context-size.mjs [--json] [--root <repo>]\n");
    return 2;
  }
  const root = at === -1 ? fileURLToPath(new URL("../..", import.meta.url)) : argv[at + 1];
  const report = measureAll(root);
  process.stdout.write(argv.includes("--json") ? JSON.stringify(report, null, 2) + "\n" : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
