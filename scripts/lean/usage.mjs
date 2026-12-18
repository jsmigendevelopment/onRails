// #2479: counts how the kit is really used, from local session transcripts and loop logs, so cuts and enforcement come
// from real usage. Usage: node scripts/lean/usage.mjs [--out <file> | --stdout] [--skills <dir>] <log paths...>
// The logs are read where they lie and never copied or committed. The report holds only skill names, rule names and
// counts: a skill name counts only if it is a folder under the skills dir, so no text from a log can reach the output.
// Reads Claude Code transcripts (JSONL tool_use), Codex rollouts and `codex exec --json` events, and plain loop logs
// whose command lines start with "$ " or "+ ". Plain Node 22, no dependencies.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/usage.mjs [--out <file> | --stdout] [--skills <dir>] <log paths...>";
export const START = "<!-- usage:start -->";
export const END = "<!-- usage:end -->";
/** The rules with a signal in the logs, in report order. */
export const RULES = ["pr-body-cites-decision", "review-verdict-present", "issue-read-via-trust", "background-via-registry"];
const OTHER = "(other)";
const SHELL_TOOLS = new Set(["Bash", "shell", "shell_command", "exec_command", "local_shell", "command_execution"]);
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(?:SKILL\.md|references\/)/g;
const COMMAND_TAG = /<command-name>\/?(?:[A-Za-z0-9_-]+:)?([A-Za-z0-9_-]+)<\/command-name>/g;
const CITES_DECISION = /\bdecision \d+(?:-\d+)?\b|docs\/decisions\//i;
const VERDICT = /review: (?:approve|request changes) @ [0-9a-f]{40}\b/;
const BODY_FILE = /body=@|--body-file\b|--input\b/;

/** The skill names the kit ships: each folder under `dir`. */
export function skillNames(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).sort() : [];
}

/** Every tool call in one log line, as { tool, command, file, skill, background, text }. */
export function callsInLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return [];
  let obj;
  try { obj = JSON.parse(trimmed); } catch { obj = undefined; }
  if (obj === undefined || obj === null || typeof obj !== "object") {
    const m = /^[$+] (.+)$/.exec(trimmed);
    return m ? [{ tool: "shell", command: m[1] }] : [];
  }
  const calls = [];
  const content = obj.message?.content;
  if (obj.type === "user" && typeof content === "string") calls.push({ tool: "user", text: content });
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part?.type === "tool_use") calls.push(claudeCall(part.name, part.input ?? {}));
      if (obj.type === "user" && part?.type === "text") calls.push({ tool: "user", text: String(part.text ?? "") });
    }
  }
  const p = obj.payload;
  if (p?.type === "function_call") calls.push({ tool: p.name, command: codexCommand(p.arguments) });
  if (p?.type === "local_shell_call") calls.push({ tool: "local_shell", command: joinCommand(p.action?.command) });
  if (obj.type === "item.completed" && obj.item?.type === "command_execution") {
    calls.push({ tool: "command_execution", command: joinCommand(obj.item.command) });
  }
  return calls;
}

function claudeCall(name, input) {
  if (name === "Skill") return { tool: name, skill: String(input.skill ?? "").replace(/^[A-Za-z0-9_-]+:/, "") };
  if (name === "Read") return { tool: name, file: String(input.file_path ?? "") };
  return { tool: name, command: String(input.command ?? ""), background: input.run_in_background === true };
}

function codexCommand(args) {
  let a = args;
  if (typeof a === "string") { try { a = JSON.parse(a); } catch { return a; } }
  return joinCommand(a?.command ?? a?.cmd);
}

function joinCommand(c) {
  if (Array.isArray(c)) return c.length >= 3 && /sh$/.test(String(c[0])) && /^-l?c$/.test(String(c[1])) ? String(c.at(-1)) : c.join(" ");
  return typeof c === "string" ? c : "";
}

/** Empty counts: every skill and rule at zero, so a skill nobody used still shows. */
export function emptyCounts(names) {
  const skills = Object.fromEntries([...names, OTHER].map((n) => [n, { invocations: 0, loads: 0 }]));
  const rules = Object.fromEntries(RULES.map((r) => [r, { held: 0, broke: 0, unknown: 0 }]));
  return { files: 0, lines: 0, skills, rules };
}

const skillKey = (counts, name) => (Object.hasOwn(counts.skills, name) && name !== OTHER ? name : OTHER);

