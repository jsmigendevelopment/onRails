// Checks implementation/: every reviewed dossier with a pick has a row in some implementation/<app>.md.
// A reviewed dossier is indexed current or stale. A pick is a **Pick:** line under ## Recommendation.
// No dependencies; Node 22+. Used by check-library.mjs.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseIndex } from "./check-research.mjs";

export const APP_COLUMNS = ["rank", "topic", "recommendation", "owner time saved (h/month)", "status", "issue"];
export const ROW_STATUSES = ["todo", "filed", "done", "decided"];
const REVIEWED = ["current", "stale"];

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const readText = (path, where, errors) => {
  try { return readFileSync(path, "utf8"); } catch (err) { errors.push(`${where}: can't be read (${err.code ?? err.message})`); return null; }
};

// The text under "## Recommendation", up to the next "## " heading.
function hasPick(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Recommendation\s*$/i.test(l));
  if (start < 0) return false;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) return false;
    if (/\*\*Pick:\*\*/.test(line)) return true;
  }
  return false;
}

// One implementation/<app>.md: "# <app>", "Repo: <owner>/<name>", then the ranked table. Returns the topics it links.
function checkApp(text, where, researchName, dossiers, errors) {
  const lines = text.split(/\r?\n/);
  if (!/^# \S/.test(lines.find((l) => l.trim()) ?? "")) errors.push(`${where}: must start with "# <app>"`);
  if (!lines.some((l) => /^Repo: [\w.-]+\/[\w.-]+\s*$/.test(l))) errors.push(`${where}: needs a line "Repo: <owner>/<name>"`);
  const start = lines.findIndex((l) => l.trim().startsWith("|"));
  const header = start < 0 ? [] : cells(lines[start]).map((c) => c.toLowerCase());
  if (header.join("|") !== APP_COLUMNS.join("|")) { errors.push(`${where}: needs a table with the columns ${APP_COLUMNS.join(" | ")}`); return []; }
  const linked = [];
  for (let i = start + 2; i < lines.length && lines[i].trim().startsWith("|"); i++) {
    const at = `${where}:${i + 1}`;
    const [, topic = "", , , status = ""] = cells(lines[i]);
    const slug = topic.match(new RegExp(`\\]\\(\\.\\./${researchName}/([a-z0-9][a-z0-9-]*)\\.md\\)`))?.[1];
    if (!slug) errors.push(`${at}: Topic must link ../${researchName}/<slug>.md`);
    else if (!dossiers.has(slug)) errors.push(`${at}: ${researchName}/${slug}.md not found`);
    else linked.push(slug);
    if (!ROW_STATUSES.includes(status)) errors.push(`${at}: Status must be one of ${ROW_STATUSES.join(", ")}`);
  }
  return linked;
}

/** Checks root/implementation against root/<researchName>. Returns { errors }; each is "where: message". */
export function checkImplementation(root, researchName) {
  const errors = [];
  const research = join(root, researchName);
  const indexText = readText(join(research, "README.md"), `${researchName}/README.md`, errors);
  const index = indexText === null ? null : parseIndex(indexText);
  if (indexText !== null && !index) errors.push(`${researchName}/README.md: no index table`);
  const dir = join(root, "implementation");
  let names = [];
  try { names = readdirSync(dir); } catch (err) { if (err.code !== "ENOENT") errors.push(`implementation: can't be read (${err.code ?? err.message})`); } // no folder: a library from before #2270 passes
  if (names.length && !names.includes("README.md")) errors.push("implementation/README.md: missing, it holds the family top 10");
  const dossiers = new Set(index ? index.rows.map((r) => r.dossier.match(/\]\(([^)#/]+)\.md\)/)?.[1]).filter(Boolean) : []);
  const linked = new Set();
  for (const name of names) {
    const where = `implementation/${name}`;
    if (!name.endsWith(".md") || !statSync(join(dir, name)).isFile()) { errors.push(`${where}: only .md files belong in implementation/`); continue; }
    const text = readText(join(dir, name), where, errors);
    if (text === null || name === "README.md") continue;
    for (const slug of checkApp(text, where, researchName, dossiers, errors)) linked.add(slug);
  }
  if (!index) return { errors };
  for (const row of index.rows) {
    const slug = row.dossier.match(/\]\(([^)#/]+)\.md\)/)?.[1];
    if (!slug || !REVIEWED.includes(row.status.split(/\s/)[0].toLowerCase()) || linked.has(slug)) continue;
    const file = join(research, `${slug}.md`);
    if (!existsSync(file)) continue; // check-research names the missing file
    const text = readText(file, `${researchName}/${slug}.md`, errors);
    if (text !== null && hasPick(text)) errors.push(`${researchName}/${slug}.md: has a recommendation and no row in implementation/<app>.md`);
  }
  return { errors };
}
