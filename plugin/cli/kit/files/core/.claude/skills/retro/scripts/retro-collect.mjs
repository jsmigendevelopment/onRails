#!/usr/bin/env node
// The pull request and issue lists for /retro (#3142), read page by page over REST until GitHub has no next page, so a
// busy window is never cut at a fixed row count. Pull requests: every one updated since the window began (a merge, a
// close or an opening in the window updates it). Issues: every one updated since then, and every open needs-human
// issue however old. Rows are kept once per repository and number. A page that is missing, not a JSON list, holds a row
// it can't read, or whose continuation it can't follow ends the run with exit 1, the source named and nothing printed,
// so no count is ever built on part of a list. The output keeps the author and node ID for edit-data.mjs.
//   node retro-collect.mjs --kind prs --since <window start> | node .agents/skills/ask/scripts/edit-data.mjs > <tmp>/prs.json
//   node retro-collect.mjs --kind issues --since <window start> | node .agents/skills/ask/scripts/edit-data.mjs > <tmp>/issues.json
// Flags: --kind prs|issues, --since as retro-gather.mjs takes it (default 7d), [--now <ISO time>] [--repo [host/]owner/name].
// Exit 1: a source is incomplete. Exit 2: a bad argument.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ghApi, targetRepo } from "../../ask/scripts/trust-live.mjs";
import { parseIso, parseTime } from "./retro-gather.mjs";

const USAGE = "usage: retro-collect.mjs --kind prs|issues [--since 4h|2d|1w|today|week|<ISO time>] [--now <ISO time>] [--repo [host/]owner/name]";
const PER_PAGE = 100;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isTime = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const timeOrNull = (v) => v === null || isTime(v);

/** A source that could not be read to its end. */
export class IncompleteSource extends Error {
  constructor(source, page, why) {
    super(`incomplete: ${source}, page ${page}: ${why}. Nothing was printed; no count can be complete without it.`);
    this.source = source;
  }
}

/** The next page's URL from a Link header, or null when there is none. Throws on a header it can't read. */
export function nextLink(header) {
  if (header == null || header.trim() === "") return null;
  let next = null;
  for (const part of header.split(",")) {
    const m = /^\s*<([^<>\s]+)>\s*;\s*rel="([a-z ]+)"\s*$/.exec(part);
    if (!m) throw new Error("a continuation link it can't read");
    if (m[2].split(" ").includes("next")) {
      if (next !== null) throw new Error("two next links");
      next = m[1];
    }
  }
  return next;
}

