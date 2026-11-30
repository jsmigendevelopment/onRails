import { literalGhApi } from "./fetch-guard-sources.mjs";

const RESERVED = /^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac)$/;
const URL = /^(?:https?|ftps?):\/\/[^\s{}[\]\\]+$/i;
const literal = (word) => !word.dynamic && !word.parts.length;
const LINE_FLAGS = /^(?:-\d+|-[qvz]+|--(?:quiet|silent|verbose|zero-terminated))$/;
const LINE_VALUES = /^(?:-[cn](.*)|--(?:bytes|lines)(?:=(.*))?)$/;
const FILE_OPERAND_FILTERS = {
  cat: { flags: /^(?:-[AbeEnstTuv]+|--(?:show-all|number-nonblank|show-ends|number|squeeze-blank|show-tabs|show-nonprinting))$/ },
  cut: {
    flags: /^(?:-[nsz]+|--(?:complement|only-delimited|zero-terminated))$/,
    values: /^(?:-[nsz]*[bcdf](.*)|--(?:bytes|characters|delimiter|fields|output-delimiter)(?:=(.*))?)$/,
  },
  head: { flags: LINE_FLAGS, values: LINE_VALUES },
  tail: { flags: LINE_FLAGS, values: LINE_VALUES },
  sort: {
    flags: /^(?:-[bcCdfghinMmrsuVz]+|--(?:numeric-sort|reverse|unique|stable|zero-terminated))$/,
    values: /^(?:-[kSt](.*)|--(?:key|buffer-size|field-separator)(?:=(.*))?)$/,
    nonemptyValues: true,
  },
  wc: { flags: /^(?:-[clLmw]+|--(?:bytes|chars|lines|max-line-length|words))$/ },
};

function onlyStdin(operands) {
  return operands !== null && (operands.length === 0 || (operands.length === 1 && operands[0] === "-"));
}

function filterOperands(args, { flags, values, expressions, nonemptyValues }) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") return args.slice(i + 1);
    // A later option can be a file operand on implementations that stop at the first operand.
    if (arg === "-" || !arg.startsWith("-")) return args.slice(i);
    if (flags.test(arg)) continue;
    const expression = expressions?.option.exec(arg);
    const value = expression ?? values?.exec(arg);
    if (!value) return null;
    if (expression) expressions.present = true;
    const argument = value[2] ?? (value[1] || args[++i]);
    if (argument === undefined || (nonemptyValues && argument === "")) return null;
  }
  return [];
}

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
  return scripts.every((script) => script !== undefined) && onlyStdin(args.slice(i)) ? scripts : null;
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
  // ARGV and ARGC can name extra input files. A redirected getline can open a file itself.
  if (script === undefined || /\b(?:system|ARGV|ARGC)\b|[@|]|\bgetline\b.*</s.test(script)) return false;
  // In awk only print and printf introduce output redirection. A greater-than
  // after either token is ambiguous without a full awk expression parser.
  const output = /\b(?:print|printf)\b/.exec(script);
  return (!output || !/>(?!=)/.test(script.slice(output.index))) && onlyStdin(args.slice(i + 1));
}

function safeGrep(args) {
  const expressions = { option: /^(?:-[EFGPabchilLnIoqsuvwxzZ]*e(.*)|--regexp(?:=(.*))?)$/, present: false };
  const operands = filterOperands(args, {
    flags: /^(?:-[EFGPabchilLnIoqsuvwxzZ]+|--(?:extended-regexp|fixed-strings|basic-regexp|perl-regexp|ignore-case|no-ignore-case|invert-match|word-regexp|line-regexp|count|only-matching|quiet|silent|no-messages|line-number|byte-offset|with-filename|no-filename|files-with-matches|files-without-match|text|null-data|null|line-buffered))$/,
    values: /^(?:-[EFGPabchilLnIoqsuvwxzZ]*[ABCm](.*)|--(?:after-context|before-context|context|max-count|binary-files|label)(?:=(.*))?)$/,
    expressions,
  });
  if (!operands) return false;
  return expressions.present ? onlyStdin(operands) : operands.length > 0 && onlyStdin(operands.slice(1));
}

