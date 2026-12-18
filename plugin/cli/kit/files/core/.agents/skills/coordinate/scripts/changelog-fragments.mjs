// Changelog fragments (#1431): each pull request adds `changelog.d/<issue>.<type>.md` instead of editing CHANGELOG.md,
// and the release bump (cli/scripts/versions.mjs) folds them into the new version section. Two pull requests never
// share a file, so catching a branch up with main can't conflict or drift. A repo opts in by committing
// `changelog.d/README.md`; without it, pr-rules.mjs checks nothing here.
// A fragment's name and text are data from a pull request: the name must parse whole, the file must be a plain file,
// and the text must be Markdown list items only, so it can't add a heading, a link reference or a control character.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const FRAGMENT_DIR = "changelog.d";
export const FRAGMENT_README = `${FRAGMENT_DIR}/README.md`;
export const NO_CHANGELOG = "no-changelog";
// Keep a Changelog's sub-headings, in the order the new section lists them. A breaking change comes first, under the
// heading `update`'s hasBreaking reads (#1619).
export const HEADINGS = {
  breaking: "Breaking", added: "Added", changed: "Changed", fixed: "Fixed", removed: "Removed", deprecated: "Deprecated", security: "Security",
};
const NAME = /^([1-9]\d{0,6})\.([a-z]+)\.md$/;
const ITEM = /^- \S/;
const MORE = /^ {2,}\S/;
// Any control character but the newline: a tab, a carriage return or an escape never belongs in the changelog.
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const ISSUE_AT_END = /\(#(\d+)\)\.?$/;
// A link reference definition, also behind list, number or quote markers: CommonMark applies one inside a list item
// or a quote to the whole document, and the first wins, so a fragment's could repoint the changelog's own links.
const LINK_DEFINITION = /^ *(?:(?:[-+*]|\d{1,9}[.)]|>) *)*\[[^\]]+\]:/;

/** `{ issue, type }` for a fragment's file name, or a reason it doesn't parse. */
export function parseName(name) {
  const m = NAME.exec(name);
  if (!m) return { why: "the name isn't <issue>.<type>.md" };
  if (!HEADINGS[m[2]]) return { why: `unknown type "${m[2]}" (use ${Object.keys(HEADINGS).join(", ")})` };
  return { issue: Number(m[1]), type: m[2] };
}

/** The fragment's list items, each one string (an item and its indented lines), or a reason the text isn't only
 * list items. */
export function parseItems(text) {
  if (CONTROL.test(text)) return { why: "it holds a control character" };
  const lines = text.replace(/\n$/, "").split("\n");
  const items = [];
  for (const line of lines) {
    if (LINK_DEFINITION.test(line)) return { why: `"${line.slice(0, 40)}" is a link reference definition` };
    if (ITEM.test(line)) items.push(line.trimEnd());
    else if (items.length && MORE.test(line)) items[items.length - 1] += `\n${line.trimEnd()}`;
    else return { why: line.trim() ? `"${line.slice(0, 40)}" isn't a list item ("- ...")` : "it has a blank line or no text" };
  }
  // #1618: README.md and the bump's sort both need the issue number at the end of each item.
  const bare = items.find((item) => !ISSUE_AT_END.test(item));
  if (bare) return { why: `"${bare.split("\n").at(-1).slice(0, 40)}" doesn't end with (#<issue>)` };
  return { items };
}

/** One fragment checked whole: `{ issue, type, items }`, or `{ why }` naming the file. */
export function checkFragment(name, text) {
  const parsed = parseName(name);
  const body = parsed.why ? parsed : parseItems(text);
  if (body.why) return { why: `${FRAGMENT_DIR}/${name}: ${body.why}` };
  return { ...parsed, items: body.items };
}

/** Every file in `root`'s changelog.d/ but the README, as `{ name, text }`. A missing folder is none. A folder, link
 * or other non-file is a problem, never followed. */
export function readFragments(root) {
  const dir = join(root, FRAGMENT_DIR);
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return { fragments: [], problems: [] };
    throw error;
  }
  const fragments = [];
  const problems = [];
  for (const name of names.sort()) {
    if (name === "README.md") continue;
    if (!lstatSync(join(dir, name)).isFile()) problems.push(`${FRAGMENT_DIR}/${name}: not a plain file`);
    else fragments.push({ name, text: readFileSync(join(dir, name), "utf8") });
  }
  return { fragments, problems };
}

