// What's true about the process registry's records (procs.mjs): who is asking, and for each record whether
// it's alive, whose it is and whether it's stale. Also the shell reader of the PreToolUse guard (#842). No dependencies.
// The master copy is scripts/procs-records.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.
import { randomBytes } from "node:crypto";
import { load, registries, update } from "./procs-store.mjs";

export const MINUTE = 60_000;
export const SCRIPT = "node .agents/skills/ask/scripts/procs.mjs";
export const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

// The agent's own program, run directly or by node. Only a program name counts: a path in a shell's
// command line, such as .claude/worktrees/..., is not the agent.
const AGENT = /^(claude|codex)(\.exe|\.c?js|\.mjs)?$/i;
// A program's file name, from a Linux, macOS or Windows path, quoted or not.
const program = (token) => token.replace(/"/g, "").split(/[\\/]/).pop();
export const isAgent = (args = "") => args.split(/\s+/).slice(0, 2).some((t) => AGENT.test(program(t)))
  || /@anthropic-ai[\\/]claude-code[\\/]|@openai[\\/]codex[\\/]/.test(args);

/** The agent's own process: CLAUDE_PID, or the first claude or codex among this script's parents. */
export function findAgent(sys) {
  const claimed = Number(sys.env.CLAUDE_PID);
  if (Number.isInteger(claimed) && claimed > 1) return claimed;
  const rows = new Map((sys.table() ?? []).map((r) => [r.pid, r]));
  for (let pid = sys.parentPid, i = 0; i < 10 && rows.has(pid); i++, pid = rows.get(pid).ppid) {
    if (isAgent(rows.get(pid).args)) return pid;
  }
  return null;
}

/** Who is asking: the session, the agent's process with its start time (or null) and a label for the list. */
export function whoAmI(sys, { owner, session } = {}) {
  const id = owner || session || sys.env.CLAUDE_CODE_SESSION_ID || null;
  const pid = findAgent(sys);
  const start = pid ? sys.info([pid])?.get(pid)?.start : null;
  const agent = pid && start ? { pid, start } : null;
  return { session: id, agent, label: sys.env.ONRAILS_THREAD || id?.slice(0, 8) || (pid ? `pid ${pid}` : "unknown") };
}

/** The same process: a recorded start time that matches the live one. No start recorded never matches. */
export const sameStart = (want, have) => typeof want === "string" && want !== "" && have?.start === want;
// Session ids decide when both sides have one: one app process can host many sessions. Else the agent's process does.
const isMine = (r, me) => (me.session && r.session ? r.session === me.session
  : Boolean(me.agent && r.agent?.pid === me.agent.pid && r.agent?.start === me.agent.start));
export const past = (when, now) => Boolean(when) && Date.parse(when) <= now;
export const livePids = (recs) => recs.flatMap((r) => [r.pid, r.agent?.pid]).filter(Number.isInteger);

/** Each record with what's true now: alive, its owner's state, mine, and why it's stale (or null). */
export function inspect(recs, live, me, now) {
  return recs.map((r) => {
    const p = live.get(r.pid);
    const alive = Number.isInteger(r.pid) && r.pid > 1 && sameStart(r.start, p);
    const owner = !r.agent?.start ? "unknown" : sameStart(r.agent.start, live.get(r.agent.pid)) ? "alive" : "gone";
    const stale = !alive ? null : owner === "gone" ? "its owner session is gone" : past(r.deadline, now) ? `past its time (${r.until})`
      : r.state === "paused" && past(r.pausedUntil, now) ? "its pause ran out" : null;
    return { ...r, alive, owner, stale, mine: isMine(r, me), cpu: p?.cpu, mem: p?.mem };
  });
}

/**
 * Reads every registry and inspects its live records. null: can't read processes.
 * Only with prune (stop and the session hooks) does it drop the records of processes that have exited:
 * list and doctor never write.
 */
export function survey(sys, dir, me, { prune = false } = {}) {
  const all = registries(sys, dir).map((path) => ({ path, recs: load(path, sys) }));
  const live = sys.info(all.flatMap((x) => livePids(x.recs)));
  if (!live) return null;
  return all.flatMap(({ path, recs }) => {
    const seen = inspect(recs, live, me, sys.now());
    const gone = new Set(seen.filter((r) => !r.alive).map((r) => r.id));
    if (prune && gone.size) update(sys, path, (now) => now.filter((r) => !gone.has(r.id)));
    return seen.filter((r) => r.alive).map((r) => ({ ...r, path }));
  });
}

export function newRecord(sys, me, flags, fields) {
  return {
    id: fields.id, kind: fields.kind ?? "process", pid: fields.pid, group: fields.group, start: fields.start,
    command: fields.command, why: flags.why, until: flags.until, deadline: flags.for ? iso(sys.now() + Number(flags.for) * MINUTE) : null,
    state: "running", pausedUntil: null, session: me.session, agent: me.agent, label: me.label, startedAt: iso(sys.now()), cwd: sys.cwd, log: fields.log ?? null,
  };
}

/** True for an id shaped exactly as newId makes it. Only such ids go on a command line (#174). */
export const isId = (id) => typeof id === "string" && /^p[0-9a-f]{4}$/.test(id);

export function newId(sys, path) {
  const taken = new Set(load(path, sys).map((r) => r.id));
  for (;;) { const id = `p${randomBytes(2).toString("hex")}`; if (!taken.has(id)) return id; }
}

/** A process's command line as a list shows it: the program and its first word, each cut to its file name or before any `=`, then an ellipsis. Arguments can carry a token (rule 9). */
export function outline(args) {
  const word = (w) => (w.includes("=") ? `${w.slice(0, w.indexOf("="))}=\u2026` : base(w));
  const [program, first, ...more] = String(args ?? "").trim().split(/\s+/);
  return `${word(program)}${first ? ` ${word(first)}` : ""}${more.length ? " \u2026" : ""}`;
}

export function age(ms) {
  const m = Math.max(0, Math.floor(ms / MINUTE)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}

// The shell reader of the PreToolUse guard (#842): the words of a Bash command and its command words, found the way a shell
// finds them, so the classifier in procs-stop.mjs never mistakes an argument for a command.
/**
 * The shell words of text, as { words, op } segments: op is what ended the segment ("&" means it was backgrounded). A segment that
 * opens a heredoc also has heredoc: true, and one bash may split otherwise than this reader has unsure: the index of the first
 * word where it may (#1961).
 */
export function segments(text) {
  const out = [];
  // What the word being read needs, kept as it grows: reading it back with a regex on `cur` would flatten the string
  // each time, and one long word (`x<<x<<x<<...`) would take quadratic time (#844): lead is its first character, digits
  // whether it is all digits so far (a file descriptor such as the 2 of `2>`), last its last character (bare: not quoted),
  // literal where its first quoted or escaped character sits, depth how many unquoted `${` or `$[` it left open, and tick
  // whether it holds an odd number of unquoted backticks.
  let words = [], cur = "", size = 0, lead = "", digits = true, last = "", has = false, heredocs = [], waiting = null, here = false;
  let unsure, bare = false, literal = -1, depth = 0, tick = false;
  const add = (s, quoted = false) => {
    if (quoted && literal < 0) literal = size;
    if (s) {
      if (!size) lead = s[0];
      digits = digits && /^\d*$/.test(s);
      last = s[s.length - 1];
      bare = !quoted;
      size += s.length;
      cur += s;
    }
    has = true;
  };
  // A word that opens a heredoc (`<<EOF`, `<<-EOF`, or `<<` then the marker) is never an argument.
  const push = () => {
    if (!has) return;
    const word = cur, open = /^\d*<<(-?)(.*)$/s.exec(word), opener = open && !word.includes("<<<");
    // Bash reads a quoted or escaped character in an operator (`'>'`, `2<'<'`, `<<'-'`) as a plain word's, takes an empty quoted
    // target with it (`<<''`), and an expansion or a backtick left open goes on into the next word: past here, bash may split the
    // words otherwise (pr-security 7658231908). So it may where a here-doc opener's joined end marker holds another operator
    // (`<<x> y`), which bash reads as a second redirect (code review 7658151512).
    const op = literal < 0 ? 0 : OPERATOR.exec(word)?.[0].length ?? 0;
    if (depth || tick || (op && (literal < op || literal === word.length)) || (opener && /[<>]/.test(open[2]))) unsure ??= words.length;
    cur = "";
    [size, lead, digits, last, has, literal, depth, tick] = [0, "", true, "", false, -1, 0, false];
    if (waiting) { heredocs.push({ mark: word, strip: waiting.strip }); waiting = null; } else if (opener) {
      here = true;
      if (open[2]) heredocs.push({ mark: open[2], strip: open[1] === "-" }); else waiting = { strip: open[1] === "-" };
    } else words.push(word);
  };
  const end = (op) => {
    push();
    out.push({ words, op, ...(here && { heredoc: true }), ...(unsure !== undefined && { unsure }) });
    [words, here, unsure] = [[], false, undefined];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      // A backslash before a newline joins the two lines (#843), so `pnpm \` then `dev` is `pnpm dev`. Before a CR, bash
      // keeps the CR and the newline ends the command.
      if (text[i + 1] === "\n") i++; else if (text[i + 1] === "\r" && text[i + 2] === "\n") { unsure ??= words.length; i += 2; } else add(text[++i], true);
    } else if (c === "'") {
      const j = text.indexOf("'", i + 1), stop = j < 0 ? text.length : j;
      add(text.slice(i + 1, stop), true);
      i = stop;
    } else if (c === '"') {
      let part = "";
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\" && text[i + 1] === "\n") i++; else if (text[i] === "\\" && '"\\$`'.includes(text[i + 1] ?? "")) part += text[++i];
        else {
          // Bash reads quotes again inside `$(...)`, `${...}`, `$[...]` and backticks, where the reader ends at the next `"`.
          if (text[i] === "`" || (text[i] === "$" && "({[".includes(text[i + 1] ?? ""))) unsure ??= words.length;
          part += text[i];
        }
      }
      add(part, true);
    } else if (c === "#" && !has) { while (i + 1 < text.length && text[i + 1] !== "\n") i++; } else if ("\n;()".includes(c)) {
      end(c);
      if (c === "\n" && heredocs.length) { i = skipHeredocs(text, i + 1, heredocs) - 1; heredocs = []; }
    } else if (c === "|") {
      const op = text[i + 1] === "|" ? "||" : text[i + 1] === "&" ? "|&" : "|";
      i += op.length - 1;
      end(op);
    } else if (c === "&" && !(last === "<" || last === ">" || text[i + 1] === ">")) {
      const op = text[i + 1] === "&" ? "&&" : "&";
      i += op.length - 1;
      end(op);
    } else if (c === " " || c === "\t" || c === "\r") {
      // To bash a CR is part of a word, which joins the words on each side of it.
      if (c === "\r") unsure ??= words.length;
      push();
    } else {
      // `pnpm dev>log` is two words. A digit before the operator is its file descriptor (`2>`), so it stays.
      if ((c === ">" || c === "<") && has && !(size && digits) && !(size && "<>&".includes(lead))) push();
      // Bash reads escapes in `$'...'` that the reader doesn't (`\'` doesn't end it), and ends the command at an `&` after a quoted `<` or `>`.
      if ((c === "$" && text[i + 1] === "'") || (c === "&" && !bare && (last === "<" || last === ">"))) unsure ??= words.length;
      if (c === "`") tick = !tick; else if ("{[".includes(c) && (depth || (last === "$" && bare))) depth++; else if ("}]".includes(c) && depth) depth--;
      add(c);
    }
  }
  end("\n");
  return out.filter((s) => s.words.length);
}

