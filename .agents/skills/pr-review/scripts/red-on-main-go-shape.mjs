// Which Go AC checks a later Go run could prove (#1677), from tokens alone: it runs no `go` and evaluates nothing. Each AC
// ID gets the first reason in this list that applies. Every pattern is linear in the bytes it reads (AC-1677-14 times them).
import { isUtf8 } from "node:buffer";

export const REASONS = [
  "t.Run used as a value in this test function",
  "AC name not a plain literal",
  "AC name not unique under its parent",
  "t.Run in a loop, a closure, a helper or a function with a label or goto",
  "a test file in this folder sets up TestMain or testing.Main",
  "a test file in this folder could not be read",
  "Go may leave this file out (a build line or an OS or architecture name)",
  "the same Test name is in two test files of this folder",
  "Go AC tests aren't run yet (#1678)",
];
const [VALUE, NAME, TWICE, FLOW, HARNESS, UNREAD, LEFT_OUT, TOP, LATER] = REASONS.keys();
const MAX_DEPTH = 1_000;
export const AC_PATTERN = /AC-\d+-\d+|AC_\d+_\d+/;

// Comments, string and rune literals, words, then any other character. An opener with no end matches alone.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\/\*|"[^"\\\n]*(?:\\.[^"\\\n]*)*"|`[^`]*`|'[^'\\\n]*(?:\\.[^'\\\n]*)*'|[\w\x80-\xff]+|\S/g;
const UNENDED = new Set(["/*", '"', "`", "'"]);
const WORD = /^[A-Za-z_\x80-\xff][\w\x80-\xff]*$/;
const HEADERS = new Set(["if", "for", "switch", "select", "else"]);
const OS = new Set("aix android darwin dragonfly freebsd hurd illumos ios js linux nacl netbsd openbsd plan9 solaris wasip1 windows zos".split(" "));
const ARCH = new Set(("386 amd64 amd64p32 arm armbe arm64 arm64be loong64 mips mipsle mips64 mips64le mips64p32 mips64p32le ppc ppc64 "
  + "ppc64le riscv riscv64 s390 s390x sparc sparc64 wasm").split(" "));
