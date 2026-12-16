// Usage: node known.mjs <project-dir>
// Prints the brief's KNOWN list: what the project already decided or wrote down, so a synthesis can report only what's new.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DOCS = ["vision", "mvp", "stack", "architecture", "design"];
// Control, format (this includes every direction mark) and line or paragraph separator characters.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Shows each hidden character as \u{hex}, so a decision's text can't steer the reader or the terminal. */
export function escapeHidden(text) {
  return text.replace(HIDDEN, (char) => `\\u{${char.codePointAt(0).toString(16).toUpperCase()}}`);
}

function readFile(path) {
  try {
    if (!lstatSync(path).isFile()) return null;
    return readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

function fileDecisions(docs) {
  let names = [];
  try {
    names = readdirSync(join(docs, "decisions"));
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
  return names.flatMap((name) => {
    const id = /^(\d+)-(\d+)\.md$/.exec(name);
    const text = id && readFile(join(docs, "decisions", name))?.match(/^- \*\*Decision:\*\* (.+)$/m)?.[1];
    return text ? [{ id: id[0].slice(0, -3), key: [Number(id[1]), Number(id[2])], text }] : [];
  }).sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1]);
}

function tableDecisions(docs) {
  const rows = (readFile(join(docs, "decisions.md")) ?? "").split("\n").flatMap((line) => {
    const cells = line.split(/(?<!\\)\|/).map((cell) => cell.trim());
    const text = cells[3];
    return /^\d+$/.test(cells[1] ?? "") && text ? [{ id: cells[1], key: [Number(cells[1])], text }] : [];
  });
  return rows.sort((a, b) => a.key[0] - b.key[0]);
}

function docHeadings(docs) {
  return DOCS.flatMap((name) => {
    const text = readFile(join(docs, `${name}.md`));
    if (text === null) return [];
    const heading = /^#{1,6} +(.+?)\s*$/m.exec(text)?.[1] ?? "(no heading)";
    return [`- docs/${name}.md: ${escapeHidden(heading)}`];
  });
}

/** Builds the KNOWN list for a project folder. */
export function knownList(project) {
  const docs = join(project, "docs");
  const lines = [
    ...[...fileDecisions(docs), ...tableDecisions(docs)].map((row) => `- decision ${row.id}: ${escapeHidden(row.text)}`),
    ...docHeadings(docs),
  ];
  return ["## KNOWN", ...(lines.length ? lines : ["- none yet"])].join("\n");
}

function main(args) {
  const [project, ...extra] = args;
  let isFolder = false;
  try {
    isFolder = Boolean(project) && lstatSync(project).isDirectory();
  } catch {
    isFolder = false;
  }
  if (extra.length || !isFolder) {
    process.stderr.write("Usage: node known.mjs <project-dir>. Give exactly one project folder that exists.\n");
    return 2;
  }
  process.stdout.write(`${knownList(project)}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