// The lines of heredoc bodies are skipped up to each end marker. Returns the index after the last one.
function skipHeredocs(text, from, heredocs) {
  let at = from;
  for (const { mark, strip } of heredocs) {
    while (at < text.length) {
      const nl = text.indexOf("\n", at), line = text.slice(at, nl < 0 ? text.length : nl);
      at = nl < 0 ? text.length : nl + 1;
      if ((strip ? line.trim() : line) === mark) break;
    }
  }
  return at;
}

const REDIRECT = /^(?:\d+|&)?(?:>>?|<)(.*)$/s;
// The whole operator a redirect word starts with, its file descriptor included.
const OPERATOR = /^(?:\d+|&)?(?:<<<|<<-?|<>|[<>]&|>>|>\||[<>])/;
// A whole `<<<`, `<>`, `<&` or `>&` word: bash takes the next word as its target, though REDIRECT reads more after the `<` or `>`.
const SPACED = /^(?:\d+|&)?(?:<<<|<>|<&|>&)$/;
// What the reader leaves of `3<>`, `2>>` or `3<<-` after it splits off the fd's `3<` or `2>`: the rest of the operator, not its target.
const SPLIT_REST = /^(?:[<>]|<-)$/;
// A `>&-` or `<&-` with more in the same word (`>&--r`): bash closes the fd at the `-`, and the rest is a new word node gets, maybe
// a flag that takes the word after it as its value (`>&--r app.js` gives node `-r app.js`).
const CLOSE_REST = /^\d*[<>]&-./s;
// Redirect words (`2>&1`, `> log`) are never a command or an argument. A bare one takes the next word, its target, along: these are
// main's words. Those the node --run scan must read past (readPast) go in targets (#1961) by place, not text (pr-security 7653849260),
// counted from the end (after: how many words follow these), which taking words off the front leaves as it was. unsure: segments.
function dropRedirects(words, targets, after = 0, unsure = Infinity) {
  const kept = [], past = readPast(words, unsure);
  for (let i = 0; i < words.length; i++) {
    const m = REDIRECT.exec(words[i]);
    if (!m) kept.push(i);
    else if (m[1] === "" && !/[<>]&(?:\d+|-)$/.test(words[i])) i++;
  }
  kept.forEach((at, n) => { if (past.has(at)) targets.add(kept.length - n + after); });
  return kept.map((at) => words[at]);
}

