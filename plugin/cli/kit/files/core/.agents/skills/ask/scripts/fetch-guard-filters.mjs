const PLAIN_FILTERS = /^(?:jq|grep|egrep|fgrep|head|tail|wc|cut|tr|cat)$/;
const RESERVED = /^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac)$/;
const URL = /^(?:https?|ftps?):\/\/[^\s{}[\]\\]+$/i;
const literal = (word) => !word.dynamic && !word.parts.length;

function discardsOutput({ op, word }) {
  return /^(?:(?:\d+)?(?:>>?|>\|)|&>>?)$/.test(op) && literal(word) && word.text === "/dev/null";
}

function fetchesToStdout(words) {
  const [name, ...args] = words.map(({ text }) => text);
  const urls = args.filter((arg) => URL.test(arg));
  if (urls.length !== 1) return false;
  if (name === "curl") {
    return args.every((arg) => URL.test(arg) ||
      /^(?:-[fsSLq]+|--(?:fail|fail-with-body|silent|show-error|location|compressed|no-progress-meter))$/.test(arg));
  }
  if (name !== "wget") return false;
  let outputs = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === urls[0] || /^(?:-q|--quiet)$/.test(args[i])) continue;
    if (/^(?:-q?O-|--output-document=-)$/.test(args[i]) ||
      (/^(?:-q?O|--output-document)$/.test(args[i]) && args[++i] === "-")) outputs++;
    else return false;
  }
  return outputs === 1;
}

function sedPrograms(args) {
  const scripts = [];
  let i = 0;
  for (; i < args.length && args[i].startsWith("-") && args[i] !== "-"; i++) {
    const arg = args[i];
    if (arg === "--") { i++; break; }
    if (/^(?:-[nEr]+|--(?:quiet|silent|regexp-extended|sandbox))$/.test(arg)) continue;
    const expression = /^(?:-[nEr]*e(.*)|--expression(?:=(.*))?)$/.exec(arg);
    if (!expression) return null;
    scripts.push(expression[2] ?? (expression[1] || args[++i]));
  }
  if (!scripts.length) scripts.push(args[i++]);
  return scripts.every((script) => script !== undefined) && args.slice(i).every((arg) => !arg.startsWith("-") || arg === "-") ?
    scripts : null;
}

