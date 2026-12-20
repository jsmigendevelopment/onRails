#!/usr/bin/env node
// Private-name scanner (#3254): an exact matcher, not a model, for names that must never reach a public post. It catches
// project aliases and private repo names in any spelling (case, spaces, dashes, underscores, CamelCase, URL or HTML
// encoding, fullwidth letters, accents, zero-width characters), and emails and local paths as written.
// The names are private, so they never live in the repo. Two sources, merged:
//   ~/.onrails/private-names.json   { "names": [], "repos": ["owner/name"], "emails": [], "paths": ["/home/me"] }
//   ONRAILS_PRIVATE_NAMES           comma-separated; an entry with "@" is an email, one starting with / ~ or C:\ a path,
//                                   one with another "/" a repo, anything else a name
// ONRAILS_PRIVATE_NAMES_FILE names another file in place of the first. The home folder (/home/<you>, /Users/<you>,
// C:\Users\<you>) always counts as a local path. A hit is reported by kind, field and the entry's number, never by its
// text, so a refusal never spreads the name it caught.
//   node private-names.mjs scan [<file>...]   scans the files (stdin when none): exit 1 on a hit, 0 when clean
//   node private-names.mjs count              prints how many entries of each kind are loaded, never the entries
// Dependency-free, Node 22+.
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ENV = "ONRAILS_PRIVATE_NAMES";
const FILE_ENV = "ONRAILS_PRIVATE_NAMES_FILE";
const KINDS = ["names", "repos", "emails", "paths"];
// Shorter names would match inside ordinary words; such an entry is dropped and counted as skipped.
const MIN_NAME = 3;
const INVISIBLE = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|commat|period|sol|bsol|lowbar|hyphen|dash|nbsp));/gi;
const NAMED = { amp: "&", commat: "@", period: ".", sol: "/", bsol: "\\", lowbar: "_", hyphen: "-", dash: "-", nbsp: " " };
const WORD = /[\p{L}\p{N}_-]/u;