// The indexes of the words the node --run scan must read past, read closer to bash than main's words are (pr-security 7656156614):
// - a redirect's target that stays a word, after a SPACED word or a bare one's SPLIT_REST, unless it is a redirect itself (`0<<< x 2> y`);
// - every word after one main's words lack (a CLOSE_REST's rest, the word a bare `0<` takes, #1968), which may be a flag or `--run`;
// - every word from unsure, or after a word holding a second operator (`<x> y`, `>x>&--r`), two redirects to bash (code review 7658151512).
function readPast(words, unsure) {
  const past = new Set();
  let hidden = false;
  const target = (j) => { // words[j] is the target unless it is a redirect itself. Returns whether it is the target.
    if (j >= words.length || REDIRECT.test(words[j])) return false;
    past.add(j);
    return true;
  };
  for (let i = 0; i < words.length; i++) {
    hidden ||= i >= unsure;
    const m = REDIRECT.exec(words[i]);
    if (!m) {
      if (hidden) past.add(i);
    } else if (m[1] === "" && SPLIT_REST.test(words[i + 1] ?? "")) {
      i++;
      if (target(i + 1)) i++;
    } else if (m[1] === "" || SPACED.test(words[i])) {
      if (target(i + 1)) {
        if (/^\d+<$/.test(words[i])) hidden = true;
        i++;
      }
    } else if (CLOSE_REST.test(words[i]) || /[<>]/.test(words[i].slice(OPERATOR.exec(words[i])[0].length))) hidden = true;
  }
  return past;
}