function delimited(script, at, delimiter, pattern = false) {
  for (let i = at; i < script.length; i++) {
    if (script[i] === delimiter) return i + 1;
    if (script[i] === "\\") i++;
    else if (pattern && script[i] === "[") {
      const close = script.indexOf("]", i + 1);
      const chars = script.slice(i + 1, close);
      // Complex character classes need dialect-specific delimiter parsing.
      if (close < 0 || !chars || chars === "^" || /[\[\\]/.test(chars) || chars.includes(delimiter)) return -1;
      i = close;
    }
  }
  return -1;
}

function sedAddress(script, at) {
  if (script[at] === "/") return delimited(script, at + 1, "/", true);
  return at + (/^(?:\d+|\$)/.exec(script.slice(at))?.[0].length ?? 0);
}

function sedOperation(script, at) {
  const command = script[at];
  if ("=dDpPgnNhHGxqQz".includes(command ?? "\0")) return at + 1;
  if (command !== "s" && command !== "y") return -1;
  const delimiter = script[at + 1];
  if (!delimiter || !/^[!-~]$/.test(delimiter) || delimiter === "\\") return -1;
  const pattern = delimited(script, at + 2, delimiter, command === "s");
  if (pattern < 0) return -1;
  const replacement = delimited(script, pattern, delimiter);
  if (replacement < 0) return -1;
  return replacement + (command === "s" ? /^[gIpMmip0-9]*/.exec(script.slice(replacement))[0].length : 0);
}

function safeSed(script) {
  let at = 0;
  while (at < script.length) {
    at += /^[ \t;]*/.exec(script.slice(at))[0].length;
    if (at === script.length) return true;
    const start = at;
    at = sedAddress(script, at);
    if (at < 0) return false;
    if (at > start && script[at] === ",") {
      const second = sedAddress(script, at + 1);
      if (second <= at + 1) return false;
      at = second;
    }
    at += /^[ \t]*!?[ \t]*/.exec(script.slice(at))[0].length;
    at = sedOperation(script, at);
    if (at < 0) return false;
    at += /^[ \t]*/.exec(script.slice(at))[0].length;
    if (at < script.length && script[at] !== ";") return false;
  }
  return true;
}

function safeAwk(args) {
  let i = 0;
  for (; i < args.length && args[i].startsWith("-"); i++) {
    const arg = args[i];
    if (arg === "--") { i++; break; }
    if (!/^-[Fv]/.test(arg)) return false;
    if (arg.length === 2 && !args[++i]) return false;
  }
  const script = args[i];
  // Command-fed getline uses a pipe. Bare getline only reads records.
  if (script === undefined || /\bsystem\b|[@|]/.test(script)) return false;
  // In awk only print and printf introduce output redirection. A greater-than
  // after either token is ambiguous without a full awk expression parser.
  const output = /\b(?:print|printf)\b/.exec(script);
  return (!output || !/>(?!=)/.test(script.slice(output.index))) &&
    args.slice(i + 1).every((arg) => !arg.startsWith("-") || arg === "-");
}

function safeSort(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") return true;
    if (arg === "-" || !arg.startsWith("-")) continue;
    if (/^(?:-[bcCdfghinMmrsuVz]+|--(?:numeric-sort|reverse|unique|stable|zero-terminated))$/.test(arg)) continue;
    const option = /^(?:-[kSt](.*)|--(?:key|buffer-size|field-separator)(?:=(.*))?)$/.exec(arg);
    if (!option || (!(option[1] || option[2]) && (arg.endsWith("=") || !args[++i]))) return false;
  }
  return true;
}

function safeUniq(args) {
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") { i++; break; }
    if (arg === "-" || !arg.startsWith("-")) break;
    if (/^(?:-[cDdiuz]+|--(?:count|ignore-case|repeated|unique|zero-terminated))$/.test(arg) ||
      /^--(?:all-repeated|group)(?:=[a-z]+)?$/.test(arg)) continue;
    const option = /^(?:-[cDdiuz]*[fsw](\d*)|--(?:skip-fields|skip-chars|check-chars)(?:=(\d+))?)$/.exec(arg);
    if (!option || !/^\d+$/.test(option[1] || option[2] || args[++i])) return false;
  }
  // A first operand can name stdin. A second operand can name an output file.
  return i === args.length || (i === args.length - 1 && args[i] === "-");
}

function safeFilter(words) {
  if (words.length === 0 || words.some((word) => !literal(word) || (!word.quoted && RESERVED.test(word.text)))) return false;
  const [name, ...args] = words.map(({ text }) => text);
  if (name === "sed") return sedPrograms(args)?.every(safeSed) ?? false;
  if (name === "awk") return safeAwk(args);
  if (name === "sort") return safeSort(args);
  if (name === "uniq") return safeUniq(args);
  return PLAIN_FILTERS.test(name);
}

const endsList = (op) => ["", "\n", ";"].includes(op);

/** Allow literal stdout fetches through an isolated chain of text filters. */
export function safeFetchOutput(list) {
  if (list.length < 2) return false;
  const [first, ...filters] = list;
  if (first.op !== "|" || !first.redirects.every(discardsOutput)) return false;
  if (!first.words.every(literal) || !fetchesToStdout(first.words)) return false;
  return filters.every((stage, i) => {
    const last = i === filters.length - 1;
    return (last ? endsList(stage.op) : stage.op === "|") &&
      stage.redirects.every(discardsOutput) && safeFilter(stage.words);
  });
}