function decodeEntities(text) {
  return text.replace(ENTITY, (all, dec, hex, name) => {
    if (name) return NAMED[name.toLowerCase()];
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

// One %XX at a time, so a malformed sequence elsewhere never stops the rest from decoding.
const decodePercent = (text) => text.replace(/(?:%[\da-f]{2})+/gi, (run) => {
  try { return decodeURIComponent(run); } catch { return run.replace(/%([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
});

/** The text as written, with encodings undone and letters folded: lowercase, no accents, no invisible characters. */
export function literal(text) {
  let out = String(text);
  for (let i = 0; i < 2; i++) out = decodePercent(decodeEntities(out));
  return out.normalize("NFKD").replace(/\p{M}/gu, "").replace(INVISIBLE, "").toLowerCase().replace(/\\+/g, "/");
}

/** Letters and digits only: "My-Project", "my_project", "MyProject" and "my project" are all "myproject". */
export const skeleton = (text) => literal(text).replace(/[^\p{L}\p{N}]/gu, "");

function kindOf(entry) {
  if (entry.includes("@")) return "emails";
  if (/^(?:[/~]|[a-z]:[\\/])/i.test(entry)) return "paths";
  return entry.includes("/") ? "repos" : "names";
}

const expandHome = (path, home) => (path === "~" || path.startsWith("~/") ? home + path.slice(1) : path);

/** The home folder when it is a person's own (never "/" or /root, which every machine has). */
function homePath(home) {
  const path = String(home ?? "").replace(/[\\/]+$/, "");
  return /^(?:\/home\/|\/Users\/|[a-z]:[\\/]Users[\\/])[^\\/]+/i.test(path) ? path : null;
}

/**
 * Builds the matcher from raw lists ({ names, repos, emails, paths }). Repos match by their name part, like names.
 * Each entry keeps its 1-based number in its own list, which is all a hit reports.
 */
export function compile(lists = {}, { home = homedir() } = {}) {
  const terms = [];
  let skipped = 0;
  for (const kind of KINDS) {
    const entries = Array.isArray(lists[kind]) ? lists[kind] : [];
    entries.forEach((entry, i) => {
      if (typeof entry !== "string" || !entry.trim()) return void skipped++;
      const raw = entry.trim();
      if (kind === "names" || kind === "repos") {
        const key = skeleton(kind === "repos" ? raw.split("/").pop() : raw);
        if (key.length < MIN_NAME) return void skipped++;
        terms.push({ kind, id: i + 1, key, fold: true });
      } else {
        const key = literal(kind === "paths" ? expandHome(raw, home) : raw).replace(/\/+$/, "");
        if (!key) return void skipped++;
        terms.push({ kind, id: i + 1, key, fold: false });
      }
    });
  }
  const own = homePath(home);
  if (own) terms.push({ kind: "paths", id: 0, key: literal(own), fold: false });
  return { terms, skipped, repos: (lists.repos ?? []).filter((r) => typeof r === "string").map((r) => r.trim().toLowerCase()) };
}

// An email or a path counts only as a whole: /home/al is not a hit inside /home/alex.
function literalHit(view, key) {
  for (let at = view.indexOf(key); at !== -1; at = view.indexOf(key, at + 1)) {
    const before = view[at - 1], after = view[at + key.length];
    const startOk = key[0] === "/" || before === undefined || !WORD.test(before);
    if (startOk && (after === undefined || !WORD.test(after) || after === "/")) return true;
  }
  return false;
}

/**
 * The hits in one field of text: [{ kind, id, field }], or [] when it is clean. The field names where the text came
 * from (a title, a body, a file name), so a refusal can say where to look without quoting the text.
 */
export function scan(matcher, text, field = "text") {
  if (!matcher.terms.length || !text) return [];
  const view = literal(text);
  const folded = view.replace(/[^\p{L}\p{N}]/gu, "");
  const hits = [];
  for (const term of matcher.terms) {
    if (term.fold ? folded.includes(term.key) : literalHit(view, term.key)) hits.push({ kind: term.kind, id: term.id, field });
  }
  return hits;
}

function readLists(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    // A list that exists but can't be read must not pass a post as clean.
    throw new Error(`private-names: ${path} could not be read or parsed (${error.code ?? "invalid JSON"})`);
  }
}

/** Loads the matcher from the private file and the environment. Throws when the file is present but unreadable. */
export function load({ env = process.env, home = homedir() } = {}) {
  const file = readLists(env[FILE_ENV] || join(home, ".onrails", "private-names.json"));
  const lists = Object.fromEntries(KINDS.map((kind) => [kind, Array.isArray(file?.[kind]) ? [...file[kind]] : []]));
  for (const entry of String(env[ENV] ?? "").split(",").map((e) => e.trim()).filter(Boolean)) lists[kindOf(entry)].push(entry);
  return compile(lists, { home });
}

/** One line for a refusal: kinds, fields and entry numbers, never the entries. */
export function describe(hits) {
  const where = [...new Set(hits.map((h) => h.field))].join(", ");
  const what = [...new Set(hits.map((h) => (h.id ? `${h.kind.replace(/s$/, "")} #${h.id}` : "home folder path")))].join(", ");
  return `${hits.length} private-name hit(s): ${what}, in ${where}`;
}

function main(argv) {
  const [command, ...files] = argv;
  const matcher = load();
  if (command === "count") {
    const counts = Object.fromEntries(KINDS.map((k) => [k, matcher.terms.filter((t) => t.kind === k && t.id).length]));
    process.stdout.write(`${KINDS.map((k) => `${k} ${counts[k]}`).join(" · ")} · skipped ${matcher.skipped}\n`);
    return 0;
  }
  if (command !== "scan") {
    process.stderr.write("usage: private-names.mjs scan [<file>...] | count\n");
    return 2;
  }
  const inputs = files.length ? files.map((f) => [f, readFileSync(f, "utf8")]) : [["stdin", readFileSync(0, "utf8")]];
  // The local file names aren't posted, so only their text is scanned.
  const hits = inputs.flatMap(([name, text]) => scan(matcher, text, name));
  if (!hits.length) return 0;
  process.stderr.write(`private-names: ${describe(hits)}\n`);
  return 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
