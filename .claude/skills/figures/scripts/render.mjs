// Renders each registered figure spec to one SVG per colour mode, light and dark, with the colours of a token file
// resolved into the file (#1116). Every SVG passes check-svg.mjs before any is written.
//   node .agents/skills/figures/scripts/render.mjs --registry figures.json
// Paths in the registry are from the project root, the folder it runs in. Exits 1 on a problem, 2 on a usage error.
// Dependency-free, Node 22+.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSpec, loadSpec, repeatedKeys, shown } from "./check-spec.mjs";
import { checkSvg, format, MAX_BYTES } from "./check-svg.mjs";
import { FONT_SIZE, layout } from "./draw.mjs";
import { clean, isObject, loadRegistry, MODES, show } from "./registry.mjs";
import { contrast } from "./svg-values.mjs";
import { FONTS } from "./widths.mjs";

const USAGE = "Usage: render.mjs --registry figures.json";
export const NEUTRAL = fileURLToPath(new URL("../tokens/neutral.json", import.meta.url));
export const COLOURS = ["background", "surface", "text", "muted", "line", "accent"];
/** Every text colour the layouts draw, on every background it is drawn on. */
export const TEXT_PAIRS = [["text", "background"], ["text", "surface"], ["muted", "background"], ["muted", "surface"]];
// Text needs 4.5:1; lines and bars, as graphics a reader must see, 3:1 (WCAG 1.4.11).
const PAIRS = [...TEXT_PAIRS.map((pair) => [...pair, 4.5]), ["line", "background", 3], ["accent", "background", 3]];
const HEX6 = /^#[0-9a-fA-F]{6}$/;
const FONT = /^[A-Za-z0-9 ,'-]{1,100}$/;

function modeProblems(colours, mode) {
  if (!isObject(colours)) return [`${mode}: missing; it needs ${COLOURS.join(", ")}`];
  const out = Object.keys(colours).filter((k) => !COLOURS.includes(k)).map((k) => `${mode}.${shown(k)}: not a colour the renderer uses`);
  for (const key of COLOURS) {
    if (!Object.hasOwn(colours, key)) out.push(`${mode}.${key}: missing`);
    else if (typeof colours[key] !== "string" || !HEX6.test(colours[key])) out.push(`${mode}.${key}: "${shown(String(colours[key]))}" must be a six-digit hex colour, like #1f2328`);
  }
  if (out.length > 0) return out;
  return PAIRS.filter(([ink, bg, least]) => contrast(colours[ink], colours[bg]) < least)
    .map(([ink, bg, least]) => `${mode}.${ink} on ${mode}.${bg}: ${(Math.floor(contrast(colours[ink], colours[bg]) * 100) / 100).toFixed(2)}:1, below ${least}:1`);
}

/** The problem with a font-family, or null: only fonts the width table covers, then optionally sans-serif. */
function fontProblem(value) {
  if (typeof value !== "string" || !FONT.test(value)) return "font-family: must be font names: letters, digits, spaces, commas, ' or -";
  const names = value.split(",").map((n) => n.trim().replace(/^'(.*)'$/, "$1"));
  const known = (name, i) => FONTS.some((f) => f.toLowerCase() === name.toLowerCase()) || (i === names.length - 1 && i > 0 && name === "sans-serif");
  const bad = names.find((name, i) => !known(name, i));
  return bad === undefined ? null : `font-family: "${shown(bad)}" isn't a font the width table covers; name ${FONTS.join(", ")}, then sans-serif`;
}

/** Reads a token file; returns { tokens } or { problems }, each naming the mode and key. */
export function loadTokens(path) {
  let text;
  let data;
  try {
    text = readFileSync(path, "utf8");
    data = JSON.parse(text);
  } catch (error) {
    return { problems: [`can't read the tokens as JSON (${shown(error.message)})`] };
  }
  if (!isObject(data)) return { problems: ["the tokens must be a JSON object"] };
  const problems = repeatedKeys(text).map((p) => p.replace(/^figure: /, ""));
  problems.push(...Object.keys(data).filter((k) => !["font-family", ...MODES].includes(k)).map((k) => `unknown key "${shown(k)}"`));
  const font = fontProblem(data["font-family"]);
  if (font) problems.push(font);
  for (const mode of MODES) problems.push(...modeProblems(data[mode], mode));
  return problems.length > 0 ? { problems } : { tokens: data };
}

const XML = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => XML[c]);
const num = (n) => String(Math.round(n * 100) / 100 + 0);

function attributes(shape, colours) {
  return Object.entries(shape).filter(([k]) => k !== "name")
    .map(([k, v]) => ` ${k}="${typeof v === "number" ? num(v) : v.startsWith("@") ? colours[v.slice(1)] : esc(v)}"`).join("");
}

/** One SVG of a checked spec in one mode's colours, as text. Text comes in reading order: top to bottom, then left
 * to right. */
export function renderSvg(spec, colours, font) {
  const { width, height, shapes, texts } = layout(spec);
  const [w, h] = [num(width), num(height)];
  const text = (t) => `  <text x="${num(t.x)}" y="${num(t.y)}" fill="${colours[t.ink]}" data-background="${colours[t.bg]}"${t.anchor ? ` text-anchor="${t.anchor}"` : ""}${t.bold ? ' font-weight="bold"' : ""}>${esc(t.text)}</text>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="figure-title" aria-describedby="figure-desc" font-family="${esc(font)}" font-size="${FONT_SIZE}" stroke-linejoin="round" data-background="${colours.background}">`,
    `  <title id="figure-title">${esc(clean(spec.title ?? spec.question))}</title>`,
    `  <desc id="figure-desc">${esc(clean(spec.alt))}</desc>`,
    `  <rect x="0" y="0" width="${w}" height="${h}" fill="${colours.background}"/>`,
    ...shapes.map((s) => `  <${s.name}${attributes(s, colours)}/>`),
    ...[...texts].sort((a, b) => a.y - b.y || a.x - b.x).map(text),
    "</svg>",
    "",
  ].join("\n");
}

