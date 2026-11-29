// Recognises a long-running shell command (a dev, preview or watch server, `http.server`, `tail -f`, a trailing `&`,
// run_in_background) so the PreToolUse guard (procs.mjs guard, #842) can block it and name the registry command to use.
// It reads the command the way a shell does, only far enough to find each command word: quotes, `;`, `&&`, `||`, `|`,
// `&`, newlines, heredoc bodies, `bash -c "..."`, and the wrappers nohup, env, time and timeout. A word in an argument
// (`echo pnpm dev`, `git commit -m "vite preview"`) is never a command. No dependencies.
// The master copy is scripts/procs-longrun.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.

/** The shell words of text, as { words, op } segments: op is what ended the segment ("&" means it was backgrounded). */
export function segments(text) {
  const out = [];
  let words = [], cur = "", has = false, heredocs = [], waiting = null;
  // A word that opens a heredoc (`<<EOF`, `<<-EOF`, or `<<` then the marker) is never an argument.
  const push = () => {
    if (!has) return;
    const word = cur, open = /^\d*<<(-?)(.*)$/s.exec(word);
    cur = "";
    has = false;
    if (waiting) { heredocs.push({ mark: word, strip: waiting.strip }); waiting = null; } else if (open && !word.includes("<<<")) {
      if (open[2]) heredocs.push({ mark: open[2], strip: open[1] === "-" }); else waiting = { strip: open[1] === "-" };
    } else words.push(word);
  };
  const end = (op) => { push(); out.push({ words, op }); words = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { cur += text[++i] ?? ""; has = true; } else if (c === "'") {
      const j = text.indexOf("'", i + 1), stop = j < 0 ? text.length : j;
      cur += text.slice(i + 1, stop);
      has = true;
      i = stop;
    } else if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) cur += text[i] === "\\" && '"\\$`'.includes(text[i + 1] ?? "") ? text[++i] : text[i];
      has = true;
    } else if (c === "#" && !has) { while (i + 1 < text.length && text[i + 1] !== "\n") i++; } else if ("\n;()".includes(c)) {
      end(c);
      if (c === "\n" && heredocs.length) { i = skipHeredocs(text, i + 1, heredocs) - 1; heredocs = []; }
    } else if (c === "|") {
      const op = text[i + 1] === "|" ? "||" : text[i + 1] === "&" ? "|&" : "|";
      i += op.length - 1;
      end(op);
    } else if (c === "&" && !(/[<>]$/.test(cur) || text[i + 1] === ">")) {
      const op = text[i + 1] === "&" ? "&&" : "&";
      i += op.length - 1;
      end(op);
    } else if (c === " " || c === "\t" || c === "\r") push();
    else {
      // `pnpm dev>log` is two words. A digit before the operator is its file descriptor (`2>`), so it stays.
      if ((c === ">" || c === "<") && has && !/^\d+$|^[<>&]/.test(cur)) push();
      cur += c;
      has = true;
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
// Redirect words (`2>&1`, `> log`) are never a command or an argument. A bare one takes the next word, its target, along.
function dropRedirects(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const m = REDIRECT.exec(words[i]);
    if (!m) out.push(words[i]);
    else if (m[1] === "" && !/[<>]&(?:\d+|-)$/.test(words[i])) i++;
  }
  return out;
}

const isFlag = (w) => w?.startsWith("-");
const isAssign = (w) => /^[A-Za-z_]\w*=/.test(w ?? "");
const base = (w = "") => w.replace(/\\/g, "/").split("/").pop().replace(/\.(?:cmd|exe|ps1)$/i, "");
const MAX_TIMEOUT_S = 3600;
const seconds = (t) => parseFloat(t) * ({ s: 1, m: 60, h: 3600 }[t.slice(-1)] ?? 1);

/**
 * A command's real words: no leading VAR=value (kept as assign) and no wrapper such as nohup, env or time. A `timeout`
 * of an hour or less is reported (timeout: true), since the command it limits ends by itself.
 */