/** Status, headers and JSON body from `gh api --include` output; a JSON list unless `list` is false. Throws on anything else. */
export function parseResponse(text, { list = true } = {}) {
  if (typeof text !== "string") throw new Error("no response");
  const raw = text.replaceAll("\r", "");
  const end = raw.indexOf("\n\n");
  if (end < 0) throw new Error("no HTTP status");
  const [status, ...lines] = raw.slice(0, end).split("\n");
  const code = /^HTTP\/[\d.]+ (\d{3})\b/.exec(status)?.[1];
  if (!code) throw new Error("no HTTP status");
  if (code !== "200") throw new Error(`HTTP ${code}`);
  const headers = {};
  for (const line of lines) {
    const at = line.indexOf(":");
    if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  let body;
  try { body = JSON.parse(raw.slice(end + 2)); } catch { throw new Error("a body that is not JSON"); }
  if (list && !Array.isArray(body)) throw new Error("a body that is not a JSON list");
  if (!list && !isObject(body)) throw new Error("a body that is not a JSON object");
  return { link: headers.link ?? null, rows: body };
}

const prRepo = (row) => row.base?.repo?.full_name;
const issueRepo = (row) => (typeof row.repository_url === "string" ? /\/repos\/([^/]+\/[^/]+)$/.exec(row.repository_url)?.[1] : undefined);
const common = (row) => isObject(row) && Number.isSafeInteger(row.number) && row.number > 0 && typeof row.title === "string"
  && isObject(row.user) && typeof row.node_id === "string" && isTime(row.created_at) && isTime(row.updated_at) && timeOrNull(row.closed_at);

const KINDS = {
  prs: {
    known: (row) => common(row) && timeOrNull(row.merged_at) && typeof prRepo(row) === "string" && typeof row.head?.ref === "string",
    repo: prRepo,
    row: (r) => ({ node_id: r.node_id, number: r.number, title: r.title, user: r.user, repository: prRepo(r), createdAt: r.created_at,
      updatedAt: r.updated_at, closedAt: r.closed_at, mergedAt: r.merged_at, headRefName: r.head.ref }),
    sources: (slug, from) => [{ name: `pull requests updated since ${from} (repos/${slug}/pulls)`,
      path: `repos/${slug}/pulls?state=all&sort=updated&direction=desc&per_page=${PER_PAGE}`, until: from }],
  },
  issues: {
    known: (row) => common(row) && (row.state === "open" || row.state === "closed") && Array.isArray(row.labels) && typeof issueRepo(row) === "string",
    repo: issueRepo,
    row: (r) => ({ node_id: r.node_id, number: r.number, title: r.title, user: r.user, repository: issueRepo(r), createdAt: r.created_at,
      updatedAt: r.updated_at, closedAt: r.closed_at, state: r.state.toUpperCase(), labels: r.labels.map((l) => (typeof l === "string" ? { name: l } : { name: l?.name })) }),
    sources: (slug, from) => [
      { name: `issues updated since ${from} (repos/${slug}/issues)`, path: `repos/${slug}/issues?state=all&since=${encodeURIComponent(from)}&per_page=${PER_PAGE}` },
      { name: `open needs-human issues (repos/${slug}/issues)`, path: `repos/${slug}/issues?state=open&labels=needs-human&per_page=${PER_PAGE}` },
    ],
  },
};

/** The API path a next link points at, when it is the same list on the same host; else throws. GitHub may name the
 * repository by number (`repositories/<id>/...`, #3963): that path is followed only once `repoId()` confirms the number. */
function samePath(link, first, host, repoId) {
  let url;
  try { url = new URL(link); } catch { throw new Error("a continuation link that is not a URL"); }
  const api = host === "github.com" ? "api.github.com" : host;
  const prefix = host === "github.com" ? "/" : "/api/v3/";
  if (url.protocol !== "https:" || url.host !== api || !url.pathname.startsWith(prefix)) throw new Error("a continuation link to another host");
  const path = url.pathname.slice(prefix.length);
  const list = first.split("?")[0];
  if (path === list) return path + url.search;
  const numeric = /^repositories\/(\d+)\/(.+)$/.exec(path);
  const slugged = /^repos\/[^/]+\/[^/]+\/(.+)$/.exec(list);
  if (!numeric || !slugged || numeric[2] !== slugged[1]) throw new Error("a continuation link to another list");
  if (numeric[1] !== String(repoId())) throw new Error(`a continuation link to another repository (ID ${numeric[1]})`);
  return path + url.search;
}

/** The numeric ID of `slug` from its repository metadata, read once per run. Throws when it can't be confirmed. */
function repoIdOf(slug, { host, fetchPage }) {
  let id;
  return () => {
    if (id !== undefined) return id;
    let meta;
    try { meta = parseResponse(fetchPage(host, `repos/${slug}`), { list: false }).rows; } catch (err) {
      throw new Error(`a numeric continuation link whose repository can't be confirmed (${String(err.message).split("\n")[0]})`);
    }
    if (!Number.isSafeInteger(meta.id) || meta.id <= 0 || typeof meta.full_name !== "string" || meta.full_name.toLowerCase() !== slug.toLowerCase()) {
      throw new Error("a numeric continuation link whose repository can't be confirmed (the metadata names another repository)");
    }
    return (id = meta.id);
  };
}

/** Every row of one source, page after page. `fetchPage(host, path)` returns `gh api --include` output. */
function readSource(source, kind, { host, fetchPage, repoId }) {
  const rows = [];
  const seen = new Set([source.path]);
  let path = source.path;
  for (let page = 1; ; page++) {
    let parsed;
    try {
      parsed = parseResponse(fetchPage(host, path));
    } catch (err) {
      throw new IncompleteSource(source.name, page, `the page is missing or invalid (${String(err.message).split("\n")[0]})`);
    }
    const bad = parsed.rows.findIndex((row) => !kind.known(row) && !(source.path.includes("/issues") && isObject(row) && row.pull_request));
    if (bad >= 0) throw new IncompleteSource(source.name, page, `row ${bad + 1} has a layout this collector does not know`);
    rows.push(...parsed.rows.filter((row) => !row.pull_request));
    let link;
    try {
      link = nextLink(parsed.link);
      if (link !== null) link = samePath(link, source.path, host, repoId);
    } catch (err) {
      throw new IncompleteSource(source.name, page, `${err.message}`);
    }
    if (link === null) return rows;
    // Sorted newest update first: once a page ends before the window, no later page holds anything in it.
    const last = parsed.rows.at(-1);
    if (source.until && last && Date.parse(last.updated_at) < Date.parse(source.until)) return rows;
    if (seen.has(link)) throw new IncompleteSource(source.name, page, "the next page repeats a page already read");
    seen.add(link);
    path = link;
  }
}

/** The rows of one kind ("prs" or "issues") for `slug` on `host` since `from` (ISO), once per repository and number. */
export function collect({ kind: name, host = "github.com", slug, from, fetchPage }) {
  const kind = KINDS[name];
  if (!kind) throw new Error(`unknown kind ${name}`);
  const out = new Map();
  const repoId = repoIdOf(slug, { host, fetchPage });
  for (const source of kind.sources(slug, from)) {
    for (const row of readSource(source, kind, { host, fetchPage, repoId })) {
      const key = `${kind.repo(row).toLowerCase()}#${row.number}`;
      if (!out.has(key)) out.set(key, kind.row(row));
    }
  }
  return [...out.values()];
}

const realFetch = (host, path) => ghApi(host, ["--include", path]);

function parseArgs(argv) {
  const opts = {};
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    if (["--kind", "--since", "--now", "--repo"].includes(a) && argv[k + 1] !== undefined) opts[a.slice(2)] = argv[++k];
    else return null;
  }
  return opts.kind in KINDS ? opts : null;
}

