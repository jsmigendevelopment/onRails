// Checks an SVG before it ships in a README, a post or a page (#1115). A fail-closed allow-list: only the elements
// and attributes below pass, every value must fit its form, and the file never makes the script fetch a URL or
// resolve an entity. It also checks the size, the <title>, unique IDs, shapes inside the viewBox and text contrast.
//   node .agents/skills/figures/scripts/check-svg.mjs <file.svg>...
// Prints "<file>:<line> <element>: <problem>" per problem and exits 1 when there is any, 2 on a usage error, else 0.
// Dependency-free, Node 22+. The rules are in ../references/spec.md.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { shown } from "./check-spec.mjs";
import { MAX_PROBLEMS, ScanError, Scanner } from "./svg-scan.mjs";
import { contrast, isColour, length, numbers, shapePoints } from "./svg-values.mjs";

export const MAX_BYTES = 128 * 1024;
const SVG_NS = "http://www.w3.org/2000/svg";
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const PAINT = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin"];
const FONT = ["font-family", "font-size", "font-weight", "text-anchor"];
const SHAPES = { rect: ["x", "y", "width", "height", "rx", "ry"], circle: ["cx", "cy", "r"], line: ["x1", "y1", "x2", "y2"], polyline: ["points"], polygon: ["points"], path: ["d"] };
const ALLOWED = {
  svg: ["xmlns", "viewBox", "width", "height", "role", "aria-labelledby", "aria-describedby", "data-background", ...PAINT, ...FONT],
  title: [],
  desc: [],
  g: ["data-background", ...PAINT, ...FONT],
  text: ["x", "y", "data-background", ...PAINT, ...FONT],
  ...Object.fromEntries(Object.entries(SHAPES).map(([name, own]) => [name, [...own, ...PAINT]])),
};
const TEXT_HOLDERS = new Set(["title", "desc", "text"]);
// A Map, so an element named like an Object property (constructor, __proto__) finds no reason.
const WHY_ELEMENT = new Map([
  ["script", "it runs code"], ["foreignObject", "it embeds HTML"], ["image", "it loads a file or URL"], ["use", "it copies content from a link"],
  ["style", "a stylesheet can load URLs and hide text"], ["animate", "animation"], ["set", "animation"], ["animateMotion", "animation"],
  ["animateTransform", "animation"], ["a", "a link"], ["iframe", "it embeds a page"],
]);
// How far a stroke can reach past a point, in half stroke widths: a miter join up to the miter limit (4, the default,
// which no file can change), a square cap by its corner (the square root of 2).
const MITER_LIMIT = 4;
const INHERITED = ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "data-background"];
const ENUMS = {
  role: ["img"], "stroke-linecap": ["butt", "round", "square"], "stroke-linejoin": ["miter", "round", "bevel"],
  "text-anchor": ["start", "middle", "end"], "font-weight": ["normal", "bold", "100", "200", "300", "400", "500", "600", "700", "800", "900"],
};
const NUMERIC = new Set(["x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2", "stroke-width", "font-size"]);

/** Why an attribute isn't allowed, for the names that are known to be dangerous. */
function whyAttribute(name) {
  if (/^on/i.test(name)) return "an event handler runs code";
  if (/(^|:)href$/i.test(name)) return "a link can point outside the file";
  if (name.includes(":") || name === "xmlns") return "a namespace or xml: attribute";
  if (name === "style") return "inline style can load URLs";
  return "not on the allowed list";
}