export function commandWords(raw) {
  let words = dropRedirects(raw), timeout = false;
  const assign = [];
  for (let guard = 0; words.length && guard < 8; guard++) {
    const w = base(words[0]);
    if (isAssign(words[0])) assign.push(words.shift());
    else if (["nohup", "setsid", "exec", "time", "command", "builtin"].includes(w)) { words.shift(); while (isFlag(words[0])) words.shift(); } else if (w === "env") {
      words.shift();
      while (isFlag(words[0]) || isAssign(words[0])) { const x = words.shift(); if (isAssign(x)) assign.push(x); }
    } else if (w === "timeout") {
      words.shift();
      while (isFlag(words[0])) { const x = words.shift(); if (/^-[sk]$/.test(x)) words.shift(); }
      const duration = /^\d/.test(words[0] ?? "") ? words.shift() : "";
      timeout = /^\d+(?:\.\d+)?[smh]?$/.test(duration) && seconds(duration) <= MAX_TIMEOUT_S;
    } else break;
  }
  return { words, timeout, assign };
}

// A package script that serves or watches never ends; one that builds, checks or installs does.
const LONG_SCRIPT = /^(?:dev|start|serve|preview|watch|storybook|develop)(?::\S+)?$|:(?:dev|watch|serve|preview|start)$/;
const SHORT_SCRIPT = /^(?:test|build|check|lint|typecheck|type-check|format|fmt|ci|knip|dupes|icons|e2e|lhci|bundle|sync|generate|migrate|seed|clean|prepare|prepack|install|i|add|remove|rm|update|up|upgrade|audit|outdated|why|list|ls|pack|version|deploy|new)(?::\S+)?$/;
const PM = new Set(["pnpm", "npm", "yarn", "bun", "deno"]);
const VALUE_FLAGS = new Set(["--filter", "-F", "--dir", "-C", "--prefix", "--workspace", "--cwd", "-p", "--package", "-c"]);
const LONG_FLAG = /^(?:--watch(?:All)?(?:=(?!(?:false|0|no)$).*)?|--hot|--serve(?:=.*)?|--ui)$/;
// -w is watch for these tools; for jest it is --maxWorkers and for prettier --write.
const W_TOOLS = new Set(["tsc", "vitest", "rollup", "webpack", "tailwindcss"]);
const FLAG_TOOLS = new Set(["tsc", "tsx", "node", "ts-node", "bun", "deno", "vitest", "jest", "tailwindcss", "sass", "rollup", "esbuild", "webpack", "parcel", "playwright"]);
const ALWAYS_LONG = new Set(["nodemon", "ts-node-dev", "http-server", "live-server", "browser-sync", "serve", "sirv", "light-server", "ngrok", "localtunnel", "webpack-dev-server", "fswatch", "watch", "uvicorn", "gunicorn"]);
const SERVE_WORD = /^(?:dev|serve|server|start|preview|run|s)$/;
const SERVE_TOOLS = new Set(["astro", "next", "nuxt", "nuxi", "remix", "storybook", "hugo", "jekyll", "mkdocs", "flask", "rails"]);
const SERVER_FILE = /^(?:dev|serve|server|preview|watch|serve-static|static-server|dev-server)\.[cm]?[jt]s$/;
// Commands that end by themselves, so a trailing & or run_in_background on them needs no registry record.
const SHORT_TOOLS = new Set(["cd", "echo", "printf", "cat", "ls", "pwd", "git", "gh", "curl", "wget", "sleep", "wait", "kill", "true", "false", "test", "[", "mkdir", "rm", "cp", "mv", "touch", "grep", "rg", "sed", "awk", "head", "tail", "sort", "wc", "jq", "find", "xargs", "diff", "tar", "zip", "unzip", "make", "cargo", "go", "mvn", "gradle", "xcodebuild", "pytest", "pip", "pip3", "uv", "bundle", "tsc", "eslint", "prettier", "jest", "vitest", "playwright", "lhci", "lighthouse", "docker", "ps", "lsof", "date", "export", "set", "source", ".", "node", "tsx", "ts-node", "python", "python3", "py", "ruby", "php", "wrangler", "vite", "turbo", "nx", "caddy", "cloudflared", "esbuild", "rollup", "sass", "webpack", "tailwindcss", "parcel", "bun", "deno"]);

