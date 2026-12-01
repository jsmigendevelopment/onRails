// The figure registry for render.mjs (#1116): which figures each destination uses, where their SVGs go, the block
// to paste, and the stale check. Every path resolves, through links, inside the project folder, or it is refused.
// The format is in ../references/host.md.
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { repeatedKeys, shown } from "./check-spec.mjs";

export const MODES = ["light", "dark"];
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const KINDS = ["readme", "blog"];
const TOP = ["figures", "tokens", "destinations"];
const DEST = ["file", "kind", "out", "uses", "tokens", "base"];
// A site path or an https URL; "//host" would load the images from another site.
const BASE = /^(?:https:\/\/[A-Za-z0-9.-]{1,100})?\/(?!\/)[A-Za-z0-9/_.~-]{0,200}$/;
const MAX_ITEMS = 500;
// Case-insensitive file systems (Windows, macOS) see "Fig.svg" and "fig.svg" as one file.
const fold = process.platform === "win32" || process.platform === "darwin" ? (p) => p.toLowerCase() : (p) => p;

export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** One line of text, whitespace runs as one space. */
export const clean = (s) => String(s).replace(/\s+/g, " ").trim();
/** A path as the project shows it, from the root with forward slashes. */
export const show = (root, abs) => shown(relative(root, abs).split(sep).join("/"));