/** Adds one call to `counts`. */
export function countCall(counts, call) {
  if (call.skill !== undefined) counts.skills[skillKey(counts, call.skill)].invocations += 1;
  if (call.text) for (const m of call.text.matchAll(COMMAND_TAG)) counts.skills[skillKey(counts, m[1])].invocations += 1;
  for (const where of [call.file, call.command]) {
    if (where) for (const m of where.matchAll(SKILL_FILE)) counts.skills[skillKey(counts, m[1])].loads += 1;
  }
  if (call.command !== undefined && (SHELL_TOOLS.has(call.tool) || call.background)) countRules(counts.rules, call);
}

const isPost = (c) => /(?:-X|--method)[\s=]*(?:POST|PATCH)\b/.test(c) || /\s-[fF]\s|\s--(?:raw-)?field[\s=]|\s--input[\s=]/.test(c);
const verdictOf = (c, ok) => (ok.test(c) ? "held" : BODY_FILE.test(c) ? "unknown" : "broke");

function countRules(rules, { command: c, background }) {
  const ghApi = /\bgh api\b/.test(c);
  if (/\bgh pr create\b/.test(c) || (ghApi && /repos\/[^\s/]+\/[^\s/]+\/pulls(?:[\s'"?]|$)/.test(c) && isPost(c))) {
    rules["pr-body-cites-decision"][verdictOf(c, CITES_DECISION)] += 1;
  }
  const comment = /\bgh (?:pr|issue) (?:comment|review)\b/.test(c) || (ghApi && /\/(?:issues|pulls)\/\d+\/(?:comments|reviews)\b/.test(c) && isPost(c));
  if (comment && /\breview\b/i.test(c)) rules["review-verdict-present"][verdictOf(c, VERDICT)] += 1;
  if (/\btrust\.mjs\b[^|;&]*--issue\b/.test(c)) rules["issue-read-via-trust"].held += 1;
  else if (/\bgh issue view\b/.test(c) || (ghApi && /repos\/[^\s/]+\/[^\s/]+\/issues\/\d+(?:\/comments)?(?:[\s'"?]|$)/.test(c) && !isPost(c))) {
    rules["issue-read-via-trust"].broke += 1;
  }
  if (/\bprocs\.mjs start\b/.test(c)) rules["background-via-registry"].held += 1;
  else if (background || /(?:^|[^&])&\s*$/.test(c) || /\bnohup\b/.test(c)) rules["background-via-registry"].broke += 1;
}

/** Counts every log file under `paths` (a folder is read whole, recursively). */
export function countLogs(paths, names) {
  const counts = emptyCounts(names);
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    counts.files += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      counts.lines += 1;
      for (const call of callsInLine(line)) countCall(counts, call);
    }
  }
  return counts;
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** The report section: names and counts only. */
export function renderSection(counts, day) {
  const rows = Object.entries(counts.skills).map(([n, c]) => `| ${n} | ${c.invocations} | ${c.loads} |`);
  const rules = Object.entries(counts.rules).map(([n, c]) => `| ${n} | ${c.held} | ${c.broke} | ${c.unknown} |`);
  return [
    START,
    `Generated ${day} by \`node scripts/lean/usage.mjs\` from ${counts.files} log files (${counts.lines} lines).`,
    "",
    "### Skills",
    "",
    "| Skill | Invocations | File loads |",
    "|---|---|---|",
    ...rows,
    "",
    "### Rules",
    "",
    "Held: the step followed the rule. Broke: it didn't. Unknown: the text the rule checks was in a file the log doesn't hold.",
    "",
    "| Rule | Held | Broke | Unknown |",
    "|---|---|---|---|",
    ...rules,
    END,
  ].join("\n");
}

/** `doc` with its usage section replaced by `section`, or the section added at the end. */
export function withSection(doc, section) {
  const a = doc.indexOf(START);
  const b = doc.indexOf(END);
  if (a !== -1 && b > a) return doc.slice(0, a) + section + doc.slice(b + END.length);
  const base = doc.trim() ? doc.replace(/\s*$/, "\n\n") : "# Lean core\n\n";
  return `${base}## Usage from real logs\n\n${section}\n`;
}

function main(argv) {
  let out = join(REPO, "docs/lean-core.md");
  let stdout = false;
  let skillsDir = join(REPO, ".agents/skills");
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--stdout") stdout = true;
    else if (argv[i] === "--out" && argv[i + 1]) out = argv[++i];
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (!paths.length) throw new Error(USAGE);
  const section = renderSection(countLogs(paths, skillNames(skillsDir)), new Date().toISOString().slice(0, 10));
  if (stdout) return process.stdout.write(`${section}\n`);
  writeFileSync(out, withSection(existsSync(out) ? readFileSync(out, "utf8") : "", section));
  process.stdout.write("usage: report written\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