/** The items under [Unreleased], by type, so the switch-over keeps lines written before fragments. */
function unreleasedItems(lines) {
  const byType = {};
  let type = null;
  for (const line of lines) {
    const heading = /^### (.+)$/.exec(line);
    if (heading) {
      type = Object.keys(HEADINGS).find((key) => HEADINGS[key] === heading[1].trim());
      if (!type) throw new Error(`CHANGELOG.md: [Unreleased] has "### ${heading[1]}", which the bump can't sort`);
    } else if (ITEM.test(line)) {
      if (!type) throw new Error(`CHANGELOG.md: "${line.slice(0, 40)}" under [Unreleased] has no ### heading`);
      (byType[type] ??= []).push({ issue: Number(ISSUE_AT_END.exec(line)?.[1] ?? Infinity), text: line });
    } else if (type && MORE.test(line) && byType[type]?.length) {
      byType[type].at(-1).text += `\n${line}`;
    } else if (line.trim()) {
      throw new Error(`CHANGELOG.md: "${line.slice(0, 40)}" under [Unreleased] isn't a list item`);
    }
  }
  return byType;
}

/** CHANGELOG.md's text with a new `## [<to>] - <date>` section holding the [Unreleased] lines and every fragment,
 * by sub-heading and issue number. Throws, naming every bad fragment, before anything is built. */
export function foldFragments(changelog, fragments, { to, date }) {
  const checked = fragments.map(({ name, text }) => checkFragment(name, text));
  const bad = checked.filter((f) => f.why).map((f) => f.why);
  if (bad.length) throw new Error(`The bump refuses these fragments and changed nothing:\n  ${bad.join("\n  ")}`);
  const start = changelog.indexOf("## [Unreleased]\n");
  if (start === -1) throw new Error("CHANGELOG.md has no ## [Unreleased] heading");
  if (changelog.includes(`## [${to}]`)) throw new Error(`CHANGELOG.md already has ## [${to}]`);
  const after = start + "## [Unreleased]\n".length;
  const rest = changelog.slice(after);
  const end = rest.search(/^(?:## |\[[^\]]+\]: )/m);
  const body = end === -1 ? rest : rest.slice(0, end);
  const byType = unreleasedItems(body.split("\n"));
  for (const f of checked) for (const text of f.items) (byType[f.type] ??= []).push({ issue: f.issue, text });
  const groups = Object.keys(HEADINGS).filter((type) => byType[type]?.length).map((type) => {
    const items = byType[type].map((item, at) => ({ ...item, at })).sort((a, b) => a.issue - b.issue || a.at - b.at);
    return `\n### ${HEADINGS[type]}\n\n${items.map((item) => item.text).join("\n")}\n`;
  });
  const section = `## [Unreleased]\n\n## [${to}] - ${date}\n${groups.join("")}\n`;
  return changelog.slice(0, start) + section + (end === -1 ? "" : rest.slice(end));
}

const DOCS = /^docs\//;
const CHANGELOG = /^CHANGELOG\.md$/i;
const VERSION_LINE = /^[-+]\s*"version"\s*:/;
const NEW_VERSION = /^\+\s*"version"\s*:\s*"([^"]*)"/;
const UNRELEASED = /^## \[Unreleased\]\s*$/;
const RELEASED = /^## \[/;
const LINK = /^\[[^\]]+\]: /;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True when the pull request changes the `version` field of cli/package.json: the release bump (RELEASING.md). */
export function isReleaseBump(files) {
  const manifest = files.find((f) => f.filename === "cli/package.json");
  const lines = typeof manifest?.patch === "string" ? manifest.patch.split("\n") : [];
  return ["-", "+"].every((mark) => lines.some((line) => line[0] === mark && VERSION_LINE.test(line)));
}

/** The version a release bump moves cli/package.json to, or undefined. */
export const newVersion = (files) => files.find((f) => f.filename === "cli/package.json")?.patch?.split("\n")
  .map((line) => NEW_VERSION.exec(line)?.[1]).find((v) => v !== undefined);

/**
 * The first line of a release bump's CHANGELOG.md patch that changes more than versions.mjs does, or null (#1618). The
 * bump only adds the new version's section under [Unreleased], may move lines left there, and moves the compare links.
 * The old side's lines (context and removed) say where each hunk is: after `## [Unreleased]`, at a version heading or
 * in the link block. A change before any of them, or under a version heading, is a rewrite: it fails closed.
 */