export const isFlag = (w) => w?.startsWith("-");
// NAME+=value appends, and is an assignment too (#1850).
const isAssign = (w) => /^[A-Za-z_]\w*\+?=/.test(w ?? "");
export const base = (w = "") => w.replace(/\\/g, "/").split("/").pop().replace(/\.(?:cmd|exe|ps1)$/i, "");
const MAX_TIMEOUT_S = 3600;
// timeout's flags that take the next word as their value: -k and -s, alone or ending a cluster (-vk 5), and --kill-after and
// --signal, also abbreviated (--k, --si), so the duration after them is found (#1850).
const TIMEOUT_VALUE = { test: (w) => /^-[A-Za-z]*[sk]$/.test(w) || ["kill-after", "signal"].some((n) => /^--[^=]+$/.test(w) && n.startsWith(w.slice(2))) };
// Words that open or close a compound command, so `do vite preview` and `then pnpm dev` start at the command (#843).
const RESERVED = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "fi", "done", "esac", "}"]);
// Wrappers that run what follows, each with the flags that take the next word as their value (`sudo -u bob`, `nice -n 5`).
const WRAPPERS = { sudo: /^-[ughprCDRTU]$/, doas: /^-[uC]$/, nice: /^-n$/, ionice: /^-[cnpPu]$/, stdbuf: /^-[ioe]$/ };
const seconds = (t) => parseFloat(t) * ({ s: 1, m: 60, h: 3600 }[t.slice(-1)] ?? 1);
// env's flags that take a value (#1850): GNU -u -C -S -a, BSD -P -L -U, and the long ones, which getopt also takes abbreviated.
const ENV_SHORT = "uCSaPLU";
const ENV_LONG = { unset: "u", chdir: "C", "split-string": "S", argv0: "a" };
// An -S value the reader splits exactly as env does. env also splits at a CR, a newline, a vertical tab and a form feed, and reads
// quotes, backslashes, `$` and `#` its own way, so any other character fails closed (code review 7660395837, pr-security 7660590471).
const ENV_PLAIN = /^[A-Za-z0-9_@%+=:,./~ \t-]*$/;
// The ways to split a value that isn't ENV_PLAIN: main's (shell), with a vertical tab or a form feed as a space (spaced), and at env's
// own separators (env). The guard blocks if any way does (decision 1961-1, pr-security 7662991830 finding 5).
const SPLITS = {
  shell: (text) => segments(text).flatMap((s) => s.words),
  spaced: (text) => segments(text.replace(/[\v\f]/g, " ")).flatMap((s) => s.words),
  env: (text) => text.split(/[ \t\n\r\v\f]+/).filter(Boolean),
};
/** The names of the ways commandWords can read an env -S value, main's first. */
export const ENV_READS = Object.keys(SPLITS);