/** Prints the collected list as JSON; returns the exit code. `deps.fetchPage`, `deps.write` and `deps.warn` stand in for gh, stdout and stderr. */
export function main(argv, deps = {}) {
  const write = deps.write ?? ((text) => process.stdout.write(text));
  const warn = deps.warn ?? ((text) => process.stderr.write(text));
  const opts = parseArgs(argv);
  if (!opts) return warn(`${USAGE}\n`), 2;
  const now = opts.now !== undefined ? parseIso(opts.now) : Date.now();
  const from = parseTime(opts.since ?? "7d", now);
  if (![now, from].every(Number.isFinite) || from >= now) return warn(`${USAGE}\n(--since must be before --now)\n`), 2;
  const repo = targetRepo(opts.repo);
  if (!repo) return warn(`${USAGE}\n(no GitHub repository: pass --repo owner/name)\n`), 2;
  try {
    const rows = collect({ kind: opts.kind, host: repo.host, slug: repo.slug, from: new Date(from).toISOString(), fetchPage: deps.fetchPage ?? realFetch });
    write(JSON.stringify(rows) + "\n");
    return 0;
  } catch (err) {
    if (!(err instanceof IncompleteSource)) throw err;
    return warn(`${err.message}\n`), 1;
  }
}

/** True when node started this file, also through a symlinked file or folder (#506, as in retro-gather.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
