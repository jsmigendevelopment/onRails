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

/** Every end and control point a path visits, absolute; or a problem. Curves stay inside their control points. */
export function pathPoints(d) {
  const { tokens, problem } = pathTokens(d);
  if (problem) return { problem };
  const points = [];
  let [x, y, sx, sy] = [0, 0, 0, 0];
  for (const [cmd, args] of tokens) {
    const upper = cmd.toUpperCase();
    const size = PARAMS[upper];
    if (size === 0 ? args.length > 0 : args.length === 0 || args.length % size !== 0) return { problem: `path command "${cmd}" has ${args.length} numbers` };
    if (size === 0) {
      [x, y] = [sx, sy];
      continue;
    }
    const rel = cmd !== upper;
    for (let i = 0; i < args.length; i += size) {
      const group = args.slice(i, i + size);
      if (upper === "H") x = rel ? x + group[0] : group[0];
      else if (upper === "V") y = rel ? y + group[0] : group[0];
      else {
        for (let j = 0; j < size; j += 2) points.push([rel ? x + group[j] : group[j], rel ? y + group[j + 1] : group[j + 1]]);
        [x, y] = points.at(-1);
      }
      if (upper === "H" || upper === "V") points.push([x, y]);
      if (upper === "M" && i === 0) [sx, sy] = [x, y];
    }
  }
  return { points };
}

/** The points a shape covers, from its resolved attributes; or a problem. Text counts by its anchor point. */
export function shapePoints(name, a) {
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
