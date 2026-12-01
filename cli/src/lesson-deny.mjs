// The deny set for kit lessons (#322): words that belong to the project itself, so `lesson check --project` can refuse
// them even where #321's allowlist passes them ("Notes" is a common word and an app name). Local files and local git
// only, never the network. A term's source kind may be printed; the term never is.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { hash } from "./files.mjs";
import { homeDir } from "./home.mjs";
import { ENV_EXAMPLE, reader } from "./lesson-read.mjs";
import { GLOSSARY } from "./lesson-words.mjs";

const DOCS = ["docs/vision.md", "docs/mvp.md", "docs/decisions.md"];
// The longest text scanned for split names, well past a lesson's 200 characters, so a huge field stays fast.
const JOINED_MAX = 2000;
// Hosts that are never a project's own (RFC 2606 and 6761), so `example` doesn't block every lesson. Any `example`
// label counts, as in a placeholder such as app.example.workers.dev.
const RESERVED = /(^|\.)(localhost|test|invalid|local)$|(^|\.)example(\.|$)/;
// A second-level label under a country code, as in co.uk, so the name label is the one before it.
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

// Lowercase, and `_` read as `-`, so MY_VAR and my-var are the same term.
const norm = (text) => text.toLowerCase().replaceAll("_", "-");
const trimEnds = (word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
// Where a name breaks into parts: - . + _, a lower-to-upper step (GardenParty), the end of a capital run (APIKey) and
// a letter-to-digit step (Tide4Lamp).
const PART_BREAK = /[-.+_]|(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u;

/**
 * The singular of a plural term (notes to note, boxes to box, parties to party), or null. Short words and -ss words
 * keep their s.
 */
export function singular(word) {
  const stem = /[^aeiou]ies$/.test(word) ? `${word.slice(0, -3)}y` : /(s|x|z|ch|sh)es$/.test(word) ? word.slice(0, -2)
    : /[^s]s$/.test(word) ? word.slice(0, -1) : null;
  return word.length >= 4 && stem && stem.length >= 3 ? stem : null;
}

// A term's forms in the other number, beyond an `s` or `es` added after it: its singular, the -ies plural of a word
// that ends in y (party to parties), and the plain -s singular of an -ies word (movies to movie, beside movy).
function otherNumbers(word) {
  return [singular(word), /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : null,
    /ies$/.test(word) && word.length >= 4 ? word.slice(0, -1) : null].filter(Boolean);
}

function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    // Not a git repo, or no git: this source adds nothing.
    return "";
  }
}

// A term, each of its parts, and the parts joined by `-` and by a space. A term kept whole (an env name, a full host)
// still gives the joins, so RIVER_SIGNAL_TOKEN gives `river signal token`, but not its parts. Kit words never enter,
// nor a term whose singular or plural is one: `review` or `reviews` in a repo name can't block every lesson.
function adder(terms, kitWords) {
  const isKit = (word) => [word, `${word}s`, `${word}es`, ...otherNumbers(word)].some((form) => kitWords.has(form));
  const add = (raw, kind, { split = true } = {}) => {
    const clean = trimEnds(raw);
    const parts = clean.split(PART_BREAK).map((part) => trimEnds(part.toLowerCase())).filter(Boolean);
    const joined = parts.length > 1 ? [parts.join("-"), parts.join(" ")] : [];
    for (const word of [norm(clean), ...(split ? parts : []), ...joined]) {
      if (word.length >= 2 && !isKit(word) && !terms.has(word)) terms.set(word, kind);
    }
  };
  return add;
}

// The name label of a host (fernway in api.fernway.dev, saltmarsh in saltmarsh.co.uk), and the host itself.
function addDomain(add, host, kind) {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (RESERVED.test(name)) return;
  const labels = name.split(".");
  if (labels.length < 2) return;
  const at = labels.length >= 3 && SECOND_LEVEL.has(labels.at(-2)) ? -3 : -2;
  add(name, kind, { split: false });
  add(labels.at(at), kind);
}