// One env flag: { letter, value } for a flag that takes a value, the value set when it is joined to the flag; null for one that doesn't.
function envFlag(word) {
  const long = /^--([^=]+)(?:=([\s\S]*))?$/.exec(word);
  if (long) {
    const name = Object.keys(ENV_LONG).find((n) => n.startsWith(long[1]));
    return name ? { letter: ENV_LONG[name], value: long[2] } : null;
  }
  const at = [...word.slice(1)].findIndex((c) => ENV_SHORT.includes(c));
  return word.startsWith("--") || at < 0 ? null : { letter: word[at + 1], value: word.slice(at + 2) || undefined };
}

/**
 * env's own words from at: its flags, their values and its NAME=value words (pushed to assign). -S splits its value into more of
 * env's words, read the same way (redirect targets go in targets). Returns the words with -S's in place, where the command starts, and
 * whether a flag took the next word as its value or -S split one: main read that value as the command, so the caller keeps main's
 * verdict for what ends by itself, and whether a value wasn't plain (other). how names the SPLITS way for such a value.
 */
function envWords(all, at, assign, targets, how) {
  let misread = false, other = false;
  while (isFlag(all[at]) || isAssign(all[at])) {
    const x = all[at++];
    if (isAssign(x)) { assign.push(x); continue; }
    const flag = envFlag(x);
    if (!flag) continue;
    let value = flag.value;
    if (value === undefined) { value = all[at++]; misread = true; }
    if (flag.letter === "S" && value !== undefined) {
      // In -S's value, `\_`, a vertical tab and a form feed separate words too. The reader splits it as env does only where it is plain
      // (ENV_PLAIN) and the shell's word that holds it isn't one the scan reads past, so elsewhere every split word is read past (#1961).
      const text = value.replace(/\\_/g, " "), after = all.length - at;
      const plain = ENV_PLAIN.test(text) && !targets.has(after + 1);
      // A place before at is a word the command is past, and the split words would move its count onto another word.
      for (const t of targets) if (t > after) targets.delete(t);
      let split = SPLITS[plain ? "shell" : how](text);
      // env reads no redirect, so each of its pieces is a word it gives the command.
      if (plain || how !== "env") split = dropRedirects(split, targets, after, plain ? Infinity : 0);
      else split.forEach((_, n) => targets.add(split.length - n + after));
      all = [...all.slice(0, at), ...split, ...all.slice(at)];
      misread = true;
      other ||= !plain;
    }
  }
  return { all, at, misread, other };
}