const ESCAPES = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
const SPACE = /[\t\n\v\f\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/u; // the testing package's isSpace
const [OPS, COMPARE, DECLARE] = [new Set(":+-*/%&|^"), new Set("=!<>"), new Set(["var", "const", "type"])];
const hex = (n, width) => n.toString(16).padStart(width, "0");
/** A rune as strconv.QuoteRune writes it between the quotes. */
const quote = (n) => (n === 7 ? "\\a" : n === 8 ? "\\b" : n < 0x80 ? `\\x${hex(n, 2)}` : n < 0x10000 ? `\\u${hex(n, 4)}` : `\\U${hex(n, 8)}`);

/** The code's tokens and their offsets, and the comments apart. It stops at an unended comment or literal and says so. */
function tokens(text) {
  const [code, at, notes] = [[], [], []];
  for (const { 0: token, index } of text.matchAll(TOKEN)) {
    if (UNENDED.has(token)) return { code, at, notes, broken: true };
    if (token.startsWith("//") || token.startsWith("/*")) notes.push(token);
    else code.push(token), at.push(index);
  }
  return { code, at, notes, broken: false };
}

// A numeric escape (\x, \u, \U, octal) could spell an ID that the byte scan can't see.
const plain = (token = "") => token.startsWith("`") || (token.startsWith('"') && !(token.match(/\\./g) ?? []).some((e) => /[xuU0-7]/.test(e[1])));

/**
 * A plain name as the test runner spells it (Go's `rewrite`): each Go space as `_`, a control character escaped as Go
 * escapes it. Any other rune past ASCII is escaped too, printable or not, so two names Go spells alike always match
 * whatever Unicode version Go has. Null for bytes that aren't UTF-8.
 */
function goName(token) {
  const raw = token.slice(1, -1);
  const body = Buffer.from(token.startsWith("`") ? raw.replaceAll("\r", "") : raw.replace(/\\(.)/g, (_, c) => ESCAPES[c] ?? c), "latin1");
  return isUtf8(body) ? body.toString("utf8").replace(/[^!-~]/gu, (c) => (SPACE.test(c) ? "_" : quote(c.codePointAt(0)))) : null;
}

/** Go's rule for a top-level test: `Test`, or `Test` and a character that isn't lower case. */
const isTest = (name = "") => name.startsWith("Test") && (name.length === 4 || /[A-Z0-9_]/.test(name[4]));

/** Whether Go may leave the file out by its name: a leading `_` or `.`, or an OS or architecture after the first `_`. */
export function leftOut(path) {
  const file = path.slice(path.lastIndexOf("/") + 1);
  if (file.startsWith("_") || file.startsWith(".")) return true;
  const stem = file.split(".")[0];
  const parts = stem.slice(stem.indexOf("_") + 1).split("_");
  if (parts.at(-1) === "test") parts.pop();
  const [last, before] = [parts.at(-1), parts.at(-2)];
  return stem.includes("_") && (OS.has(last) || ARCH.has(last) || (OS.has(before) && ARCH.has(last)));
}

/** The names this file gives the testing package; "." is a dot import. */
function testingNames(code) {
  const names = new Set();
  for (let i = 0; i < code.length; i++) {
    if (code[i] !== "import") continue;
    let end = code[i + 1] === "(" ? code.indexOf(")", i) : i + 3;
    if (end === -1) end = code.length;
    for (let j = i + 1; j < end; j++) {
      if (code[j] !== '"testing"' && code[j] !== "`testing`") continue;
      const alias = code[j - 1];
      names.add(alias === "." || (WORD.test(alias) && alias !== "import") ? alias : "testing");
    }
    i = Math.max(i, end - 1);
  }
  return names;
}

/** Whether token `i` declares or assigns `t`: `var t`, `a, t :=`, `t =`, `t op=`, or any `t` inside a `var (` group. */
function rebinds(code, i, inGroup) {
  const [token, prev] = [code[i], code[i - 1]];
  if (token === "t") return inGroup && prev !== ".";
  const keyword = DECLARE.has(token);
  if (!keyword && (token !== "=" || COMPARE.has(prev) || code[i + 1] === "=")) return false;
  const step = keyword ? 2 : -2; // a declaration's names follow it; an assignment's come before
  for (let j = keyword ? i + 1 : i - (OPS.has(prev) ? 2 : 1); WORD.test(code[j] ?? "") && code[j - 1] !== "."; j += step) {
    if (code[j] === "t") return true;
    if (code[j + step / 2] !== ",") return false;
  }
  return false;
}

/** What a brace opens, from the token before it: a type body, a composite literal or a block of statements. */
function kindOf(prev, frame, closed, fresh) {
  if (prev === "struct" || prev === "interface") return "type";
  if (prev === "}") return closed === "type" ? "composite" : "block";
  if (prev === ")" || prev === ";") return "block";
  if (WORD.test(prev)) return frame.header ? "block" : "composite";
  if (prev === "{" || fresh) return frame.kind;
  return "composite";
}

/** A `func` token: the new top-level function, if it is one. Any func's first parameter waits for its body to open. */
function funcAt(code, i, { frames, parens, call, file }) {
  const top = frames.length === 1 && parens === 0;
  const fn = top ? { rank: LATER, names: new Map(), name: code[i + 1], test: isTest(code[i + 1]) && code[i + 2] === "(" } : null;
  if (fn?.test) file.tops.push(fn.name);
  if (fn?.test && fn.name === "TestMain") file.harness = true;
  const callback = Boolean(call) && code[i - 1] === "," && code[i - 3] === "(" && code[i - 4] === "Run" && code[i - 5] === "." && code[i - 6] === "t";
  frames.at(-1).funcs.push({ parens, top, callback, param: code[i + (code[i + 1] === "(" ? 2 : 3)] }); // its first parameter's name
  return fn;
}

/**
 * A computed name or a value mark registers where a literal can't show it, and Go registers it first, so `-run` may
 * select its body for a literal's name. It stays with its function only when that is a top-level Test that nothing
 * names, outside a func literal that takes parameters. Anywhere else it refuses the file. `marked` and `refs` let
 * the folder find a Test named from another file.
 */
function settle(file, fns, refs, mark) {
  file.refs = refs;
  file.marked = fns.filter((f) => f.hides && f.test && !f.leaks).map((f) => f.name);
  if (fns.some((f) => f.hides && (!f.test || f.leaks || refs.has(f.name)))) mark(NAME, file);
}

/**
 * One pass over the code with a stack of open braces. Each token's context is the top-level function and the
 * innermost `t.Run` call around it; reasons land on the function, the call or the whole file. A new call's parent is
 * the `t.Run` whose callback body it sits in: Go runs a call in another's arguments first, under the same parent.
 */
function analyse(text) {
  const { code, at, notes, broken } = tokens(text);
  const testing = testingNames(code);
  const file = { rank: LATER, names: new Map(), named: false, hidden: false, harness: false, tops: [], broken, notes };
  const frames = [{ kind: "block", parens: 0, funcs: [], unsafe: false, call: null, leaks: false }];
  const [calls, active, ctxs, literals, fns, refs] = [[], [], [], new Set(), [], new Set()]; // active: open t.Run calls
  let [fn, parens, closed, ctx, group, leaks] = [null, 0, null, { fn: null, call: null, inner: false }, Infinity, false];
  const mark = (rank, owner) => {
    [owner.rank, file.named] = [Math.min(owner.rank, rank), file.named || rank === NAME];
    file.hidden ||= rank <= NAME; // a name registered where no literal shows it
    if (rank <= NAME && owner !== file) [owner.hides, owner.leaks] = [true, owner.leaks || leaks];
  };
  // A `t.Run(` whose `t` is the parameter of the function around it. In a loop or a plain closure it is refused anyway.
  const runs = (k, frame) => code[k] === "t" && code[k - 1] !== "." && code[k + 1] === "." && code[k + 2] === "Run" && code[k + 3] === "("
    && (frame.unsafe || frame.param === "t");
  for (let i = 0; i < code.length; i++) {
    const [token, prev, frame, call] = [code[i], code[i - 1], frames.at(-1), active.at(-1)?.call ?? null];
    const inner = fn !== null || frames.length > 1;
    ctxs.push(ctx.fn === fn && ctx.call === call && ctx.inner === inner ? ctx : (ctx = { fn, call, inner }));
    leaks = frame.leaks;
    if (isTest(token) && prev !== "func") refs.add(token);
    const fresh = i > 0 && text.slice(at[i - 1] + prev.length, at[i]).includes("\n");
    if (fresh) while (frame.funcs.at(-1)?.parens === parens) frame.funcs.pop(); // a func type, not a literal
    if (token === "(") parens++;
    else if (token === ")") {
      parens--;
      while (frame.funcs.at(-1)?.parens > parens) frame.funcs.pop();
      while (active.at(-1)?.parens >= parens) active.pop();
      if (parens < group) group = Infinity;
    } else if (token === "{") {
      if (frames.length > MAX_DEPTH) break; // marked after the loop
      let head = null;
      if (prev !== "struct" && prev !== "interface") while (frame.funcs.at(-1)?.parens === parens) head = frame.funcs.pop();
      const kind = head ? "block" : kindOf(prev, frame, closed, fresh);
      const literal = Boolean(head && !head.top && !head.callback); // a func literal that isn't a t.Run callback
      const unsafe = frame.unsafe || frame.loop || literal;
      if (kind === "block" && !head) frame.header = frame.loop = false;
      frames.push({ kind, parens, funcs: [], unsafe, body: head?.top, param: head ? head.param : frame.param,
        call: head?.callback ? call : frame.call, leaks: frame.leaks || (literal && WORD.test(head.param)) });
    } else if (token === "}" && frames.length > 1) {
      const gone = frames.pop();
      [closed, parens] = [gone.kind, gone.parens];
      while (active.at(-1)?.parens >= parens) active.pop();
      if (gone.body) fn = null;
    } else if (HEADERS.has(token)) [frame.header, frame.loop] = [true, frame.loop || token === "for"];
    else if (token === "goto") mark(FLOW, fn ?? file);
    else if (token === "func") {
      const made = funcAt(code, i, { frames, parens, call, file });
      if (made) fns.push((fn = made));
    }
    if (fn && DECLARE.has(token) && code[i + 1] === "(") group = parens + 1;
    if (fn && rebinds(code, i, parens >= group)) mark(VALUE, fn);
    if (token === "Run" && !runs(i - 2, frame)) mark(VALUE, fn ?? file);
    if ((token === "Main" || token === "MainStart") && (prev === "." ? testing.has(code[i - 2]) : testing.has("."))) file.harness = true;
    if (/^(?:Test|Fuzz)[\w\x80-\xff]*?AC_?\d+_\d+/.test(token)) mark(NAME, fn ?? file);
    const label = code[i + 1] === ":" && code[i + 2] !== "=" && WORD.test(token) && token !== "default";
    if (label && frames.length > 1 && frame.kind === "block" && (fresh || prev === "{" || prev === "}" || prev === ";")) mark(FLOW, fn ?? file);
    if (runs(i, frame)) {
      const run = { rank: fn?.test && !frame.unsafe ? LATER : FLOW, parent: frame.call, names: new Map() };
      const name = code[i + 4];
      const key = plain(name) && (code[i + 5] === "," || code[i + 5] === ")") ? goName(name) : null;
      if (key === null) mark(NAME, fn ?? file);
      else {
        // Go splits a full name on `/`, so a name holding one may meet a nested subtest: compare its first part, refuse it.
        const [siblings, part] = [(frame.call ?? fn ?? file).names, key.split("/")[0]];
        const first = siblings.get(part);
        if (first) mark(TWICE, first), mark(TWICE, run);
        else siblings.set(part, run);
        if (part !== key) mark(TWICE, run);
        literals.add(i + 4);
      }
      calls.push(run);
      active.push({ call: run, parens });
    }
  }
  if (frames.length > MAX_DEPTH) mark(FLOW, file);
  settle(file, fns, refs, mark);
  for (const run of calls) run.best = Math.min(run.rank, run.parent?.best ?? LATER); // parents come first
  return { at, code, ctxs, file, literals };
}

/** Main's rule (#1214), unchanged: whether a name is not one plain literal, `t.Run`'s first argument or a test function's. */
function hasUnclearName(code) {
  return code.some((token, i) => {
    if (/^(?:Test|Fuzz)[\w\x80-\xff]*?AC_?\d+_\d+/.test(token)) return true;
    if (token !== "t" || code[i + 1] !== "." || code[i + 2] !== "Run" || code[i + 3] !== "(") return false;
    return !plain(code[i + 4]) || (code[i + 5] !== "," && code[i + 5] !== ")");
  });
}

/** Main's row for the file, by main's own scan over all its tokens. Its generic reason is AC-1677-9's, naming #1678. */
function mainRow(text, code, broken) {
  const ids = [...new Set(text.match(/AC-\d+-\d+/g))].join(", ") || "—";
  if (AC_PATTERN.test(text) && hasUnclearName(code)) return { ids, reason: REASONS[NAME] };
  if (ids !== "—") return { ids, reason: REASONS[LATER] };
  return broken ? { ids, reason: "Go file could not be parsed" } : null;
}

/** What one test file tells about its folder: a harness, its top-level test names, and a name it may hide (`settle`). */
export const facts = (text) => analyse(text).file;

/** Adds one file's facts to its folder's: a name hidden in any test file of a folder may select a body in another. */
export function addFacts(folder, found) {
  folder.unread ||= Boolean(found.unread);
  folder.harness ||= Boolean(found.harness);
  for (const top of found.tops) folder.tops.set(top, (folder.tops.get(top) ?? 0) + 1);
  const [refs, marked] = [[...(found.refs ?? [])], found.marked ?? []];
  for (const name of refs) folder.refs.add(name);
  for (const name of marked) folder.marked.add(name);
  // Each file is checked against all before it and itself, so every pair is seen once, in linear time.
  folder.hidden ||= found.rank <= NAME || refs.some((name) => folder.marked.has(name)) || marked.some((name) => folder.refs.has(name));
}

/**
 * The rows for one changed test file: `[{ ids, reason }]`, IDs in source order. IDs are only the literal bytes, never
 * worked out. `folder` holds what every test file of its folder at the head says: { harness, unread, tops, hidden }.
 */
export function scan(text, path, folder) {
  const { at, code, ctxs, file, literals } = analyse(text);
  const build = file.notes.some((note) => note.startsWith("//go:build") || /^\/\/ *\+build/.test(note));
  const base = Math.min(file.rank, folder.hidden ? NAME : LATER, folder.harness ? HARNESS : LATER, folder.unread ? UNREAD : LATER,
    build || leftOut(path) ? LEFT_OUT : LATER);
  const rankOf = ({ fn, call } = {}) => Math.min(base, fn?.rank ?? LATER, fn?.test && folder.tops.get(fn.name) > 1 ? TOP : LATER, call?.best ?? LATER);
  // Only an ID in the plain name of an accepted t.Run can be "not run yet". In code anywhere else (a helper's argument, a
  // table, a variable) it is refused; in a comment, or outside any function, it gets main's verdict for the file.
  const loose = file.hidden ? NAME : LATER;
  const ranks = new Map();
  let t = 0;
  for (const { 0: id, index } of text.matchAll(/AC-\d+-\d+/g)) {
    while (t + 1 < ctxs.length && at[t + 1] <= index) t++;
    const inCode = at[t] <= index && index < at[t] + code[t].length;
    const own = !inCode ? loose : literals.has(t) ? LATER : ctxs[t].inner ? NAME : loose;
    ranks.set(id, Math.min(rankOf(ctxs[t]), own, ranks.get(id) ?? LATER));
  }
  const groups = new Map();
  for (const [id, rank] of ranks) (groups.get(rank) ?? groups.set(rank, []).get(rank)).push(id);
  const rows = [...groups].map(([rank, ids]) => ({ ids: ids.join(", "), reason: REASONS[rank] }));
  // A name no literal shows (a computed one, or one behind a value mark) keeps main's row unless a row already refuses as hard.
  const unnamed = file.named || (file.hidden && !groups.has(VALUE));
  if (unnamed && !groups.has(NAME) && AC_PATTERN.test(text)) rows.push({ ids: "—", reason: REASONS[NAME] });
  if (!rows.length && file.broken) rows.push({ ids: "—", reason: "Go file could not be parsed" });
  // Main's row is the floor (change 5). Its generic row is met already: each of its IDs has a row above, at that reason or
  // a refusal before it. Any other row of main's is kept as main prints it, whatever the shape rules found.
  const floor = mainRow(text, code, file.broken);
  if (floor && floor.reason !== REASONS[LATER] && !rows.some((row) => row.ids === floor.ids && row.reason === floor.reason)) rows.push(floor);
  return rows;
}
