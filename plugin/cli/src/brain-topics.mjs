// brain-topics: turns the brain's files into topics, each with a stable id, a content hash and the commit that last
// changed it (#2437). A catalogue entry that can't be read is "unavailable", never "absent": a missing file only means
// this revision can't say, not that the project has no such knowledge.
import { createHash } from "node:crypto";

/** The brain's catalogue (#2392): the CTO's map, contracts and traps, the research digest and the decisions. */
export const CATALOGUE = [
  { id: "map", path: "docs/cto/map.md", kind: "sections", prefix: "map" },
  { id: "contracts", path: "docs/cto/contracts.json", kind: "contracts" },
  { id: "traps", path: "docs/cto/traps.md", kind: "sections", prefix: "trap" },
  { id: "digest", path: "docs/research-digest.md", kind: "sections", prefix: "digest" },
  { id: "decisions", path: "docs/decisions", kind: "decisions" },
];

/** A topic id that names another topic; anything else a contract lists as a consumer is a repo path. */
export const TOPIC_REF = /^(?:map|trap|digest|decision|contract):/;

export const hash = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
const sentence = (text, max = 240) => {
  const one = (/^(.*?[.!?])(?:\s|$)/.exec(text)?.[1] ?? text).trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The decisions and contracts a piece of text cites: "decision 1098-1" and "contract:<id>". Sorted, no repeats. */
export function citations(text) {
  const found = new Set();
  for (const m of text.matchAll(/\b[Dd]ecisions? (\d+-\d+)\b/g)) found.add(`decision:${m[1]}`);
  for (const m of text.matchAll(/\bcontract:([A-Za-z0-9._/-]*[A-Za-z0-9_])/g)) found.add(`contract:${m[1]}`);
  return [...found].sort();
}

/** Each `## ` section of a Markdown file as a topic. Text before the first heading belongs to no topic. */
function sections(entry, text, revision) {
  const topics = {};
  const parts = text.split(/^(?=## )/m).filter((p) => p.startsWith("## "));
  for (const part of parts) {
    const title = part.slice(3, part.indexOf("\n") === -1 ? undefined : part.indexOf("\n")).trim();
    let id = `${entry.prefix}:${slug(title)}`;
    for (let n = 2; topics[id]; n++) id = `${entry.prefix}:${slug(title)}-${n}`;
    topics[id] = { kind: "claim", source: entry.id, path: entry.path, title, hash: hash(part), revision, cites: citations(part) };
  }
  return topics;
}

/** The entries of contracts.json: a list, or an object with a `contracts` list. Each needs a string `id`. */
function contracts(entry, text, revision) {
  let data;
  try { data = JSON.parse(text); } catch { return { error: "is not valid JSON" }; }
  const list = Array.isArray(data) ? data : Array.isArray(data?.contracts) ? data.contracts : null;
  if (!list) return { error: "has no contracts list" };
  const topics = {};
  for (const item of list) {
    if (typeof item?.id !== "string" || !item.id) continue;
    const consumers = Array.isArray(item.consumers) ? [...new Set(item.consumers.filter((c) => typeof c === "string" && c))].sort() : [];
    const body = hash(JSON.stringify(item, Object.keys(item).sort()));
    topics[`contract:${item.id}`] = {
      kind: "contract", source: entry.id, path: entry.path, hash: body, revision,
      signature: typeof item.signature === "string" && item.signature ? item.signature : body, consumers,
    };
  }
  return { topics };
}

/** What a decision replaces: every "Replaces decision <id>", whole or in part, with the part replaced and the part kept. */
export function replacements(text) {
  const found = [];
  for (const m of text.matchAll(/Replaces decision (\d+(?:-\d+)?)\b([^.]*)/g)) {
    const clause = m[2].trim();
    const partial = /^in (?:its )?(.+?) parts? only\b/.exec(clause) ?? (/^in part\b/.test(clause) ? [clause, null] : null);
    const kept = /\bits ((?:(?!\bits\b).)+?) parts? stays?\b/.exec(clause)?.[1] ?? null;
    found.push({ id: m[1], scope: partial ? "partial" : "full", part: partial?.[1] ?? null, kept, detail: sentence(`${m[0]}.`, 400) });
  }
  return found;
}

/** The frozen decisions table: one row per numbered decision, up to its end marker, cited as "decision <n>" (#3634). */
export function tableDecisions(text) {
  const end = /^<!-- decisions-table-end -->[ \t]*$/m.exec(text)?.index ?? -1; // its own line: the prose names it too
  const rows = [];
  for (const line of (end === -1 ? text : text.slice(0, end)).split("\n")) {
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    if (cells.length < 6 || !/^\d+$/.test(cells[0])) continue;
    rows.push({ id: cells[0], rule: sentence(cells[2]), originator: cells[5], replaces: replacements(cells[2]) });
  }
  return rows;
}

/** One decision file as a topic: its rule (the first sentence of **Decision:**), what it replaces and what it cites. */
function decision(path, text, revision) {
  const id = /([^/]+)\.md$/.exec(path)[1];
  const rule = /^- \*\*Decision:\*\*\s*(.+)$/m.exec(text)?.[1];
  const replaces = replacements(text);
  const own = new Set([`decision:${id}`, ...replaces.map((r) => `decision:${r.id}`)]);
  return [`decision:${id}`, {
    kind: "decision", source: "decisions", path, hash: hash(text), revision,
    rule: rule ? sentence(rule) : "unavailable", replaces, cites: citations(text).filter((c) => !own.has(c)),
  }];
}

/** Every topic the reader can see, and the status of each catalogue entry. */
export function collect(reader) {
  const sources = {}, topics = {};
  const files = [];
  for (const entry of CATALOGUE) {
    if (entry.kind === "decisions") {
      const names = reader.list(entry.path)?.filter((n) => n.endsWith(".md") && n !== "README.md");
      if (!names) { sources[entry.id] = { path: entry.path, status: "unavailable", reason: "not found" }; continue; }
      const paths = names.map((n) => `${entry.path}/${n}`);
      reader.preload?.(paths);
      for (const p of paths) {
        const text = reader.read(p);
        if (text === null) continue;
        const [id, topic] = decision(p, text, reader.revisionOf(p));
        topics[id] = topic;
      }
      sources[entry.id] = { path: entry.path, status: "available", files: paths.length };
      continue;
    }
    files.push(entry);
  }
  for (const entry of files) {
    const text = reader.read(entry.path);
    const revision = reader.revisionOf(entry.path);
    if (text === null) { sources[entry.id] = { path: entry.path, status: "unavailable", reason: "not found" }; continue; }
    const made = entry.kind === "contracts" ? contracts(entry, text, revision) : { topics: sections(entry, text, revision) };
    if (made.error) { sources[entry.id] = { path: entry.path, status: "unavailable", reason: made.error, hash: hash(text), revision }; continue; }
    Object.assign(topics, made.topics);
    sources[entry.id] = { path: entry.path, status: "available", hash: hash(text), revision };
  }
  consumerFiles(reader, topics);
  return { sources, topics };
}

/** A contract consumer that is a repo path becomes a `file:` topic, so its own change can clear its stale mark. */
function consumerFiles(reader, topics) {
  const paths = [...new Set(Object.values(topics).flatMap((t) => t.consumers ?? []).filter((c) => !TOPIC_REF.test(c)))].sort();
  reader.preload?.(paths);
  for (const path of paths) {
    const text = reader.read(path);
    topics[`file:${path}`] = text === null
      ? { kind: "consumer", path, status: "unavailable", hash: null, revision: null }
      : { kind: "consumer", path, hash: hash(text), revision: reader.revisionOf(path) };
  }
}
