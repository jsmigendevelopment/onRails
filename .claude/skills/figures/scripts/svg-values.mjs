// Value checks for check-svg.mjs (#1115): numbers, colours, point lists and path data, the points a shape covers,
// and the WCAG contrast ratio. Each check returns null when the value is fine, else a short problem.

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const LIMIT = 1e6;
const MAX_TEXT = 64;

/** A finite number within +/-1e6, or NaN. */
export function num(raw) {
  if (typeof raw !== "string" || raw.length > MAX_TEXT || !NUMBER.test(raw)) return NaN;
  const value = Number(raw);
  return Math.abs(value) <= LIMIT ? value : NaN;
}

/** A length: a number with an optional px unit, or NaN. Every length attribute goes through this one function. */
export function length(raw) {
  return typeof raw === "string" && raw.endsWith("px") ? num(raw.slice(0, -2)) : num(raw);
}

/** The numbers in a list separated by spaces or commas, or null when one isn't a number. */
export function numbers(raw) {
  const parts = raw.trim() === "" ? [] : raw.trim().split(/[\s,]+/);
  const values = parts.map(num);
  return values.some(Number.isNaN) ? null : values;
}

/** True for a #rgb or #rrggbb colour. */
export const isColour = (raw) => HEX.test(raw);

/** A colour as [r, g, b] in 0..255. */
function rgb(hex) {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join("") : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG 2 contrast ratio of two hex colours, from 1 to 21. */
export function contrast(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const PARAMS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 };
const TOKEN = /([A-Za-z])|([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|([\s,]+)|(.)/gy;

/** Path data as [command, numbers] pairs, or a problem. Arcs are refused: their bounds need more than their points. */
function pathTokens(d) {
  const out = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(d); m; m = TOKEN.exec(d)) {
    if (m[1]) {
      if (!Object.hasOwn(PARAMS, m[1].toUpperCase())) return { problem: `path command "${m[1]}" is not supported${/a/i.test(m[1]) ? "; draw arcs as a circle or a rect with rx" : ""}` };
      out.push([m[1], []]);
    } else if (m[2]) {
      if (out.length === 0) return { problem: "path data must start with a command" };
      const value = num(m[2]);
      if (Number.isNaN(value)) return { problem: `path number "${m[2].slice(0, 20)}" is out of range` };
      out.at(-1)[1].push(value);
    } else if (m[4]) return { problem: `path data has "${m[4]}"` };
  }
  return out.length > 0 && out[0][0].toUpperCase() === "M" ? { tokens: out } : { problem: "path data must start with M" };
}

/** The first control point of S/s or T/t: the last one reflected through the current point when the command before was
 * of the same kind (C or S, Q or T), else the current point itself. */
function reflected(prev, kinds, last, x, y) {
  return last && kinds.includes(prev) ? [2 * x - last[0], 2 * y - last[1]] : [x, y];
}

/** Every end and control point a path visits, absolute, reflected control points of S and T included; or a problem.
 * A curve stays inside its control points, so these bound the whole path. */
export function pathPoints(d) {
  const { tokens, problem } = pathTokens(d);
  if (problem) return { problem };
  const points = [];
  let [x, y, sx, sy, prev, last] = [0, 0, 0, 0, "", null];
  for (const [cmd, args] of tokens) {
    const upper = cmd.toUpperCase();
    const size = PARAMS[upper];
    if (size === 0 ? args.length > 0 : args.length === 0 || args.length % size !== 0) return { problem: `path command "${cmd}" has ${args.length} numbers` };
    if (size === 0) [x, y, prev, last] = [sx, sy, "Z", null];
    const rel = cmd !== upper;
    for (let i = 0; i < args.length; i += size) {
      const g = args.slice(i, i + size);
      const at = (j) => [rel ? x + g[j] : g[j], rel ? y + g[j + 1] : g[j + 1]];
      let given = [];
      if (upper === "H") given = [[rel ? x + g[0] : g[0], y]];
      else if (upper === "V") given = [[x, rel ? y + g[0] : g[0]]];
      else for (let j = 0; j < size; j += 2) given.push(at(j));
      const mirror = upper === "S" ? reflected(prev, "CS", last, x, y) : upper === "T" ? reflected(prev, "QT", last, x, y) : null;
      if (mirror) points.push(mirror);
      points.push(...given);
      // The control point the next S or T reflects: the last one before the end point, or the mirrored one for T.
      last = upper === "T" ? mirror : "CSQ".includes(upper) ? given.at(-2) : null;
      [x, y] = given.at(-1);
      if (upper === "M" && i === 0) [sx, sy] = [x, y];
      prev = upper;
    }
  }
  return { points };
}

/** The points a shape covers, from its resolved attributes; or a problem. Text counts by its anchor point. */
export function shapePoints(name, a) {
  // Fail closed: a value that didn't parse must refuse the shape, never skip a comparison.
  if (Object.values(a).some((v) => typeof v === "number" && Number.isNaN(v))) return { problem: "a length that isn't a number" };
  if (name === "rect") {
    const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => a[k] ?? 0);
    return w < 0 || h < 0 ? { problem: "a negative width or height" } : { points: [[x, y], [x + w, y + h]] };
  }
  if (name === "circle") {
    const [cx, cy, r] = ["cx", "cy", "r"].map((k) => a[k] ?? 0);
    return r < 0 ? { problem: "a negative r" } : { points: [[cx - r, cy - r], [cx + r, cy + r]] };
  }
  if (name === "line") return { points: [[a.x1 ?? 0, a.y1 ?? 0], [a.x2 ?? 0, a.y2 ?? 0]] };
  if (name === "text") return { points: [[a.x ?? 0, a.y ?? 0]] };
  if (name === "path") return a.d === undefined ? { points: [] } : pathPoints(a.d);
  const list = a.points ?? [];
  if (list.length % 2 !== 0) return { problem: "\"points\" has an odd count of numbers" };
  const points = [];
  for (let i = 0; i < list.length; i += 2) points.push([list[i], list[i + 1]]);
  return { points };
}