function remoteTerms(dir, add) {
  for (const line of git(dir, ["remote", "-v"]).split("\n")) {
    const url = line.split(/\s+/)[1] ?? "";
    const match = /([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
    if (match) for (const part of match.slice(1)) add(part, "git remote");
  }
}

function packageTerms(read, files, add) {
  const paths = new Set(["package.json", ...files.filter((f) => basename(f) === "package.json" && !f.includes("node_modules/"))]);
  for (const path of paths) {
    let name;
    try { name = JSON.parse(read.text(path)).name; } catch { continue; } // Not JSON: no name to add.
    if (typeof name === "string") for (const part of name.split(/[@/]/)) add(part, "package name");
  }
}

// Capitalised words that aren't a sentence's first, and capitalised words in a level-one title. A title also gives a
// camelCase name that starts lower-case, such as iPhoneSync; in a sentence such a word is code, so it doesn't.
function docWords(text) {
  const words = [];
  for (const line of text.split(/\r?\n/)) {
    const title = /^#\s+(.*)$/.exec(line);
    const tokens = (title ? title[1] : line).split(/\s+/).filter(Boolean);
    tokens.forEach((raw, i) => {
      const word = /[\p{L}\p{N}][\p{L}\p{N}_-]*/u.exec(raw)?.[0] ?? "";
      if (!/^\p{Lu}/u.test(word) && !(title && /^\p{Ll}+\p{Lu}/u.test(word))) return;
      // A quote or a bracket opens a sentence too, and a list marker such as (1) or a) or a closing bracket ends one.
      const before = (tokens[i - 1] ?? "").replace(/[*_\]"'`’”]+$/u, "");
      if (title || !/^["“‘'(`]/u.test(raw) && /[\p{Ll}\p{N},]$/u.test(before)) words.push(word);
    });
  }
  return words;
}

function docTerms(read, add) {
  let decisions = [];
  const folder = read.folder("docs/decisions");
  try {
    if (folder) decisions = readdirSync(folder).filter((f) => f.endsWith(".md")).map((f) => `docs/decisions/${f}`);
  } catch {
    // Not a folder: only the single files count.
  }
  for (const path of [...DOCS, ...decisions]) {
    for (const word of docWords(read.text(path))) add(word, "docs");
  }
}

/** Extract the first name and GitHub owner values from a profile's [me] section. */
export function parseProfileMe(text) {
  const me = /^\[me\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
  const values = new Map();
  // Keep leading whitespace on its own line to avoid retrying each blank line from every earlier line.
  // The lookahead leaves the next line visible even when an assignment spans lines.
  for (const [, key, value] of me.matchAll(/^[^\S\r\n\u2028\u2029]*(name|github_owner)(?=\s*=\s*"([^"]*)")/gm)) {
    if (!values.has(key)) values.set(key, value);
    if (values.size === 2) break;
  }
  return values;
}

// Read the project's [me] terms first and keep the home terms too, so an override cannot expose a private name.
function profileTerms(read, home, add) {
  const project = read.text("docs/profile.toml");
  const personal = reader(homeDir(home), { anywhere: true }).text("profile.toml");
  for (const text of [project, personal]) {
    const values = parseProfileMe(text);
    for (const key of ["name", "github_owner"]) {
      const value = values.get(key) ?? "";
      for (const word of value.split(/\s+/)) add(word, "profile");
    }
  }
}

function authorTerms(dir, add) {
  const lines = git(dir, ["log", "--format=%an%n%ae"]).split("\n");
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const [name, email] = [lines[i], lines[i + 1]];
    // A bot is no one's private detail, and its name (github-actions) would block common words.
    if (/\[bot\]$/.test(name)) continue;
    for (const word of name.split(/\s+/)) add(word, "git author");
    const at = email.lastIndexOf("@");
    if (at < 0) continue;
    add(email.slice(0, at), "git author");
    addDomain(add, email.slice(at + 1), "git author");
  }
}

// A host in a URL or an email address, and a variable name at the start of a line of an env example.
const HOST = /\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@]+@)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})|[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})\b/gi;
const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm;
const hostsIn = (text) => [...text.matchAll(HOST)].map((match) => (match[1] ?? match[2]).toLowerCase());

// Hosts in tracked files. A file the kit ships, unchanged, holds none of the project's, and a host that a stack pack
// ships in its own files is the kit's, even in a file the project has edited (#410).
function domainTerms(read, files, kitFiles, packHosts, add) {
  for (const path of files) {
    const text = read.text(path);
    if (Object.hasOwn(kitFiles, path) && kitFiles[path] === hash(Buffer.from(text))) continue;
    for (const host of hostsIn(text)) if (!packHosts.has(host)) addDomain(add, host, "domain");
  }
}