/**
 * A command's real words: no leading VAR=value (kept as assign), no wrapper such as nohup, env, time or sudo, and no `if`, `do`, `{`. A `timeout`
 * of an hour or less is reported (timeout: true), since the command it limits ends by itself.
 * masked is set when a wrapper (sudo, nice, ...) or a reserved word was dropped: the words that were left may end by themselves where the
 * whole does not (`done` of a loop that ends in `&`, `sudo make &`), and main's guard had judged those unknown. masked holds the command
 * as it stood at the first such word ({ argv, assign }), so the caller can still name and rebuild it. There is no cap on how many
 * wrappers it strips: it walks the words by index, so a long run of them costs a straight pass (#843). targets holds the place of each
 * word that stayed though bash takes it as a redirect's target (`<<< x`, `>& 2`), or that a closed fd's rest may take as its value
 * (`>&--r app.js`), counted from the end of words (1 is the last): the words are main's, and only the node --run scan reads it.
 * unsure is the segment's (segments): from that word on, every word goes in targets. how is the ENV_READS way an env -S value that
 * isn't plain is split, main's by default, and other says whether there was one.
 */
export function commandWords(raw, unsure = Infinity, how = "shell") {
  const assign = [], targets = new Set();
  let all = dropRedirects(raw, targets, 0, unsure), at = 0, timeout = false, masked = null, other = false;
  const skipFlags = (takesValue) => { while (isFlag(all[at])) { const x = all[at++]; if (takesValue?.test(x)) at++; } };
  const mask = () => { masked ??= { argv: all.slice(at), assign: assign.slice() }; };
  while (at < all.length) {
    const w = base(all[at]);
    // Main read a NAME+=value word as the command, which isn't known to end: masked keeps that verdict for one that ends by itself.
    if (isAssign(all[at])) { if (/^\w+\+=/.test(all[at])) mask(); assign.push(all[at++]); }
    else if (RESERVED.has(all[at])) { mask(); at++; } else if (Object.hasOwn(WRAPPERS, w)) {
      mask();
      at++;
      skipFlags(WRAPPERS[w]);
    } else if (["nohup", "setsid", "exec", "time", "command", "builtin"].includes(w)) { at++; skipFlags(); } else if (w === "env") {
      const from = { argv: all.slice(at), assign: assign.slice() }, read = envWords(all, at + 1, assign, targets, how);
      ({ all, at } = read);
      other ||= read.other;
      if (read.misread) masked ??= from;
    } else if (w === "timeout") {
      at++;
      skipFlags(TIMEOUT_VALUE);
      const duration = /^\d/.test(all[at] ?? "") ? all[at++] : "";
      timeout = /^\d+(?:\.\d+)?[smh]?$/.test(duration) && seconds(duration) <= MAX_TIMEOUT_S;
    } else break;
  }
  return { words: all.slice(at), timeout, assign, masked, targets, other };
}