/** Every problem with the registry's specs and token files; fills `specs` and `tokens`. */
function sourceProblems(registry, root, specs, tokens) {
  const problems = [];
  for (const [id, path] of Object.entries(registry.figures)) {
    const loaded = loadSpec(path);
    const found = loaded.problems ?? checkSpec(loaded.spec);
    if (found.length === 0 && loaded.spec.id !== id) found.push(`figure: the spec's id is "${shown(loaded.spec.id)}"; the registry calls it "${id}"`);
    problems.push(...found.map((p) => `${show(root, path)}: ${p}`));
    specs.set(id, loaded.spec);
  }
  for (const path of new Set(registry.destinations.map((d) => d.tokens))) {
    const loaded = loadTokens(path);
    problems.push(...(loaded.problems ?? []).map((p) => `${shown(path)}: ${p}`));
    tokens.set(path, loaded.tokens);
  }
  return problems;
}

/** Renders every output into o.bytes and checks each with check-svg.mjs in a temp folder; returns the problems. */
function renderAll(outputs, root, specs, tokens) {
  const problems = [];
  const scratch = mkdtempSync(join(tmpdir(), "figures-render-"));
  try {
    outputs.forEach((o, i) => {
      const set = tokens.get(o.tokens);
      o.bytes = Buffer.from(renderSvg(specs.get(o.id), set[o.mode], set["font-family"]), "utf8");
      const where = show(root, o.path);
      if (o.bytes.length > MAX_BYTES) return problems.push(`${where}: renders to ${o.bytes.length} bytes, over the 128 KiB limit; split the figure`);
      const file = join(scratch, `${i}.svg`);
      writeFileSync(file, o.bytes);
      problems.push(...checkSvg(file).map((p) => format(where, p)));
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return problems;
}

// The errors a write can meet on a user's disk; any other is a bug and keeps its stack trace.
const WRITE_ERRORS = new Set(["EACCES", "EBUSY", "EEXIST", "EISDIR", "ENOENT", "ENOSPC", "ENOTDIR", "EPERM", "EROFS"]);

/** Puts back what writeAll changed: new files out, old files back, temps removed. */
function undo({ placed, moved, steps }) {
  for (const s of placed) rmSync(s.path, { force: true });
  for (const s of moved) renameSync(s.old, s.path);
  for (const s of steps) rmSync(s.temp, { force: true });
}

/** Writes the set all or nothing: every SVG to a temp file beside its output, the old files aside, then the temps into
 * place, so a hard link at an output is replaced, never written through. On a failure it puts everything back and
 * returns one line; else null. */
function writeAll(outputs, root) {
  const aside = (o, end) => join(dirname(o.path), `.${basename(o.path)}.${process.pid}.${end}`);
  const steps = outputs.map((o) => ({ ...o, temp: aside(o, "tmp"), old: aside(o, "old") }));
  const done = { placed: [], moved: [], steps: [] };
  let at = "";
  try {
    for (const s of steps) {
      at = s.path;
      if (lstatSync(s.path, { throwIfNoEntry: false })?.isDirectory()) throw Object.assign(new Error("a folder"), { code: "EISDIR" });
      mkdirSync(dirname(s.path), { recursive: true });
      writeFileSync(s.temp, s.bytes, { flag: "wx" });
      done.steps.push(s);
    }
    for (const s of steps) {
      at = s.path;
      if (!lstatSync(s.path, { throwIfNoEntry: false })) continue;
      renameSync(s.path, s.old);
      done.moved.push(s);
    }
    for (const s of steps) {
      at = s.path;
      renameSync(s.temp, s.path);
      done.placed.push(s);
    }
  } catch (error) {
    undo(done);
    if (!WRITE_ERRORS.has(error.code)) throw error;
    return `${show(root, at)}: can't write it (${error.code}); no SVG was changed`;
  }
  for (const s of done.moved) rmSync(s.old, { force: true });
  return null;
}

function parseArgs(argv) {
  return argv.length === 2 && argv[0] === "--registry" ? { registry: argv[1] } : null;
}

const fail = (problems) => {
  for (const p of problems) console.error(p);
  return 1;
};

function main(argv) {
  const args = parseArgs(argv);
  if (!args) {
    console.error(USAGE);
    return 2;
  }
  const root = realpathSync(process.cwd());
  const registry = loadRegistry(args.registry, root, NEUTRAL);
  if (registry.problems) return fail(registry.problems);
  const [specs, tokens] = [new Map(), new Map()];
  const problems = sourceProblems(registry, root, specs, tokens);
  if (problems.length === 0) problems.push(...renderAll(registry.outputs, root, specs, tokens));
  if (problems.length > 0) return fail(problems);
  const failed = writeAll(registry.outputs, root);
  if (failed) return fail([failed]);
  for (const o of registry.outputs) console.log(`wrote ${show(root, o.path)}`);
  console.log(`Wrote ${registry.outputs.length} SVGs.`);
  return 0;
}

/** True when node started this file, also through a symlinked path (as in check-svg.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