// Drops what comes before the tool in `pnpm exec ...` and `npx ...`: flags, and the value of the ones that take one.
function afterFlags(words) {
  const rest = [...words];
  while (isFlag(rest[0])) { const x = rest.shift(); if (VALUE_FLAGS.has(x)) rest.shift(); }
  return rest;
}

/** What a command's words are: { kind: "long", name } for a server or watcher, "short" when known to end, else "unknown". */
export function classify(words, depth = 0) {
  if (!words.length) return { kind: "short" };
  const tool = base(words[0]), rest = words.slice(1);
  if (["bash", "sh", "zsh", "dash", "ksh"].includes(tool) && depth < 3) {
    const c = rest.findIndex((w) => /^-[a-z]*c$/.test(w));
    if (c >= 0 && rest[c + 1] !== undefined) return worst(commands(rest[c + 1], depth + 1).map((s) => (s.timeout ? { kind: "short" } : s.found)));
  }
  if (tool === "node" && rest.some((w) => /(?:^|[\\/])procs\.mjs$/.test(w))) return { kind: "short", name: "procs" };
  if (PM.has(tool)) return packageManager(tool, rest, depth);
  if (["npx", "pnpx", "bunx"].includes(tool)) return classify(afterFlags(rest), depth);
  const found = serverOrWatcher(tool, rest);
  if (found) return found;
  return SHORT_TOOLS.has(tool) ? { kind: "short" } : { kind: "unknown", name: tool };
}

function serverOrWatcher(tool, rest) {
  const sub = rest.find((w) => !isFlag(w)), long = (name) => ({ kind: "long", name });
  if (ALWAYS_LONG.has(tool)) return long(tool);
  if (tool === "tail") return rest.some((w) => /^-(?!-)[^-]*[fF]|^--follow/.test(w)) ? long("tail -f") : null;
  if (/^python[\d.]*$|^py$/.test(tool)) return rest.some((w, i) => w === "-m" && /^(?:http\.server|SimpleHTTPServer)$/.test(rest[i + 1] ?? "")) ? long("http.server") : null;
  if (tool === "php") return rest.includes("-S") ? long("php -S") : null;
  if (tool === "vite" || tool === "parcel") return ["build", "optimize", "init", "create"].includes(sub) ? null : long(`${tool} ${sub ?? ""}`.trim());
  if (SERVE_TOOLS.has(tool)) return SERVE_WORD.test(sub ?? "") ? long(`${tool} ${sub}`) : null;
  if (tool === "caddy") return ["run", "file-server"].includes(sub) ? long(`caddy ${sub}`) : null;
  if (tool === "webpack" && sub === "serve") return long("webpack serve");
  if (tool === "cloudflared") return sub === "tunnel" ? long("cloudflared tunnel") : null;
  if (tool === "wrangler") return rest.includes("dev") ? long("wrangler dev") : null;
  if (tool === "playwright" && ["show-report", "show-trace"].includes(sub)) return long(`playwright ${sub}`);
  if (["vitest", "tsx"].includes(tool) && sub === "watch") return long(`${tool} watch`);
  const file = rest.find((w) => SERVER_FILE.test(base(w)));
  if (["node", "tsx", "ts-node", "bun", "deno"].includes(tool) && file) return long(`${tool} ${base(file)}`);
  const flag = rest.find((w) => LONG_FLAG.test(w) || (w === "-w" && W_TOOLS.has(tool)));
  return flag && FLAG_TOOLS.has(tool) ? long(`${tool} ${flag}`) : null;
}