function jqLoadsFiles(filter) {
  const loader = /\b(?:modulemeta|import|include|get_search_list)\b/y;
  const interpolationDepths = [];
  let inString = false;
  let escaped = false;
  let inComment = false;
  let commentTail = "";
  let sawLoader = false;
  let ambiguousLoader = false;
  for (let i = 0; i < filter.length; i++) {
    const char = filter[i];
    loader.lastIndex = i;
    if (loader.test(filter)) {
      if (!inString && !inComment) return true;
      sawLoader = true;
    }

    if (inComment) {
      if (char === "\n") {
        ambiguousLoader ||= commentTail === "\\";
        inComment = false;
        commentTail = "";
      } else if (char !== " " && char !== "\t") commentTail = char;
      continue;
    }
    if (inString) {
      if (escaped && char === "(") {
        interpolationDepths.push(1);
        inString = false;
        ambiguousLoader = true;
      } else if (!escaped && char === '"') inString = false;
      escaped = !escaped && char === "\\";
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "#") inComment = true;
    else if (interpolationDepths.length > 0) {
      const depth = interpolationDepths.length - 1;
      if (char === "(") interpolationDepths[depth]++;
      else if (char === ")" && --interpolationDepths[depth] === 0) {
        interpolationDepths.pop();
        inString = true;
      }
    }
  }

  // Keep the conservative denial for loader text around interpolation or continued comments.
  return inString || interpolationDepths.length > 0 || (sawLoader && (ambiguousLoader || commentTail === "\\"));
}

function safeJq(args) {
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") { i++; break; }
    if (arg === "-" || !arg.startsWith("-")) break;
    if (/^(?:-[nRscrjaSCMe]+|--(?:null-input|raw-input|slurp|compact-output|raw-output0?|join-output|ascii-output|sort-keys|color-output|monochrome-output|tab|unbuffered|stream|stream-errors|seq|args|jsonargs|exit-status))$/.test(arg)) continue;
    if (arg === "--indent" && /^[0-7]$/.test(args[i + 1])) { i++; continue; }
    if (/^--arg(?:json)?$/.test(arg) && i + 2 < args.length) { i += 2; continue; }
    return false;
  }
  return !jqLoadsFiles(args[i] ?? "") && onlyStdin(args.slice(i + 1));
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
  return onlyStdin(args.slice(i));
}

function safeFilter(words) {
  if (words.length === 0 || words.some((word) => !literal(word) || (!word.quoted && RESERVED.test(word.text)))) return false;
  const [name, ...args] = words.map(({ text }) => text);
  if (args.some((arg) => /^--files0-from(?:=|$)/.test(arg))) return false;
  if (name === "sed") return sedPrograms(args)?.every(safeSed) ?? false;
  if (name === "awk") return safeAwk(args);
  if (name === "uniq") return safeUniq(args);
  if (name === "jq") return safeJq(args);
  if (name === "grep" || name === "egrep" || name === "fgrep") return safeGrep(args);
  if (name === "tr") {
    const sets = filterOperands(args, { flags: /^(?:-[cCdst]+|--(?:complement|delete|squeeze-repeats|truncate-set1))$/ });
    return sets?.length === 1 || sets?.length === 2;
  }
  return Object.hasOwn(FILE_OPERAND_FILTERS, name) && onlyStdin(filterOperands(args, FILE_OPERAND_FILTERS[name]));
}

const endsList = (op) => ["", "\n", ";"].includes(op);

/** Allow literal stdout fetches through an isolated chain of text filters. */
export function safeFetchOutput(list, { allowLegacy = true } = {}) {
  if (list.length < 2) return false;
  const [first, ...filters] = list;
  if (first.op !== "|" || !first.redirects.every(discardsOutput)) return false;
  if (!first.words.every(literal) ||
      !(literalGhApi(first.words, { allowPossible: true }) || (allowLegacy && fetchesToStdout(first.words)))) return false;
  return filters.every((stage, i) => {
    const last = i === filters.length - 1;
    return (last ? endsList(stage.op) : stage.op === "|") &&
      stage.redirects.every(discardsOutput) && safeFilter(stage.words);
  });
}