/** The problem with one allowed attribute's value, or null. */
function valueProblem(el, { name, value }) {
  if (name === "id") return ID.test(value) ? null : "must be a letter, then letters, digits, _ or -, up to 64";
  if (name === "xmlns") return value === SVG_NS ? null : `must be ${SVG_NS}`;
  if (name === "viewBox") {
    const v = numbers(value);
    return v && v.length === 4 && v[2] > 0 && v[3] > 0 ? null : "must be four numbers, with a width and height above 0";
  }
  if (Object.hasOwn(ENUMS, name)) return ENUMS[name].includes(value) ? null : `must be one of ${ENUMS[name].join(", ")}`;
  if (name === "fill" || name === "stroke") return value === "none" || isColour(value) ? null : "must be a #rgb or #rrggbb colour, or none";
  if (name === "data-background") return isColour(value) ? null : "must be a #rgb or #rrggbb colour";
  if (name === "font-family") return /^[A-Za-z0-9 ,'-]{1,100}$/.test(value) ? null : "must be font names: letters, digits, spaces, commas, ' or -";
  if (name === "aria-labelledby" || name === "aria-describedby") return ID.test(value) ? null : "must name one ID";
  if (name === "points") return numbers(value) ? null : "must be numbers";
  if (name === "stroke-dasharray") return value === "none" || numbers(value)?.every((n) => n >= 0) ? null : "must be numbers of 0 or more, or none";
  if (name === "d") return null; // Checked with the shape's bounds.
  if (name === "stroke-width" && length(value) < 0) return "must be 0 or more";
  if (NUMERIC.has(name)) return Number.isNaN(length(value)) ? "must be a number, with px or no unit" : null;
  return "has no value check";
}

/** Allow-list problems for one element and its attributes. */
function elementProblems(el, depth, report) {
  if (!Object.hasOwn(ALLOWED, el.name)) {
    const why = WHY_ELEMENT.get(el.name) ?? (el.name.includes(":") ? "a namespaced element" : "not on the allowed list");
    return report(el.line, el.name, `element not allowed (${why})`);
  }
  if (el.name === "svg" && depth > 0) report(el.line, "svg", "a nested <svg> is not allowed");
  if (el.name !== "svg" && depth === 0) report(el.line, el.name, "the root element must be <svg>");
  for (const attr of el.attrs) {
    if (!ALLOWED[el.name].includes(attr.name) && attr.name !== "id") {
      report(attr.line, el.name, `attribute "${attr.name}" not allowed (${whyAttribute(attr.name)})`);
      continue;
    }
    const problem = valueProblem(el, attr);
    if (problem) report(attr.line, el.name, `${attr.name} ${problem}`);
  }
  if (TEXT_HOLDERS.has(el.name) && el.children.length > 0) report(el.children[0].line, el.name, `<${el.children[0].name}> inside <${el.name}>; it holds text only`);
  if (!TEXT_HOLDERS.has(el.name) && /\S/.test(el.text)) report(el.textLines.find(Boolean) ?? el.line, el.name, `text outside <title>, <desc> or <text>`);
}

/** An element's attributes as a lookup with no prototype, so no attribute name reads an Object property. */
const attributes = (el) => Object.assign(Object.create(null), Object.fromEntries(el.attrs.map((a) => [a.name, a.value])));

/** Calls fn(el, depth, inherited) for every element, depth first, with the paint and background each one inherits. */
function walk(el, fn, depth = 0, inherited = Object.create(null)) {
  const own = attributes(el);
  const here = Object.assign(Object.create(null), inherited);
  for (const key of INHERITED) if (key in own) here[key] = own[key];
  fn(el, depth, here, own);
  for (const child of el.children) walk(child, fn, depth + 1, here);
}

/** Problems with the root's title, description and the ARIA references to them. */
function nameProblems(root, report) {
  const own = attributes(root);
  const title = root.children.find((c) => c.name === "title");
  if (!title) return report(root.line, "svg", "no <title>; add one as a child of <svg>, with an id the svg names in aria-labelledby");
  if (!/\S/.test(title.text)) report(title.line, "title", "the title is empty");
  if (!title.attrs.some((a) => a.name === "id") || own["aria-labelledby"] !== title.attrs.find((a) => a.name === "id").value) {
    report(root.line, "svg", "aria-labelledby must name the <title>'s id");
  }
  const desc = root.children.find((c) => c.name === "desc");
  const descId = desc?.attrs.find((a) => a.name === "id")?.value;
  if (desc && own["aria-describedby"] !== descId) report(root.line, "svg", "aria-describedby must name the <desc>'s id");
  if (!desc && own["aria-describedby"] !== undefined) report(root.line, "svg", "aria-describedby names no <desc>");
}

/** Duplicate IDs, shapes outside the viewBox and text below 4.5:1 against its declared background. */
function drawingProblems(root, report) {
  const box = numbers(root.attrs.find((a) => a.name === "viewBox")?.value ?? "");
  if (!box || box.length !== 4) report(root.line, "svg", "no valid viewBox");
  const ids = new Map();
  walk(root, (el, depth, paint, own) => {
    if (own.id !== undefined) {
      if (ids.has(own.id)) report(el.line, el.name, `duplicate ID "${own.id}", first on line ${ids.get(own.id)}`);
      else ids.set(own.id, el.line);
    }
    if (box?.length === 4 && (Object.hasOwn(SHAPES, el.name) || el.name === "text")) boundsProblem(el, own, paint, box, report);
    if (el.name === "text") contrastProblem(el, paint, report);
  });
}

function boundsProblem(el, own, paint, [bx, by, bw, bh], report) {
  const parsed = Object.create(null);
  for (const key of SHAPES[el.name] ?? ["x", "y"]) if (key in own) parsed[key] = key === "points" ? numbers(own.points) ?? [] : key === "d" ? own.d : length(own[key]);
  const { points, problem } = shapePoints(el.name, parsed);
  if (problem) return report(el.line, el.name, problem);
  const margin = strokeMargin(el.name, paint);
  // A negative width would shrink the margin and let a shape past the edge, so it fails closed like a NaN.
  if (!(margin >= 0)) return report(el.line, el.name, "a stroke-width that isn't a number of 0 or more");
  const out = points.find(([x, y]) => x - margin < bx || y - margin < by || x + margin > bx + bw || y + margin > by + bh);
  if (out) report(el.line, el.name, `the shape reaches (${out[0]}, ${out[1]}), outside the viewBox ${bx} ${by} ${bw} ${bh}`);
}

/** How far the stroke reaches past the shape's points on either axis: half its width, more for miter joins on shapes
 * with corners and for square caps on open shapes. A rect's corners stay within half the width on each axis. */
function strokeMargin(name, paint) {
  if (name === "text" || paint.stroke === undefined || paint.stroke === "none") return 0;
  const half = length(paint["stroke-width"] ?? "1") / 2;
  const join = ["polyline", "polygon", "path"].includes(name) && (paint["stroke-linejoin"] ?? "miter") === "miter" ? MITER_LIMIT : 1;
  const cap = ["line", "polyline", "path"].includes(name) && paint["stroke-linecap"] === "square" ? Math.SQRT2 : 1;
  return half * Math.max(join, cap);
}

/** A problem when ink is below 4.5:1 on the background, with both colours and the ratio rounded down. */
function inkProblem(el, what, ink, background, report) {
  const ratio = contrast(ink, background);
  if (ratio < 4.5) report(el.line, "text", `${what} ${ink} on background ${background} is ${(Math.floor(ratio * 100) / 100).toFixed(2)}:1, below 4.5:1`);
}

function contrastProblem(el, paint, report) {
  const fill = paint.fill ?? "#000000";
  const background = paint["data-background"];
  if (!background) return report(el.line, "text", "no declared background; set data-background on the svg, a g or the text");
  if (fill === "none") return report(el.line, "text", "text with fill none can't be read");
  inkProblem(el, "fill", fill, background, report);
  // A stroke draws over the letters, so it is held to the same ratio.
  if (paint.stroke !== undefined && paint.stroke !== "none") inkProblem(el, "stroke", paint.stroke, background, report);
}

/** The source as text, or a problem: over the size limit, not UTF-8, a byte-order mark, or control characters. */
function readSource(path) {
  const size = statSync(path).size;
  if (size > MAX_BYTES) return { problem: `${size} bytes, over the 128 KiB (${MAX_BYTES}-byte) limit` };
  const bytes = readFileSync(path);
  if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0xff && bytes[1] === 0xfe) || bytes.includes(0)) return { problem: "UTF-16 or a NUL byte; save the file as UTF-8" };
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { problem: "starts with a byte-order mark; save it as UTF-8 without one" };
  let src;
  try {
    src = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { problem: "not valid UTF-8" };
  }
  const control = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.exec(src);
  return control ? { problem: `a control character on line ${src.slice(0, control.index).split("\n").length}` } : { src };
}