function packageManager(tool, rest, depth) {
  const args = [];
  for (let i = 0; i < rest.length; i++) {
    if (VALUE_FLAGS.has(rest[i])) i++;
    else if (!isFlag(rest[i])) args.push(rest[i]);
  }
  let [first, ...more] = args;
  if (["run", "run-script", "task"].includes(first)) [first, ...more] = more;
  else if (["exec", "dlx", "x"].includes(first)) return classify(afterFlags(rest.slice(rest.indexOf(first) + 1)), depth);
  if (!first) return { kind: "short" };
  if (LONG_SCRIPT.test(first)) return { kind: "long", name: `${tool} ${first}` };
  if (SERVER_FILE.test(base(first))) return { kind: "long", name: `${tool} ${base(first)}` };
  if (SHORT_SCRIPT.test(first)) return { kind: "short" };
  const flag = rest.find((w) => LONG_FLAG.test(w));
  return flag ? { kind: "long", name: `${tool} ${flag}` } : { kind: "unknown", name: `${tool} ${first}` };
}

const RANK = { long: 2, unknown: 1, short: 0 };
const worst = (all) => all.reduce((a, b) => (RANK[b.kind] > RANK[a.kind] ? b : a), { kind: "short" });

/** Every command of text: { found: { kind, name }, argv, assign, op, timeout }. */
export function commands(text, depth = 0) {
  return segments(text).map(({ words, op }) => {
    const { words: argv, timeout, assign } = commandWords(words);
    return { found: classify(argv, depth), argv, assign, op, timeout };
  });
}

/**
 * Whether a Bash call must go through the registry: null to let it run, or { name, argv, assign, dir } for the command
 * that must. It blocks a server or watcher (unless a timeout of an hour or less limits it), anything not known to end
 * that has a trailing `&`, and, for run_in_background, anything not known to end. dir is the last `cd` before it.
 */
export function longRunning(command, { background = false } = {}) {
  let dir = null;
  for (const s of commands(String(command ?? ""))) {
    if (base(s.argv[0]) === "cd") { dir = s.argv.find((w, i) => i > 0 && !isFlag(w)) ?? null; continue; }
    const { kind, name } = s.found;
    if (!s.timeout && (kind === "long" || (kind === "unknown" && (s.op === "&" || background)))) {
      return { kind, name: name ?? base(s.argv[0]), argv: s.argv, assign: s.assign, dir };
    }
  }
  return null;
}

// A word safe to paste into a shell as it is, else single-quoted.
const quote = (w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);

/** The exact registry command for a command longRunning found, ready to paste. script is `node <path to procs.mjs>`. */
export function registryCommand(found, script) {
  const start = `${script} start --why "<why you need it>" --until "<when it stops>" --for 120 -- `;
  const env = found.assign.length ? ["env", ...found.assign] : [];
  return `${found.dir ? `cd ${quote(found.dir)} && ` : ""}${start}${[...env, ...found.argv].map(quote).join(" ")}`;
}

// A Bash tool call's command. Codex may send an argv list such as ["bash", "-lc", "<command>"].
function callCommand(input) {
  const c = input?.command;
  if (Array.isArray(c)) return c.length >= 3 && /^-[a-z]*c$/.test(c.at(-2)) ? c.at(-1) : c.join(" ");
  return typeof c === "string" ? c : null;
}

/**
 * The PreToolUse hook's answer for one tool call (the hook's JSON): the reason to block it, or null to let it run.
 * Only shell tools are looked at. script is `node <path to procs.mjs>`.
 */
export function guardMessage(call, script) {
  const input = call?.tool_input, command = callCommand(input);
  if (command === null || (call.tool_name && !/^(?:bash|shell|local_shell|exec_command)$/i.test(call.tool_name))) return null;
  const found = longRunning(command, { background: input.run_in_background === true });
  if (!found) return null;
  const why = found.kind === "long" ? `\`${found.name}\` is a long-running command`
    : `\`${found.name}\` is started in the background and isn't known to end by itself`;
  return [`Blocked, and nothing ran: ${why}. AGENTS.md rule 15: start every dev server, preview, watcher and background process through the registry, so it is stopped when its task is done.`,
    "Run this instead (it starts it in the background, records it, and stops it after 2 hours at most). Fill in --why and --until:",
    `  ${registryCommand(found, script)}`,
    `Its first line names the id. When you are done with it, stop it: ${script} stop <id>`,
    `It ends by itself? Run it in the foreground, without & or run_in_background, or limit it: timeout 300 <command>`].join("\n");
}
