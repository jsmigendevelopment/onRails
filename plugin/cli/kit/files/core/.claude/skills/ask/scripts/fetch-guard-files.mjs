import { posix } from "node:path";

const basename = (text) => posix.basename(text.replaceAll("\\", "/"));

/** Return the text when no expansion can change the word. */
export function literal(token) {
  return token && !token.dynamic && !token.parts.length ? token.text : undefined;
}

// A name can come from a literal output option, a redirect, or the remote URL.
function fileOptions(name, args) {
  const paths = [];
  const urls = [];
  let remoteName = name === "wget";
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const text = arg.text;
    if (options && text === "--") { options = false; continue; }
    if (!options || !text.startsWith("-")) {
      urls.push(remoteFile(arg));
      continue;
    }
    if (/^(?:--output(?:-document)?|-outfile)$/i.test(text)) paths.push(literal(args[++i]));
    else if (/^(?:--output(?:-document)?=|-outfile:)/i.test(text)) {
      paths.push(literal(arg)?.replace(/^[^=:]*[=:]/, ""));
    } else if (name === "curl" && /^--remote-name(?:-all)?$/.test(text)) remoteName = true;
    else if (/^-[^-]/.test(text) && (name === "curl" || name === "wget")) {
      const local = (name === "curl" ? /^-[a-zA-Z]*?o(.*)$/ : /^-[a-zA-Z]*?O(.*)$/).exec(text);
      if (local) {
        if (!local[1] && !arg.parts.length) paths.push(literal(args[++i]));
        else paths.push(literal(arg) === undefined ? undefined : local[1]);
      } else if (name === "curl" && /^-[a-zA-Z]*O[a-zA-Z]*$/.test(text)) remoteName = true;
    }
  }
  if (remoteName && (name !== "wget" || !paths.length)) paths.push(...urls);
  return paths;
}

function remoteFile(token) {
  // Keep both regular host/path spellings and explicit URLs. A dynamic URL can
  // produce any file name, so a later run or chmod has to be treated as related.
  const text = literal(token);
  if (text === undefined) return undefined;
  const path = text.replace(/^[a-z][a-z\d+.-]*:\/\//i, "").replace(/[?#].*$/, "");
  return path.includes("/") ? basename(path) : undefined;
}

function readsFile(state, token, direct = false) {
  if (!token) return false;
  const dynamic = token.dynamic || token.parts.length > 0;
  return state.files.has(basename(token.text)) || (dynamic && state.files.size > 0) ||
    (state.unknownFile && (!direct || dynamic || /[\\/]/.test(token.text)));
}

function fileArgs(args) {
  const end = args.findIndex(({ text }) => text === "--");
  const before = (end < 0 ? args : args.slice(0, end)).filter(({ text }) => !text.startsWith("-") || text === "-");
  return end < 0 ? before : [...before, ...args.slice(end + 1)];
}

function ddFile(arg, key) {
  return arg.text.startsWith(key) ? { ...arg, text: arg.text.slice(key.length) } : undefined;
}

/** Detect reads from files written by a download on this command line. */
export function readsDownloaded(state, name, args, inputs) {
  const fromStdin = inputs.some(({ op, word }) => /^0*<$/.test(op) && readsFile(state, word));
  if (name === "cat") return fromStdin || fileArgs(args).some((arg) => readsFile(state, arg));
  if (name === "dd") return fromStdin || args.some((arg) => readsFile(state, ddFile(arg, "if=")));
  return fromStdin;
}

function copyArgs(args) {
  let dir, endOptions = false;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const { text } = arg;
    if (endOptions || !text.startsWith("-") || text === "-") { files.push(arg); continue; }
    if (text === "--") { endOptions = true; continue; }
    const option = /^(--target-directory|--suffix)(=|$)|^-[A-Za-z]*?([tS])(.*)$/.exec(text);
    if (!option) continue;
    const [, longName, equals, shortName, attached] = option;
    const value = equals ? { ...arg, text: text.slice(text.indexOf("=") + 1) }
      : attached ? { ...arg, text: attached } : args[++i];
    if (longName === "--target-directory" || shortName === "t") dir = value;
  }
  return dir ? { sources: files, dir } : { sources: files.slice(0, -1), file: files.at(-1) };
}

function copyTargets(state, args) {
  const { sources, dir, file } = copyArgs(args);
  const tainted = sources.filter((arg) => readsFile(state, arg));
  if (dir) return tainted.map((arg) => {
    const folder = literal(dir), from = literal(arg);
    return folder && from ? posix.join(folder, basename(from)) : undefined;
  });
  return tainted.length ? [literal(file)] : [];
}

/** Remember destinations written by downloaders and commands carrying downloaded bytes. */
export function recordFileWrites(state, name, args, redirects, downloads, downloadedOutput) {
  const paths = downloads ? fileOptions(name, args) : [];
  if (downloadedOutput) {
    for (const { op, word } of redirects) {
      if (/^(?:(?:0*1)?(?:>>?|>\|)|&>>?)$/.test(op)) paths.push(literal(word));
    }
    if (name === "tee") paths.push(...fileArgs(args).map(literal));
    if (name === "dd") {
      for (const arg of args) if (arg.text.startsWith("of=")) paths.push(literal(ddFile(arg, "of=")));
    }
  }
  if (name === "cp" || name === "mv") paths.push(...copyTargets(state, args));
  for (const path of paths) {
    if (!path) state.unknownFile = true;
    else if (path !== "-") state.files.add(basename(path));
  }
}

/** Detect direct execution, interpreter file arguments, and executable chmod modes. */
export function runsFile(state, name, head, args, sink) {
  if (readsFile(state, head, true)) return true;
  if (sink) return fileArgs(args).some((arg) => readsFile(state, arg));
  if (name !== "chmod") return false;
  const mode = args.findIndex(({ text }) => /[+=][rwxXstugo]*[xX]/.test(text) ||
    (/^[0-7]{3,4}$/.test(text) && (Number.parseInt(text, 8) & 0o111) !== 0));
  return mode >= 0 && args.slice(mode + 1).some((arg) => readsFile(state, arg));
}