/** The real path of abs, following links in the part that exists; null when a link on the way points nowhere. */
function realPath(abs) {
  const rest = [];
  for (let head = abs; ; head = dirname(head)) {
    try {
      return join(realpathSync(head), ...rest);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
    try {
      lstatSync(head);
      return null; // It exists but can't be resolved: a dangling link, which a write would follow anywhere.
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
    if (dirname(head) === head) return abs;
    rest.unshift(basename(head));
  }
}

/** The absolute path for a project-relative path, or null when it, or a link on the way, leads outside root. */
export function inside(root, rel) {
  if (typeof rel !== "string" || rel.trim() === "" || rel.includes("\0")) return null;
  const abs = resolve(root, rel);
  const real = realPath(abs);
  if (real === null) return null;
  const r = relative(root, real);
  return r === "" || (r.split(sep)[0] !== ".." && !isAbsolute(r)) ? abs : null;
}

/** Problems with one destination; the destination's resolved paths go into `dest`. */
function destination(item, index, figures, root, dest) {
  if (!isObject(item)) return [`destination #${index + 1}: must be an object`];
  const who = `destination ${typeof item.file === "string" ? shown(item.file) : `#${index + 1}`}`;
  const out = Object.keys(item).filter((k) => !DEST.includes(k)).map((k) => `${who}: unknown field "${shown(k)}"`);
  const path = (key, required) => {
    if (item[key] === undefined && !required) return undefined;
    const abs = inside(root, item[key]);
    if (!abs) out.push(`${who}: ${key} "${shown(String(item[key]))}" is outside the project folder, or not a path`);
    return abs;
  };
  Object.assign(dest, { file: item.file, kind: item.kind, base: item.base, fileAbs: path("file", true), outAbs: path("out", true), tokens: path("tokens", false) });
  if (!KINDS.includes(item.kind)) out.push(`${who}: kind must be one of ${KINDS.join(", ")}`);
  if (item.base !== undefined && !(typeof item.base === "string" && BASE.test(item.base))) out.push(`${who}: base must be a URL path like /figures or https://example.com/figures`);
  if (!Array.isArray(item.uses) || item.uses.length > MAX_ITEMS) return [...out, `${who}: uses must be a list of at most ${MAX_ITEMS} figure IDs`];
  const seen = new Set();
  for (const id of item.uses) {
    if (typeof id !== "string" || !Object.hasOwn(figures, id)) out.push(`${who}: unknown figure "${shown(String(id))}"`);
    else if (seen.has(id)) out.push(`${who}: figure "${id}" is listed twice`);
    seen.add(id);
  }
  dest.uses = [...seen].filter((id) => Object.hasOwn(figures, id));
  return out;
}

/** The SVGs every destination writes, one per figure and mode, and a line for each path two different renders claim. */
function outputs(destinations, root) {
  const claims = new Map();
  const problems = [];
  for (const dest of destinations) {
    for (const id of dest.uses) {
      for (const mode of MODES) {
        const path = inside(root, join(dest.outAbs, `${id}-${mode}.svg`));
        if (!path) {
          problems.push(`${show(root, join(dest.outAbs, `${id}-${mode}.svg`))}: a link that leads outside the project folder`);
          continue;
        }
        const claim = { path, id, mode, tokens: dest.tokens, by: dest.file };
        // Keyed by the real path, so two folders that are one folder through a link are one claim.
        const key = fold(realPath(path));
        const first = claims.get(key);
        if (!first) claims.set(key, claim);
        else if (first.id !== id || first.tokens !== dest.tokens) {
          problems.push(`${show(root, path)}: written by figure ${first.id} for ${shown(first.by)} and by figure ${id} for ${shown(dest.file)}, from different sources`);
        }
      }
    }
  }
  return { list: [...claims.values()], problems };
}

/** Reads and checks a registry; returns { problems } or { figures, destinations, outputs }. Paths are absolute. */
export function loadRegistry(path, root, neutral) {
  let text;
  let data;
  try {
    text = readFileSync(path, "utf8");
    data = JSON.parse(text);
  } catch (error) {
    return { problems: [`${shown(path)}: can't read the registry as JSON (${shown(error.message)})`] };
  }
  const problems = repeatedKeys(text).map((p) => p.replace(/^figure: /, ""));
  if (!isObject(data)) return { problems: [`${shown(path)}: the registry must be a JSON object`] };
  problems.push(...Object.keys(data).filter((k) => !TOP.includes(k)).map((k) => `unknown field "${shown(k)}"`));
  const figures = Object.create(null);
  for (const [id, spec] of Object.entries(isObject(data.figures) ? data.figures : {})) {
    if (!ID.test(id)) problems.push(`figure "${shown(id)}": an ID is a lowercase letter, then letters, digits or dashes`);
    else if (!(figures[id] = inside(root, spec))) problems.push(`figure ${id}: "${shown(String(spec))}" is outside the project folder, or not a path`);
  }
  if (!isObject(data.figures)) problems.push(`"figures" must map each figure ID to its spec file`);
  const tokens = data.tokens === undefined ? neutral : inside(root, data.tokens);
  if (!tokens) problems.push(`tokens "${shown(String(data.tokens))}" is outside the project folder, or not a path`);
  const list = Array.isArray(data.destinations) && data.destinations.length <= MAX_ITEMS ? data.destinations : [];
  if (list.length === 0) problems.push(`"destinations" must be a list of 1 to ${MAX_ITEMS}`);
  const destinations = list.map(() => ({}));
  list.forEach((item, i) => problems.push(...destination(item, i, figures, root, destinations[i])));
  for (const dest of destinations) dest.tokens ??= tokens;
  const out = outputs(destinations.filter((d) => d.outAbs && d.uses), root);
  problems.push(...out.problems);
  if (problems.length > 0) return { problems: problems.map((p) => `${shown(path)}: ${p}`) };
  return { figures, destinations, outputs: out.list };
}

const html = (s) => clean(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The image path as the destination's page links it: under its base URL, else relative to the page's folder. */
function src(dest, file) {
  if (dest.base) return html(`${dest.base.replace(/\/$/, "")}/${basename(file)}`);
  return relative(dirname(dest.fileAbs), file).split(sep).map(encodeURIComponent).join("/");
}

/** The block to paste for one figure: a <picture> for a README, a <figure> for a blog post, then the text equivalent. */
export function block(dest, spec, [light, dark], text, blogMode) {
  const alt = html(spec.alt);
  const image = dest.kind === "readme"
    ? ["<picture>", `  <source media="(prefers-color-scheme: dark)" srcset="${src(dest, dark)}">`, `  <img src="${src(dest, light)}" alt="${alt}">`, "</picture>"]
    : ["<figure>",
      ...(blogMode === "light"
        ? [`  <img class="figure-themed" src="${src(dest, light)}" alt="${alt}">`]
        : [`  <img class="figure-light" src="${src(dest, light)}" alt="${alt}">`, `  <img class="figure-dark" src="${src(dest, dark)}" alt="${alt}">`]),
      `  <figcaption>${html(spec.title ?? spec.question)}</figcaption>`, "</figure>"];
  return [...image, "", "<details>", "<summary>The figure as text</summary>", "", text, "", "</details>"].join("\n");
}

/** A line for each output that is missing or differs from its fresh render, and each SVG in an output folder that no
 * registered figure writes. */
export function staleFiles(list, root) {
  const out = [];
  const folders = new Map();
  for (const o of list) {
    let have = null;
    try {
      have = readFileSync(o.path);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (!have) out.push(`missing ${show(root, o.path)}: run render.mjs to write it`);
    else if (!have.equals(o.bytes)) {
      // Git's autocrlf rewrites line endings on checkout; say so, since the spec itself may be fine.
      const crlf = have.toString("utf8").replace(/\r\n/g, "\n") === o.bytes.toString("utf8");
      out.push(`stale ${show(root, o.path)}: ${crlf ? 'its line endings are CRLF; add "*.svg text eol=lf" to .gitattributes' : "differs from a fresh render of its spec"}`);
    }
    folders.set(fold(dirname(o.path)), dirname(o.path));
  }
  const expected = new Set(list.map((o) => fold(o.path)));
  for (const folder of folders.values()) {
    let names = [];
    try {
      names = readdirSync(folder).sort();
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    for (const name of names) {
      if (/\.svg$/i.test(name) && !expected.has(fold(join(folder, name)))) out.push(`orphan ${show(root, join(folder, name))}: belongs to no registered figure`);
    }
  }
  return out;
}