// NODE_OPTIONS, for the guard in procs-stop.mjs (#1850). Its flags that turn node's watch mode on, for every node process started.
const NODE_WATCH = /^(?:--watch(?:=(?!(?:false|0|no)$).*)?|--watch[-_]path(?:=.*)?)$/;
export const UNREAD = "<unknown>";
const DECLARE = new Set(["export", "declare", "typeset", "local", "readonly"]);
// Builtins that set a variable they name; the value flags of read and mapfile, which are never the target.
const SETTERS = { printf: null, read: /^-[A-Za-z]*[pdtunNi]$/, mapfile: /^-[A-Za-z]*[dnOsuCc]$/, readarray: /^-[A-Za-z]*[dnOsuCc]$/ };
const DOLLAR = /[$`]/;
const MENTION = /NODE_OPTIONS/gi;
// Fix round 3's closed list: a target name the shell builds (`$n`, `NODE_OPTION{S,X}`, a glob), a part that runs text the
// guard can't see (eval; source or . only of unseen text: unseenSource), and an indirect expansion (`${!n:=--watch}` assigns to the variable n names).
const BUILT = /[$`{*?[]/;
const SOURCE = new Set(["source", "."]);
const INDIRECT = /\$\{!/;

/** What sets variables in a command's words: "assign" (NAME=value alone), "declare" (export and the like), "builtin" or null. */
export const setterOf = (rest) =>
  rest.length === 0 ? "assign" : DECLARE.has(base(rest[0])) ? "declare" : Object.hasOwn(SETTERS, base(rest[0])) ? "builtin" : null;

/**
 * The watch flag a NODE_OPTIONS=... or NODE_OPTIONS+=... word among words carries, or null. node reads NODE_OPTIONS like its own flags,
 * with double quotes; the name is read in any case, as Windows does. UNREAD when the value comes from an expansion, `$'...'` or a
 * command substitution, which the guard can't read.
 */
export function nodeWatch(words) {
  for (const w of words) {
    const value = /^NODE_OPTIONS\+?=([\s\S]*)$/i.exec(w)?.[1];
    if (value === undefined) continue;
    // Its own old value adds no flag the command didn't already have; any other `$` or backtick is a value it can't read.
    if (DOLLAR.test(value.replace(/\$(?:\{NODE_OPTIONS\}|NODE_OPTIONS(?!\w))/g, ""))) return UNREAD;
    const flag = value.replace(/["\\]/g, "").split(/\s+/).find((f) => NODE_WATCH.test(f));
    if (flag) return flag;
  }
  return null;
}

const mentions = (words) => words.reduce((n, w) => n + (w.match(MENTION)?.length ?? 0), 0);

/**
 * Whether a part names NODE_OPTIONS other than in a plain NODE_OPTIONS= or += word the guard reads in full with no watch flag:
 * unreadFrom's first test, and the guard message's cue that this part alone made a later part look like a watcher (#1864).
 */
export function namesOptions({ raw, words: rest, assign }) {
  const named = setterOf(rest) === "declare" ? [...assign, ...rest.slice(1)] : assign;
  return mentions(raw) > mentions(named.filter((w) => /^NODE_OPTIONS\+?=/i.test(w) && nodeWatch([w]) === null));
}

/**
 * Whether a setter names the variable it sets through `$`, a backtick, a brace or a glob, so the guard can't know it isn't
 * NODE_OPTIONS: `export $n=...`, `export NODE_OPTION{S,X}=...`, `printf -v "$n"`, `read $n`. A name reference (`declare -n`) names
 * its target through its value, or through the first assignment after it, so it counts too.
 */
function builtTarget(rest, setter) {
  const tool = base(rest[0]), args = rest.slice(1);
  if (setter === "declare") {
    if (tool !== "export" && args.some((w) => /^-[A-Za-z]*n/.test(w))) return true;
    return args.some((w) => !isFlag(w) && BUILT.test(w.replace(/\+?=[\s\S]*$/, "")));
  }
  if (tool === "printf") {
    const at = args.findIndex((w) => w.startsWith("-v"));
    return at >= 0 && BUILT.test(args[at] === "-v" ? args[at + 1] ?? "" : args[at]);
  }
  for (let i = 0; i < args.length; i++) {
    if (!isFlag(args[i])) { if (BUILT.test(args[i])) return true; } else if (SETTERS[tool].test(args[i])) i++;
  }
  return false;
}

/**
 * Whether a part sources text the guard can't see (the CTO's ruling on PR 1853's regression fix): a process substitution `<(...)`,
 * /dev/stdin or /dev/fd/*, a here-string or heredoc, or a path built with `$` or a backtick. A plain file path keeps main's verdict,
 * so the sentry add-on's deploy line (`set -a; . ./<its vars file>; set +a; pnpm deploy:test`) is not blocked.
 */
function unseenSource({ raw, words: rest, op, heredoc }) {
  if (!SOURCE.has(base(rest[0]))) return false;
  const path = rest[1] === "--" ? rest[2] : rest[1];
  if (path === undefined || (op === "(" && /<$/.test(raw.at(-1)))) return true;
  return heredoc === true || raw.some((w) => w.includes("<<<")) || /^\/dev\/(?:stdin$|fd\/)/.test(path) || DOLLAR.test(path);
}

/**
 * The CTO's rule on PR 1853 (#1850): the index of the first part of text after which NODE_OPTIONS may hold a value the guard can't
 * read, or Infinity. That is a part that names NODE_OPTIONS anywhere (quoted, in an eval string, as a loop variable, an expansion
 * or an export with no value) other than in a plain NODE_OPTIONS= or += word it reads in full with no watch flag, a setter that
 * names its target through `$`, a brace or a glob, an eval part, a source or . part of text it can't see, or a `${!...}` expansion. A mention or `${!` outside
 * every part's words (a comment, a heredoc) counts from the first part.
 */
export function unreadFrom(text, parts) {
  let seen = 0;
  for (const [i, part] of parts.entries()) {
    const { raw, words: rest } = part;
    const setter = setterOf(rest), all = mentions(raw);
    if (namesOptions(part) || base(rest[0]) === "eval" || unseenSource(part) || raw.some((w) => INDIRECT.test(w))) return i;
    if ((setter === "declare" || setter === "builtin") && builtTarget(rest, setter)) return i;
    seen += all;
  }
  return mentions([text]) > seen || INDIRECT.test(text) ? 0 : Infinity;
}

// A word safe to paste into a shell as it is (BARE), else single-quoted.
const BARE = /^[\w@%+=:,./-]+$/;
export const quote = (w) => (BARE.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);
// A shell tool call's keys that never hold a command (Claude Code's Bash, Codex's shell and exec_command). Every other key's value is read as one (#2040).
const OPTIONS = new Set(["description", "timeout", "timeout_ms", "run_in_background", "dangerouslyDisableSandbox", "workdir", "cwd", "justification",
  "yield_time_ms", "max_output_tokens", "with_escalated_permissions", "sandbox_permissions", "login"]);

/**
 * A shell tool call's commands as [{ text, plain }], or null when one can't be read in full: an object, or a list word that isn't a string
 * (#2040). A list gets main's reading (a last word after `-c` is the text; plain only if each word is BARE), then its words as they are:
 * with no shell, each reaches the program whole, so `["bash", "-c", "pnpm dev", "x"]` runs `pnpm dev`.
 */
export function callCommands(input) {
  const values = input && typeof input === "object" && !Array.isArray(input) ? Object.entries(input).filter(([k]) => !OPTIONS.has(k)).map(([, v]) => v) : [input];
  if (values.some((v) => v !== null && typeof v === "object" && !(Array.isArray(v) && v.every((w) => typeof w === "string")))) return null;
  return values.flatMap((v) => (!Array.isArray(v) ? (typeof v === "string" ? [{ text: v }] : []) : listReadings(v, v.every((w) => BARE.test(w)))));
}
const listReadings = (c, plain) => [{ text: c.length >= 3 && /^-[a-z]*c$/.test(c.at(-2)) ? c.at(-1) : c.join(" "), plain }, { text: c.map(quote).join(" "), plain }];