// A name that a stack pack ships in its own .env.example (SECURITY_CONTACT) is the kit's, not the project's (#410).
function envTerms(read, packNames, add) {
  for (const match of read.text(ENV_EXAMPLE).matchAll(ENV_LINE)) {
    if (!packNames.has(match[1])) add(match[1], "env name", { split: false });
  }
}

/**
 * The variable names and hosts that the stack packs of a loaded kit ship in their own files (#410), read from the
 * bundled copy, never the network. They are the kit's own, so they carry nothing from a project.
 */
export function packTerms(kit) {
  const envNames = new Set();
  const hosts = new Set();
  for (const [pack, { files }] of Object.entries(kit.packs ?? {})) {
    for (const path of Object.keys(files)) {
      const bytes = kit.readPack(pack, path);
      // A picture or a font holds no host and no name.
      if (bytes.includes(0)) continue;
      const text = bytes.toString("utf8");
      if (basename(path) === ENV_EXAMPLE) for (const match of text.matchAll(ENV_LINE)) envNames.add(match[1]);
      for (const host of hostsIn(text)) hosts.add(host);
    }
  }
  return { envNames, hosts };
}

/**
 * The project's own terms, lowercase, each mapped to its source kind. Reads local files and local git only.
 * `kitFiles` maps a kit path to its sha256, as the kit manifest does; `packs` is `packTerms` of the bundled kit.
 */
export function denySet(projectDir, { home = homedir(), kitWords = GLOSSARY, kitFiles = {}, packs = packTerms({}) } = {}) {
  const terms = new Map();
  const add = adder(terms, kitWords);
  const read = reader(projectDir);
  const files = git(projectDir, ["ls-files", "-z"]).split("\0").filter(Boolean);
  remoteTerms(projectDir, add);
  packageTerms(read, files, add);
  docTerms(read, add);
  profileTerms(read, home, add);
  authorTerms(projectDir, add);
  domainTerms(read, files, kitFiles, packs.hosts, add);
  envTerms(read, packs.envNames, add);
  return terms;
}

const matchers = new WeakMap();

// One pattern for every term and its other numbers, each with an optional plural `s` or `es` after it.
function matcher(terms) {
  const forms = new Map();
  for (const [term, kind] of terms) {
    for (const form of [term, ...otherNumbers(term)]) if (!forms.has(form)) forms.set(form, kind);
  }
  const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s+");
  const alternatives = [...forms.keys()].sort((a, b) => b.length - a.length).map(escape);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${alternatives.join("|")})(?:e?s)?(?![\\p{L}\\p{N}])`, "u");
  // Every form with its spaces and hyphens removed, so a lesson that splits or joins a name its own way still
  // matches: `bright paper` for brightpaper, `river-signal token` for RIVER_SIGNAL_TOKEN.
  const joined = new Map();
  let longest = 0;
  for (const [form, kind] of forms) {
    const key = form.replace(/[\s-]+/g, "");
    if (/^[\p{L}\p{N}]+$/u.test(key) && !joined.has(key)) {
      joined.set(key, kind);
      longest = Math.max(longest, key.length);
    }
  }
  return { forms, pattern, joined, longest: longest + 2 };
}

// The kind of a form that a run of two or more words spells with the spaces and hyphens removed (`bright paper` or
// `bright-paper` for `brightpaper`), in either number, or null.
function joinedTerm(text, { joined, longest }) {
  for (const chunk of text.split(/[^\p{L}\p{N}\s-]+/u)) {
    const words = chunk.split(/[\s-]+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      let run = words[i];
      for (let j = i + 1; j < words.length && run.length < longest; j++) {
        run += words[j];
        const form = [run, run.replace(/s$/, ""), run.replace(/es$/, "")].find((f) => joined.has(f));
        if (form) return joined.get(form);
      }
    }
  }
  return null;
}

/**
 * The source kind of the first project term in text, whole-word, case-blind and in either number, or null. A term
 * also matches its letters with spaces or hyphens in other places (`bright paper`, `river-signal token`).
 */
export function projectTerm(text, terms) {
  if (terms.size === 0) return null;
  if (!matchers.has(terms)) matchers.set(terms, matcher(terms));
  const match = matchers.get(terms);
  const lower = norm(text);
  const found = match.pattern.exec(lower);
  if (found) return match.forms.get(found[1].replace(/\s+/g, " "));
  // Past JOINED_MAX the run scan is skipped: lesson check refuses such a field for its length anyway.
  return lower.length <= JOINED_MAX ? joinedTerm(lower, match) : null;
}