export function bumpRewrite(patch, to) {
  if (typeof patch !== "string") return "(no patch to read)";
  let zone = null;
  let headings = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) {
      zone = null; // A new hunk starts somewhere the patch doesn't show.
      continue;
    }
    if (line.startsWith("\\")) continue; // "\ No newline at end of file"
    const [mark, text] = [line[0], line.slice(1)];
    if (mark !== "+") {
      if (UNRELEASED.test(text)) zone = mark === "-" ? null : "unreleased";
      else if (RELEASED.test(text)) zone = "released";
      else if (LINK.test(text)) zone = "links";
    }
    if (mark === " ") continue;
    const ok = mark !== "+" && mark !== "-" ? false
      : zone === "unreleased" ? mark === "-" || (!LINK_DEFINITION.test(text) && (!RELEASED.test(text) || (newHeading(text, to) && ++headings === 1)))
      : zone === "links" ? text.startsWith("[Unreleased]: ") || (mark === "+" && to !== undefined && text.startsWith(`[${to}]: `))
      : false;
    if (!ok) return line;
  }
  return null;
}

/** True for `## [<to>] - <yyyy-mm-dd>`, the heading versions.mjs adds. */
const newHeading = (text, to) => to !== undefined && text.startsWith(`## [${to}] - `) && DATE.test(text.slice(`## [${to}] - `.length));

/** The text a fragment's complete patch adds, or null when the patch isn't one hunk of added lines. */
function addedText(patch) {
  const lines = typeof patch === "string" ? patch.split("\n") : [];
  if (!/^@@ -0,0 \+1(?:,\d+)? @@/.test(lines[0] ?? "")) return null;
  const body = lines.slice(1).filter((line) => line !== "\\ No newline at end of file");
  return body.every((line) => line[0] === "+") ? `${body.map((line) => line.slice(1)).join("\n")}\n` : null;
}

/** The changelog rules for a repo that opted in (#1431), as messages. Every fragment the pull request adds or changes
 * must parse whole. Once its merge base has the README (`switched`), only the release bump edits CHANGELOG.md, and a
 * pull request needs a fragment unless it is the bump, has the `no-changelog` label or changes only files under docs/.
 * A pull request opened before the switch keeps its CHANGELOG.md line (the issue's switch-over). */
export function changelogProblems(files, labels, { switched = true } = {}) {
  const release = isReleaseBump(files);
  const bump = release || !switched;
  const problems = [];
  const paths = (f) => [f.filename, f.previous_filename].filter(Boolean);
  const changelogs = files.filter((f) => paths(f).some((p) => CHANGELOG.test(p)));
  if (!bump && changelogs.length) {
    problems.push(`CHANGELOG.md: only the release bump edits it. Add your line as a fragment, ${FRAGMENT_DIR}/<issue>.<type>.md (${FRAGMENT_README} has the format).`);
  }
  // #1618: the bump writes only the new section and the compare links, so a released section can't change with it.
  for (const f of release ? changelogs : []) {
    const rewrite = f.filename === "CHANGELOG.md" && f.status === "modified" ? bumpRewrite(f.patch, newVersion(files)) : `(${f.status} ${f.filename})`;
    if (rewrite !== null) {
      problems.push(`CHANGELOG.md: the release bump only adds the new version's section under [Unreleased] and moves the compare links, so it can't change "${rewrite.slice(0, 60)}". A released section stays as it was.`);
    }
  }
  // #1618: the README turns these rules on for the whole repo, so only the bump may touch its presence, and it keeps it.
  if (!release && files.some((f) => (f.status === "removed" && f.filename === FRAGMENT_README) || (f.status === "renamed" && f.previous_filename === FRAGMENT_README))) {
    problems.push(`${FRAGMENT_README}: it turns the changelog rules on for the whole repo, so a pull request can't remove or rename it.`);
  }
  let fragments = 0;
  for (const file of files) {
    if (file.status === "removed" || !paths(file).some((p) => p.startsWith(`${FRAGMENT_DIR}/`))) continue;
    if (file.filename === FRAGMENT_README) continue;
    const name = file.filename.slice(FRAGMENT_DIR.length + 1);
    const text = file.filename.startsWith(`${FRAGMENT_DIR}/`) && !name.includes("/") && file.status === "added" ? addedText(file.patch) : null;
    const result = text === null ? { why: `${file.filename}: a fragment must be a new file in ${FRAGMENT_DIR}/, added whole` } : checkFragment(name, text);
    if (result.why) problems.push(`${result.why}. ${FRAGMENT_README} has the format.`);
    else fragments++;
  }
  const docsOnly = files.every((f) => paths(f).every((p) => DOCS.test(p)));
  if (!bump && !fragments && !labels.includes(NO_CHANGELOG) && !docsOnly) {
    problems.push(`No changelog fragment: add ${FRAGMENT_DIR}/<issue>.<type>.md (type ${Object.keys(HEADINGS).join(", ")}), or label the pull request \`${NO_CHANGELOG}\`.`);
  }
  return problems;
}