/** Every problem with one SVG file, as { line, where, message }; line is 0 for the whole file. */
export function checkSvg(path) {
  const read = readSource(path);
  if (read.problem) return [{ line: 0, where: "", message: read.problem }];
  const scanner = new Scanner(read.src);
  const problems = [];
  // After MAX_PROBLEMS the rest are dropped with one line that says so, so a hostile file can't flood the output.
  let dropped = false;
  const report = (line, where, message) => {
    if (problems.length < MAX_PROBLEMS) problems.push({ line, where, message });
    else dropped = true;
  };
  let roots;
  try {
    roots = scanner.scan();
  } catch (error) {
    if (!(error instanceof ScanError)) throw error;
    return scanner.problems.concat({ line: error.line, where: "", message: error.message });
  }
  for (const p of scanner.problems) report(p.line, p.where, p.message);
  if (roots.length !== 1) return [...problems, { line: 0, where: "", message: roots.length === 0 ? "no <svg> element" : "more than one root element" }];
  walk(roots[0], (el, depth) => elementProblems(el, depth, report));
  if (roots[0].name === "svg") {
    nameProblems(roots[0], report);
    drawingProblems(roots[0], report);
  }
  problems.sort((a, b) => a.line - b.line);
  return dropped ? problems.concat({ line: 0, where: "", message: `more than ${MAX_PROBLEMS} problems; fix these first` }) : problems;
}

/** One problem as a line of output, with hidden characters shown as code points. */
export function format(path, { line, where, message }) {
  return shown(`${path}${line ? `:${line}` : ""} ${where ? `${where}: ` : ""}${message}`);
}

function main(argv) {
  if (argv.length === 0 || argv.some((a) => a.startsWith("--"))) {
    console.error("Usage: check-svg.mjs <file.svg>...");
    return 2;
  }
  let failed = false;
  for (const path of argv) {
    let problems;
    try {
      problems = checkSvg(path);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "EISDIR" && error.code !== "EACCES") throw error;
      problems = [{ line: 0, where: "", message: `can't read the file (${error.code})` }];
    }
    for (const p of problems) console.log(format(path, p));
    failed ||= problems.length > 0;
  }
  return failed ? 1 : 0;
}

/** True when node started this file, also through a symlinked path (as in check-prose.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
